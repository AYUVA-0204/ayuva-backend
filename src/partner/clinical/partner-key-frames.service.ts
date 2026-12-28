import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AuditLogService } from '../../audit-log/audit-log.service';
import { AuditAction } from '../../audit-log/schemas/audit-log.schema';
import { parsePng } from '../../common/pdf/simple-pdf';
import { StorageService } from '../../storage/storage.service';
import {
  AdmissionDocument,
  AdmissionStatus,
  PartnerAdmission,
} from '../hospital/schemas/admission.schema';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import { Perm } from '../rbac/partner-permissions';
import { PartnerNotesService } from './partner-notes.service';
import { PartnerPatientsService } from './partner-patients.service';
import {
  ConsultationNote,
  ConsultationNoteDocument,
  NoteStatus,
} from './schemas/consultation-note.schema';
import type { KeyFrame } from './schemas/key-frame.schema';

export const KEY_FRAME_PLACES = ['note', 'admission'] as const;
export type KeyFramePlace = (typeof KEY_FRAME_PLACES)[number];
/** Per note and per stay: they are printed two or three to a page. */
export const MAX_KEY_FRAMES = 6;

/**
 * Key frames from the imaging viewer, kept with the doctor's draft note
 * (printed on the visit summary) or with the stay (printed on the discharge
 * summary). Neither a signed note nor a finished stay takes any more.
 */
@Injectable()
export class PartnerKeyFramesService {
  constructor(
    @InjectModel(ConsultationNote.name)
    private readonly noteModel: Model<ConsultationNoteDocument>,
    @InjectModel(PartnerAdmission.name)
    private readonly admissionModel: Model<AdmissionDocument>,
    private readonly notes: PartnerNotesService,
    private readonly patients: PartnerPatientsService,
    private readonly storage: StorageService,
    private readonly audit: AuditLogService,
  ) {}

  /** Where this person may put a picture of this patient. */
  async places(actor: PartnerActor, patientId: string) {
    const patient = await this.patients.assertLinked(actor, patientId);
    const [drafts, stay] = await Promise.all([
      this.mayWriteNotes(actor)
        ? this.noteModel
            .find({
              providerId: actor.provider._id,
              patientId: patient._id,
              authorUserId: new Types.ObjectId(actor.userId),
              status: NoteStatus.DRAFT,
            })
            .select('updatedAt keyFrames')
            .sort({ updatedAt: -1 })
            .limit(5)
            .exec()
        : [],
      this.mayWriteStays(actor)
        ? this.admissionModel
            .findOne({
              providerId: actor.provider._id,
              patientId: patient._id,
              status: AdmissionStatus.ADMITTED,
            })
            .exec()
        : null,
    ]);
    return {
      patientName: patient.fullName,
      canWriteNotes: this.mayWriteNotes(actor),
      drafts: drafts.map((n) => ({
        id: n.id,
        updatedAt: (n.updatedAt ?? new Date()).toISOString(),
        full: (n.keyFrames ?? []).length >= MAX_KEY_FRAMES,
      })),
      admission: stay
        ? {
            id: stay.id,
            admissionNo: stay.admissionNo,
            full: (stay.keyFrames ?? []).length >= MAX_KEY_FRAMES,
          }
        : null,
    };
  }

  /** Saves the picture; without an id, a note place starts a new draft. */
  async add(
    actor: PartnerActor,
    file: Express.Multer.File | undefined,
    dto: {
      patientId: string;
      place: KeyFramePlace;
      id?: string;
      caption?: string;
    },
  ) {
    this.assertMayWrite(actor, dto.place);
    if (!file || !parsePng(file.buffer))
      throw new BadRequestException('Attach a PNG picture');
    const patient = await this.patients.assertLinked(actor, dto.patientId);
    if (dto.place === 'admission' && !dto.id)
      throw new BadRequestException('Choose the stay');
    const fileRef = await this.storage.upload(
      file.buffer,
      'key frame.png',
      patient.id,
    );
    try {
      const id =
        dto.id ??
        (await this.notes.create(actor, { patientId: dto.patientId })).id;
      const frame: KeyFrame = {
        _id: new Types.ObjectId(),
        fileRef,
        caption: (dto.caption ?? '').trim().slice(0, 200),
        byUserId: actor.userId,
        byName: actor.member.fullName,
        at: new Date(),
      };
      // The patient is part of the match: a picture never lands in someone else's chart.
      const saved = await this.push(actor, dto.place, id, patient._id, frame);
      if (!saved)
        throw new BadRequestException(
          dto.place === 'note'
            ? `This note is signed, isn't yours, or already holds ${MAX_KEY_FRAMES} key frames`
            : `This stay has ended or already holds ${MAX_KEY_FRAMES} key frames`,
        );
      await this.log(actor, dto.place, id, 'added', frame.caption);
      return { place: dto.place, id: id, frame: this.view(frame) };
    } catch (err) {
      await this.storage.remove(fileRef).catch(() => undefined);
      throw err;
    }
  }

  async list(actor: PartnerActor, place: KeyFramePlace, id: string) {
    return (await this.read(actor, place, id)).map((f) => this.view(f));
  }

  async image(
    actor: PartnerActor,
    place: KeyFramePlace,
    id: string,
    frameId: string,
  ) {
    const frame = (await this.read(actor, place, id)).find(
      (f) => f._id?.toString() === frameId,
    );
    if (!frame) throw new NotFoundException('Key frame not found');
    return this.storage.read(frame.fileRef);
  }

  async remove(
    actor: PartnerActor,
    place: KeyFramePlace,
    id: string,
    frameId: string,
  ) {
    this.assertMayWrite(actor, place);
    const frame = (await this.read(actor, place, id)).find(
      (f) => f._id?.toString() === frameId,
    );
    if (!frame) throw new NotFoundException('Key frame not found');
    const pull = { $pull: { keyFrames: { _id: frame._id } } };
    const res =
      place === 'note'
        ? await this.noteModel
            .updateOne(
              {
                _id: id,
                providerId: actor.provider._id,
                authorUserId: new Types.ObjectId(actor.userId),
                status: NoteStatus.DRAFT,
              },
              pull,
            )
            .exec()
        : await this.admissionModel
            .updateOne(
              {
                _id: id,
                providerId: actor.provider._id,
                status: AdmissionStatus.ADMITTED,
              },
              pull,
            )
            .exec();
    if (!res.modifiedCount)
      throw new BadRequestException('This can’t be changed any more');
    await this.storage.remove(frame.fileRef).catch(() => undefined);
    await this.log(actor, place, id, 'removed', frame.caption);
    return { id: frameId, removed: true };
  }

  // ── helpers ─────────────────────────────────────────────────────────────

  private mayWriteNotes(actor: PartnerActor) {
    return actor.permissions.includes(Perm.CLINICAL_WRITE);
  }

  private mayWriteStays(actor: PartnerActor) {
    return actor.permissions.includes(Perm.WARDS_MANAGE);
  }

  private assertMayWrite(actor: PartnerActor, place: KeyFramePlace) {
    if (
      place === 'note' ? !this.mayWriteNotes(actor) : !this.mayWriteStays(actor)
    )
      throw new ForbiddenException('Your role can’t add pictures here');
  }

  /** One atomic write, so two saves at once can't pass the limit or undo each other. */
  private async push(
    actor: PartnerActor,
    place: KeyFramePlace,
    id: string,
    patientId: Types.ObjectId,
    frame: KeyFrame,
  ): Promise<boolean> {
    if (!Types.ObjectId.isValid(id)) return false;
    const match = {
      _id: id,
      providerId: actor.provider._id,
      patientId,
      [`keyFrames.${MAX_KEY_FRAMES - 1}`]: { $exists: false },
    };
    const change = { $push: { keyFrames: frame } };
    const res =
      place === 'note'
        ? await this.noteModel
            .updateOne(
              {
                ...match,
                authorUserId: new Types.ObjectId(actor.userId),
                status: NoteStatus.DRAFT,
              },
              change,
            )
            .exec()
        : await this.admissionModel
            .updateOne({ ...match, status: AdmissionStatus.ADMITTED }, change)
            .exec();
    return res.modifiedCount === 1;
  }

  /** Whoever may read the note or the stay may see its pictures. */
  private async read(
    actor: PartnerActor,
    place: KeyFramePlace,
    id: string,
  ): Promise<KeyFrame[]> {
    if (place === 'note') {
      if (!actor.permissions.includes(Perm.PATIENTS_VIEW))
        throw new ForbiddenException('Your role can’t see this note');
      return (await this.notes.loadReadable(actor, id)).keyFrames ?? [];
    }
    if (!actor.permissions.includes(Perm.WARDS_VIEW))
      throw new ForbiddenException('Your role can’t see this stay');
    const stay = Types.ObjectId.isValid(id)
      ? await this.admissionModel
          .findOne({ _id: id, providerId: actor.provider._id })
          .select('keyFrames')
          .exec()
      : null;
    if (!stay) throw new NotFoundException('Admission not found');
    return stay.keyFrames ?? [];
  }

  private view(f: KeyFrame) {
    return {
      id: f._id?.toString() ?? '',
      caption: f.caption,
      byName: f.byName,
      at: f.at.toISOString(),
    };
  }

  private log(
    actor: PartnerActor,
    place: KeyFramePlace,
    id: string,
    change: 'added' | 'removed',
    caption: string,
  ) {
    return this.audit.record({
      actorId: actor.userId,
      action: AuditAction.PARTNER_KEY_FRAME,
      targetType: place === 'note' ? 'ConsultationNote' : 'Admission',
      targetId: id,
      metadata: {
        providerId: actor.provider.id,
        label: `Key frame ${change}${caption ? `: ${caption}` : ''}`,
      },
      ipAddress: actor.ip,
    });
  }
}
