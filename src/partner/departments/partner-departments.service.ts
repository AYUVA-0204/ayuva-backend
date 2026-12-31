import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../audit-log/audit-log.service';
import { AuditAction } from '../../audit-log/schemas/audit-log.schema';
import { Appointment } from '../../core/appointments/schemas/appointment.schema';
import {
  DEPARTMENT_GROUPS,
  STANDARD_DEPARTMENTS,
  departmentName,
  likelyDepartment,
  nameKey,
  renamedDepartment,
  tidyName,
} from '../../core/providers/medical-names';
import { ProviderDocument } from '../../core/providers/schemas/provider.schema';
import { PartnerAdmission } from '../hospital/schemas/admission.schema';
import { PartnerAsset } from '../hospital/schemas/asset.schema';
import { InsuranceClaim } from '../hospital/schemas/insurance-claim.schema';
import { OtCase } from '../hospital/schemas/ot.schema';
import { Ward } from '../hospital/schemas/ward.schema';
import { PartnerActor } from '../rbac/partner-perm.guard';
import { OrgType } from '../rbac/partner-permissions';
import { Referral } from '../referrals/schemas/referral.schema';
import { PartnerMember } from '../staff/schemas/partner-member.schema';
import { AddDepartmentDto } from './department.dto';

/** What a diagnostic centre has of a hospital's departments. */
const LAB_DEPARTMENTS = [
  'Clinical Pathology & Biochemistry',
  'Hematopathology & Coagulation Lab',
  'Histopathology & Cytopathology',
  'Microbiology & Serology',
  'Molecular Diagnostics & Cytogenetics',
  'Radiology & Diagnostic Imaging (X-Ray, Ultrasound, CT, MRI)',
  'Nuclear Medicine & PET-CT',
  'Non-Invasive Cardiology Lab (ECG, Echo, TMT, Holter)',
  'Clinical Neurophysiology Lab (EEG, EMG, NCV)',
  'Pulmonary Function Lab (PFT & Bronchoscopy)',
  'Transfusion Medicine & Blood Bank',
  'Outpatient Department (OPD) & Front Office',
  'Billing, Accounts & Finance',
  'Human Resources, Security & Support Services',
];

/** The standard list as an organisation of this type is offered it. */
export const departmentGroups = (orgType: OrgType) =>
  orgType === OrgType.DIAGNOSTIC
    ? [{ label: 'Standard sections', names: LAB_DEPARTMENTS }]
    : DEPARTMENT_GROUPS;

/**
 * A department for a member of staff: from the organisation's own list or the
 * standard one, spelled as it is there. A standard department joins the
 * organisation's list the first time it's used.
 */
export async function staffDepartment(
  provider: ProviderDocument,
  text: string,
): Promise<string> {
  const own = provider.departments ?? [];
  const typed = departmentName(text, own);
  if (own.includes(typed)) return typed;
  const name = renamedDepartment(typed) ?? typed;
  if (own.includes(name)) return name;
  if (!STANDARD_DEPARTMENTS.includes(name))
    throw new BadRequestException(
      `${name} isn't one of your departments. Add it as a custom department first.`,
    );
  provider.departments = [...own, name];
  await provider.save();
  return name;
}

type Tagged = Model<{ department?: string }>;

/** The organisation's departments: adding custom ones and merging old spellings into one name. */
@Injectable()
export class PartnerDepartmentsService {
  /** What carries a department's name today. Ledgers and past transfers keep the name they were written with. */
  private readonly tagged: [Tagged, 'providerId' | 'toProviderId'][];

  constructor(
    @InjectModel(PartnerMember.name) private readonly memberModel: Tagged,
    @InjectModel(Ward.name) private readonly wardModel: Tagged,
    @InjectModel(Appointment.name) appointmentModel: Tagged,
    @InjectModel(PartnerAdmission.name) admissionModel: Tagged,
    @InjectModel(PartnerAsset.name) assetModel: Tagged,
    @InjectModel(InsuranceClaim.name) claimModel: Tagged,
    @InjectModel(OtCase.name) otCaseModel: Tagged,
    @InjectModel(Referral.name) referralModel: Tagged,
    private readonly audit: AuditLogService,
  ) {
    this.tagged = [
      [memberModel, 'providerId'],
      [wardModel, 'providerId'],
      [appointmentModel, 'providerId'],
      [admissionModel, 'providerId'],
      [assetModel, 'providerId'],
      [claimModel, 'providerId'],
      [otCaseModel, 'providerId'],
      [referralModel, 'toProviderId'],
    ];
  }

  /** Every name on the list or in use, with who works there and the standard name an old one stands for. */
  async list(actor: PartnerActor) {
    const { provider } = actor;
    const own = provider.departments ?? [];
    const [staff, ...used] = await Promise.all([
      this.memberModel.aggregate<{ _id: string; people: number }>([
        { $match: { providerId: provider._id } },
        { $group: { _id: '$department', people: { $sum: 1 } } },
      ]),
      ...this.tagged.map(([model, org]) =>
        model.distinct('department', { [org]: provider._id }).exec(),
      ),
    ]);
    const people = new Map(staff.map((s) => [s._id, s.people]));
    const names = [...own, ...used.flat()].filter((n): n is string => !!n);
    return [...new Set(names)]
      .sort((a, b) => a.localeCompare(b))
      .map((name) => {
        const listed = own.includes(name);
        const better =
          likelyDepartment(name) ??
          departmentName(
            name,
            own.filter((d) => d !== name),
          );
        return {
          name,
          listed,
          people: people.get(name) ?? 0,
          suggestion: better === name ? null : better,
          // "cardiologist" needs tidying up. "Emergency", if they list it, is their choice.
          untidy: better !== name && (!listed || tidyName(name) !== name),
        };
      });
  }

  /**
   * Adds a department. A name that means the same as a standard one
   * ("cardiologist") is only pointed out, unless it's meant to be separate.
   */
  async add(
    actor: PartnerActor,
    dto: AddDepartmentDto,
  ): Promise<{ name: string; status: 'added' | 'existing' | 'similar' }> {
    const { provider } = actor;
    const own = provider.departments ?? [];
    const name = departmentName(dto.name, own);
    const known = own.includes(name) || STANDARD_DEPARTMENTS.includes(name);
    const similar = known ? null : likelyDepartment(name);
    if (similar && !dto.separate) return { name: similar, status: 'similar' };
    if (!own.includes(name)) {
      provider.departments = [...own, name];
      await provider.save();
      await this.record(actor, `Department added: ${name}`);
    }
    return { name, status: known ? 'existing' : 'added' };
  }

  async remove(actor: PartnerActor, name: string) {
    const { provider } = actor;
    const here = { providerId: provider._id, department: name };
    const [people, wards] = await Promise.all([
      this.memberModel.countDocuments(here),
      this.wardModel.countDocuments(here),
    ]);
    if (people || wards) {
      const inIt = [
        people && `${people} staff`,
        wards && `${wards} ward${wards === 1 ? '' : 's'}`,
      ].filter(Boolean);
      throw new ConflictException(
        `${name} still has ${inIt.join(' and ')}. Merge it into another department instead.`,
      );
    }
    provider.departments = (provider.departments ?? []).filter(
      (d) => d !== name,
    );
    await provider.save();
    await this.record(actor, `Department removed: ${name}`);
    return this.list(actor);
  }

  /**
   * Renames a department everywhere it's used, in every spelling it was typed
   * in. Safe to repeat: the list itself changes last, so a merge that was cut
   * short is still offered and picks up where it stopped.
   */
  async merge(actor: PartnerActor, from: string, into: string) {
    const { provider } = actor;
    const own = provider.departments ?? [];
    const key = nameKey(from);
    // "day care" to "Day Care" must not end up as the spelling being replaced.
    const name = departmentName(
      into,
      own.filter((d) => nameKey(d) !== key),
    );
    const isOld = (d: unknown): d is string =>
      typeof d === 'string' && d !== name && nameKey(d) === key;
    let records = 0;
    for (const [model, org] of this.tagged) {
      const here = { [org]: provider._id };
      const old = (await model.distinct('department', here).exec()).filter(
        isOld,
      );
      if (!old.length) continue;
      const done = await model.updateMany(
        { ...here, department: { $in: old } },
        { $set: { department: name } },
        { timestamps: false },
      );
      records += done.modifiedCount;
    }
    if (!records && !own.some(isOld))
      throw new BadRequestException(
        `Nothing is called ${from.trim()} any more`,
      );
    provider.departments = [
      ...new Set([...own.map((d) => (isOld(d) ? name : d)), name]),
    ];
    await provider.save();
    await this.record(actor, `Department renamed: ${from.trim()} → ${name}`, {
      records,
    });
    return this.list(actor);
  }

  private record(
    actor: PartnerActor,
    label: string,
    more: Record<string, unknown> = {},
  ) {
    return this.audit.record({
      actorId: actor.userId,
      action: AuditAction.PARTNER_SETTINGS_UPDATE,
      targetType: 'Provider',
      targetId: actor.provider.id,
      metadata: { providerId: actor.provider.id, label, ...more },
      ipAddress: actor.ip,
    });
  }
}
