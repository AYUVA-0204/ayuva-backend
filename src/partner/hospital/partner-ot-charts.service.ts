import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { StorageService } from '../../storage/storage.service';
import { listed } from '../clinical/partner-safety.service';
import { PartnerDocumentsService } from '../documents/partner-documents.service';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import {
  OtAntibioticDto,
  OtSiteMarkDto,
  OtVitalsDto,
  SignOtConsentDto,
  SignOtPacDto,
} from './dto/ot.dto';
import { antibioticAllergy, siteMarkProblem } from './ot-forms';
import {
  PartnerConsentsService,
  checkSignature,
} from './partner-consents.service';
import { PartnerOtService } from './partner-ot.service';
import { PartnerTelemetryService } from './partner-telemetry.service';
import {
  AdmissionDocument,
  AdmissionStatus,
  PartnerAdmission,
} from './schemas/admission.schema';
import { OtCaseDocument, OtStatus } from './schemas/ot.schema';

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
/** Readings kept on a case: a full day at one every three minutes. */
const MAX_VITALS = 500;

/**
 * What is signed and charted on a theatre case: the consent form, the marked
 * site and the pre-anaesthesia check before it (each ticks its own item in
 * the readiness checklist), and the antibiotic doses and vital signs logged
 * on the wall screen during it.
 */
@Injectable()
export class PartnerOtChartsService {
  constructor(
    @InjectModel(PartnerAdmission.name)
    private readonly admissionModel: Model<AdmissionDocument>,
    private readonly ot: PartnerOtService,
    private readonly consents: PartnerConsentsService,
    private readonly documents: PartnerDocumentsService,
    private readonly storage: StorageService,
    private readonly telemetry: PartnerTelemetryService,
  ) {}

  // ── Before the operation ──────────────────────────────────────────────────

  async consentSheet(actor: PartnerActor, id: string) {
    return this.consents.sheetFor(actor, await this.ot.load(actor, id));
  }

  async signConsent(
    actor: PartnerActor,
    id: string,
    dto: SignOtConsentDto,
    signature: Express.Multer.File | undefined,
    surgeonSignature: Express.Multer.File | undefined,
  ) {
    const c = await this.loadPreOp(actor, id);
    if (c.consentForm)
      throw new ConflictException(
        'This case already has a signed consent form. Withdraw it first',
      );
    if (dto.procedure !== c.procedure || dto.side !== c.side)
      throw new ConflictException(CHANGED);
    const consent = await this.consents.signForCase(
      actor,
      c,
      dto,
      signature,
      surgeonSignature,
    );
    c.consentForm = {
      consentId: consent._id,
      signerName: dto.signerName,
      relationship: dto.relationship,
      surgeonName: dto.surgeonName,
      at: consent.decidedAt!,
    };
    c.set('preOp.consent', this.tick(actor));
    return this.save(actor, c, { change: 'consent_signed' });
  }

  async withdrawConsent(actor: PartnerActor, id: string) {
    const c = await this.loadPreOp(actor, id);
    if (!c.consentForm)
      throw new ConflictException('This case has no signed consent form');
    await this.consents.withdraw(actor, c.consentForm.consentId.toString());
    await this.audit(actor, c, { change: 'consent_withdrawn' });
    return this.ot.get(actor, id);
  }

  async markSite(actor: PartnerActor, id: string, dto: OtSiteMarkDto) {
    const c = await this.loadPreOp(actor, id);
    if (dto.side !== c.side) throw new ConflictException(CHANGED);
    const problem = siteMarkProblem(c.side, dto.template, dto.marks);
    if (problem) throw new BadRequestException(problem);
    c.siteMark = {
      template: dto.template,
      marks: dto.marks,
      side: c.side,
      note: dto.note || undefined,
      markedByName: dto.markedByName,
      at: new Date(),
    };
    c.set('preOp.siteMarked', this.tick(actor));
    return this.save(actor, c, {
      change: 'site_marked',
      side: c.side,
      markedBy: dto.markedByName,
    });
  }

  async signPac(
    actor: PartnerActor,
    id: string,
    dto: SignOtPacDto,
    signature: Express.Multer.File | undefined,
  ) {
    const c = await this.loadPreOp(actor, id);
    checkSignature(signature, "anaesthetist's signature");
    const allergies = listed(dto.allergies);
    if (allergies.length ? dto.noKnownAllergies : !dto.noKnownAllergies)
      throw new BadRequestException(
        'List the allergies, or confirm that there are none',
      );
    const tick = this.tick(actor);
    c.pacs.push({
      asa: dto.asa,
      mallampati: dto.mallampati,
      npoVerified: dto.npoVerified,
      allergies,
      fitness: dto.fitness,
      notes: dto.notes || undefined,
      anaesthetistName: dto.anaesthetistName,
      signatureRef: await this.storage.upload(
        signature.buffer,
        'pac-signature.jpg',
        (c.patientId ?? c._id).toString(),
      ),
      at: tick.at,
    });
    // Someone found unfit doesn't go in, whatever was ticked before.
    c.set(
      'preOp.anaesthesiaCheck',
      dto.fitness === 'not_fit' ? undefined : tick,
    );
    if (dto.npoVerified && !c.preOp.fasting) c.set('preOp.fasting', tick);
    return this.save(actor, c, {
      change: 'pac_signed',
      fitness: dto.fitness,
      anaesthetist: dto.anaesthetistName,
    });
  }

  async preOpPdf(actor: PartnerActor, id: string) {
    const c = await this.ot.load(actor, id);
    if (!c.siteMark && !c.pacs?.length)
      throw new NotFoundException(
        'Nothing is marked or checked on this case yet',
      );
    return {
      buffer: await this.documents.preOpPdf(c, actor.provider),
      fileName: `Pre-op record ${c.caseNo}.pdf`,
    };
  }

  // ── In theatre ────────────────────────────────────────────────────────────

  async logAntibiotic(actor: PartnerActor, id: string, dto: OtAntibioticDto) {
    const c = await this.loadOpen(actor, id);
    const at = dto.at ? new Date(dto.at) : new Date();
    if (at.getTime() > Date.now() + 2 * MIN)
      throw new BadRequestException("The time can't be in the future");
    if (at.getTime() < Date.now() - DAY)
      throw new BadRequestException(
        'Log a dose given in the last 24 hours. Check the date',
      );
    const { allergies } = await this.ot.view(actor, c);
    const clash = antibioticAllergy(dto.name, allergies);
    if (clash && !dto.allergyConfirmed)
      throw new ConflictException(`ALLERGY: ${clash}`);
    c.antibiotics.push({
      name: dto.name,
      dose: dto.dose || undefined,
      at,
      redoseHours: dto.redoseHours,
      byName: actor.member.fullName,
    } as OtCaseDocument['antibiotics'][number]);
    c.antibiotics.sort((a, b) => a.at.getTime() - b.at.getTime());
    this.tickAntibiotic(c);
    return this.save(actor, c, {
      change: 'antibiotic_given',
      name: dto.name,
      dose: dto.dose,
      at: at.toISOString(),
      ...(clash && { allergyConfirmed: clash }),
    });
  }

  /** For a dose logged by mistake; the audit trail keeps what it was. */
  async removeAntibiotic(actor: PartnerActor, id: string, doseId: string) {
    const c = await this.loadOpen(actor, id);
    const dose = c.antibiotics.find((d) => d._id.toString() === doseId);
    if (!dose) throw new NotFoundException('That dose is no longer in the log');
    c.antibiotics = c.antibiotics.filter((d) => d !== dose);
    this.tickAntibiotic(c);
    return this.save(actor, c, {
      change: 'antibiotic_removed',
      name: dose.name,
      dose: dose.dose,
      at: dose.at.toISOString(),
    });
  }

  async logVitals(actor: PartnerActor, id: string, dto: OtVitalsDto) {
    const c = await this.loadOpen(actor, id);
    if (!Object.values(dto).some((v) => v !== undefined))
      throw new BadRequestException('Enter at least one reading');
    const { systolic: sys, diastolic: dia } = dto;
    if ((sys === undefined) !== (dia === undefined))
      throw new BadRequestException('Enter both blood pressure numbers');
    if (sys !== undefined && dia !== undefined && sys <= dia)
      throw new BadRequestException(
        'The upper blood pressure must be higher than the lower one',
      );
    // An inpatient's ward chart gets the readings too.
    if (
      c.admissionId &&
      (await this.admissionModel.exists({
        _id: c.admissionId,
        status: AdmissionStatus.ADMITTED,
      }))
    )
      await this.telemetry.recordVitals(actor, c.admissionId.toString(), dto);
    c.vitals = [
      ...c.vitals,
      { ...dto, at: new Date(), byName: actor.member.fullName },
    ].slice(-MAX_VITALS);
    return this.save(actor, c, { change: 'vitals_logged' });
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private tick(actor: PartnerActor) {
    return { at: new Date(), byName: actor.member.fullName };
  }

  /** The checklist shows the first dose: that is the one due before the incision. */
  private tickAntibiotic(c: OtCaseDocument) {
    const first = c.antibiotics[0];
    c.set(
      'preOp.antibiotic',
      first ? { at: first.at, byName: first.byName } : undefined,
    );
  }

  private async loadPreOp(actor: PartnerActor, id: string) {
    const c = await this.ot.load(actor, id);
    if (![OtStatus.SCHEDULED, OtStatus.PRE_OP].includes(c.status))
      throw new BadRequestException(
        'The pre-op checklist is closed once the patient is in theatre',
      );
    return c;
  }

  private async loadOpen(actor: PartnerActor, id: string) {
    const c = await this.ot.load(actor, id);
    if (
      [OtStatus.COMPLETED, OtStatus.CANCELLED, OtStatus.POSTPONED].includes(
        c.status,
      )
    )
      throw new BadRequestException(
        `${c.caseNo} is ${c.status}, so nothing more can be logged on it`,
      );
    return c;
  }

  private async save(
    actor: PartnerActor,
    c: OtCaseDocument,
    what: Record<string, unknown>,
  ) {
    await c.save();
    await this.audit(actor, c, what);
    return this.ot.view(actor, c);
  }

  private audit(
    actor: PartnerActor,
    c: OtCaseDocument,
    what: Record<string, unknown>,
  ) {
    return this.ot.record(actor, 'OtCase', c.id, c.caseNo, what);
  }
}

const CHANGED =
  'This booking was changed while the form was open. Close the form and open it again';
