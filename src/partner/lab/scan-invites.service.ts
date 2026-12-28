import {
  BadRequestException,
  ForbiddenException,
  GoneException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { Model, Types } from 'mongoose';
import { AuditLogService } from '../../audit-log/audit-log.service';
import { AuditAction } from '../../audit-log/schemas/audit-log.schema';
import { LiveBus } from '../../common/live/live-bus.service';
import {
  Provider,
  ProviderDocument,
} from '../../core/providers/schemas/provider.schema';
import { StorageService } from '../../storage/storage.service';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import { SHAREABLE_MODALITIES, deidentify } from './dicomweb/deidentify';
import { headerOnly } from './dicomweb/dicom-part10';
import { PartnerLabOrdersService } from './partner-lab-orders.service';
import { LabOrderDocument, PartnerLabOrder } from './schemas/lab-order.schema';
import { ScanInvite, ScanInviteDocument } from './schemas/scan-invite.schema';

const MAX_WRONG_CODES = 5;

const hash = (s: string) => createHash('sha256').update(s).digest('hex');

/** A guest's own key on the live connection, so ending the invitation closes it. */
export const guestKey = (inviteId: string) => `guest:${inviteId}`;

/** Outside specialists looking at a scan with the radiologist. */
@Injectable()
export class ScanInvitesService {
  constructor(
    @InjectModel(ScanInvite.name)
    private readonly inviteModel: Model<ScanInviteDocument>,
    @InjectModel(PartnerLabOrder.name)
    private readonly orderModel: Model<LabOrderDocument>,
    @InjectModel(Provider.name)
    private readonly providerModel: Model<ProviderDocument>,
    private readonly orders: PartnerLabOrdersService,
    private readonly storage: StorageService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly audit: AuditLogService,
    private readonly live: LiveBus,
  ) {}

  // ── The organisation ──────────────────────────────────────────────────────

  async list(actor: PartnerActor, orderId: string) {
    const order = await this.orders.load(actor, orderId);
    const rows = await this.inviteModel
      .find({
        orderId: order._id,
        endedAt: null,
        expiresAt: { $gt: new Date() },
      })
      .sort({ _id: -1 })
      .exec();
    return rows.map((i) => this.view(i));
  }

  async create(
    actor: PartnerActor,
    orderId: string,
    guestName: string,
    hours: number,
  ) {
    const order = await this.orders.load(actor, orderId);
    if (!this.files(order).length)
      throw new BadRequestException(
        'Only CT, MR and PET scans can be shared outside. Other images may show the patient’s name in the picture.',
      );
    const token = randomBytes(24).toString('base64url');
    const code = String(randomInt(100000, 1000000));
    const invite = await this.inviteModel.create({
      providerId: actor.provider._id,
      orderId: order._id,
      createdBy: new Types.ObjectId(actor.userId),
      guestName,
      tokenHash: hash(token),
      codeHash: hash(`${token}:${code}`),
      expiresAt: new Date(Date.now() + hours * 3_600_000),
    });
    await this.record(invite, order, `invited ${guestName} for ${hours} h`);
    return {
      ...this.view(invite),
      // On the portal's own address, which the browser knows.
      url: `/scan/${token}`,
      code,
    };
  }

  async end(actor: PartnerActor, id: string) {
    const invite = Types.ObjectId.isValid(id)
      ? await this.inviteModel.findOneAndUpdate(
          { _id: id, providerId: actor.provider._id },
          { $set: { endedAt: new Date() } },
        )
      : null;
    if (!invite) throw new NotFoundException('Invitation not found');
    this.live.endSessions(guestKey(id), 'signed_out');
    return { ended: true };
  }

  // ── The specialist ────────────────────────────────────────────────────────

  /** Before the code: who is asking them to look, and nothing about the scan. */
  async info(token: string) {
    const invite = await this.byToken(token);
    return {
      from: await this.orgName(invite),
      guestName: invite.guestName,
      expiresAt: invite.expiresAt.toISOString(),
    };
  }

  async open(token: string, code: string) {
    const found = await this.byToken(token);
    // Counted before checking, so guesses sent together all count.
    const invite = await this.inviteModel.findOneAndUpdate(
      { _id: found._id, wrongCodes: { $lt: MAX_WRONG_CODES } },
      { $inc: { wrongCodes: 1 } },
      { returnDocument: 'after' },
    );
    if (!invite)
      throw new ForbiddenException(
        'Too many wrong codes. Ask for a new invitation.',
      );
    if (hash(`${token}:${code}`) !== invite.codeHash)
      throw new ForbiddenException('That code isn’t right');
    const order = await this.orderOf(invite);
    const first = !invite.openedAt;
    invite.wrongCodes = 0;
    invite.openedAt ??= new Date();
    await invite.save();
    if (first)
      await this.record(invite, order, `opened by ${invite.guestName}`);
    return {
      session: await this.jwt.signAsync(
        { inv: invite.id as string },
        {
          secret: this.secret(),
          expiresIn: Math.max(
            1,
            Math.floor((invite.expiresAt.getTime() - Date.now()) / 1000),
          ),
        },
      ),
      me: guestKey(invite.id as string),
      from: await this.orgName(invite),
      expiresAt: invite.expiresAt.toISOString(),
      images: this.files(order).map((f) => ({
        id: f._id.toString(),
        modality: f.modality ?? 'OT',
      })),
    };
  }

  /** One image without the patient in it; `header` leaves out the pixels. */
  async image(session: string | undefined, fileId: string, header: boolean) {
    const { order } = await this.guest(session);
    const file = this.files(order).find((f) => f._id.toString() === fileId);
    const clean = file && deidentify(await this.storage.read(file.fileRef));
    if (!clean) throw new NotFoundException('Image not available');
    return header ? headerOnly(clean) : clean;
  }

  /** Who a guest's session belongs to, and the studies they may follow live. */
  async guest(session: string | undefined) {
    let id: string;
    try {
      id = (
        await this.jwt.verifyAsync<{ inv: string }>(session ?? '', {
          secret: this.secret(),
        })
      ).inv;
    } catch {
      throw new UnauthorizedException('Open the invitation again');
    }
    const invite = this.current(await this.inviteModel.findById(id).exec());
    const order = await this.orderOf(invite);
    return {
      invite,
      order,
      studies: new Set(this.files(order).map((f) => f.studyUid!)),
    };
  }

  // ── helpers ───────────────────────────────────────────────────────────────

  /** Not the sign-in secret, so a guest's session is worth nothing anywhere else. */
  private secret() {
    return `${this.config.get<string>('jwt.accessSecret')}:scan-guest`;
  }

  private files(order: LabOrderDocument) {
    return order.imaging.filter(
      (f) =>
        f.kind === 'dicom' &&
        !!f.studyUid &&
        SHAREABLE_MODALITIES.includes(f.modality ?? ''),
    );
  }

  private async byToken(token: string) {
    return this.current(
      await this.inviteModel.findOne({ tokenHash: hash(token) }).exec(),
    );
  }

  private current(invite: ScanInviteDocument | null) {
    if (!invite) throw new NotFoundException('This link isn’t valid');
    if (invite.endedAt || invite.expiresAt <= new Date())
      throw new GoneException('This invitation has ended');
    return invite;
  }

  private async orderOf(invite: ScanInviteDocument) {
    const order = await this.orderModel.findById(invite.orderId).exec();
    if (!order) throw new GoneException('This scan is no longer available');
    return order;
  }

  private async orgName(invite: ScanInviteDocument) {
    const p = await this.providerModel
      .findById(invite.providerId)
      .select('name')
      .lean()
      .exec();
    return p?.name ?? 'Ayuva';
  }

  private view(i: ScanInviteDocument) {
    return {
      id: i.id as string,
      guestName: i.guestName,
      expiresAt: i.expiresAt.toISOString(),
      openedAt: i.openedAt?.toISOString() ?? null,
    };
  }

  private record(
    invite: ScanInviteDocument,
    order: LabOrderDocument,
    what: string,
  ) {
    return this.audit.record({
      actorId: invite.createdBy.toString(),
      action: AuditAction.PARTNER_IMAGING_VIEW,
      targetType: 'PartnerLabOrder',
      targetId: order.id as string,
      metadata: {
        providerId: invite.providerId.toString(),
        patientId: order.patientId.toString(),
        label: `${order.orderNo} imaging shared outside: ${what}`,
      },
    });
  }
}
