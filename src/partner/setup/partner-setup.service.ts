import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  Provider,
  ProviderDocument,
} from '../../core/providers/schemas/provider.schema';
import {
  Appointment,
  AppointmentDocument,
} from '../../core/appointments/schemas/appointment.schema';
import {
  MemberStatus,
  PartnerMember,
  PartnerMemberDocument,
} from '../staff/schemas/partner-member.schema';
import {
  LabCatalogItem,
  LabCatalogItemDocument,
} from '../lab/schemas/lab-catalog-item.schema';
import {
  LabOrderDocument,
  PartnerLabOrder,
} from '../lab/schemas/lab-order.schema';
import {
  AdmissionDocument,
  PartnerAdmission,
} from '../hospital/schemas/admission.schema';
import { Ward, WardDocument } from '../hospital/schemas/ward.schema';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import { OrgType, StaffRole } from '../rbac/partner-permissions';

const LETTERHEAD_FIELDS = [
  'displayName',
  'tagline',
  'addressLine',
  'contactLine',
  'registrationLine',
  'nablNumber',
  'footerNote',
  'logoRef',
] as const;

/**
 * The dashboard's 3-step Quick Start for a new organisation: letterhead set
 * up, doctors / wards / tests added, first patient booked. Counts only, no
 * patient details.
 */
@Injectable()
export class PartnerSetupService {
  constructor(
    @InjectModel(Provider.name)
    private readonly providerModel: Model<ProviderDocument>,
    @InjectModel(PartnerMember.name)
    private readonly memberModel: Model<PartnerMemberDocument>,
    @InjectModel(Ward.name)
    private readonly wardModel: Model<WardDocument>,
    @InjectModel(LabCatalogItem.name)
    private readonly testModel: Model<LabCatalogItemDocument>,
    @InjectModel(Appointment.name)
    private readonly appointmentModel: Model<AppointmentDocument>,
    @InjectModel(PartnerLabOrder.name)
    private readonly labOrderModel: Model<LabOrderDocument>,
    @InjectModel(PartnerAdmission.name)
    private readonly admissionModel: Model<AdmissionDocument>,
  ) {}

  async progress(actor: PartnerActor) {
    const providerId = actor.provider._id;
    const orgType = actor.orgType;
    // A clinic's admin is the practising doctor who owns it.
    const doctorRoles =
      orgType === OrgType.CLINIC
        ? [StaffRole.DOCTOR, StaffRole.ADMIN]
        : [StaffRole.DOCTOR];
    const [provider, doctors, wards, tests, appointment, labOrder, admission] =
      await Promise.all([
        this.providerModel.findById(providerId).select('letterhead').lean(),
        orgType === OrgType.DIAGNOSTIC
          ? null
          : this.memberModel.countDocuments({
              providerId,
              status: MemberStatus.ACTIVE,
              role: { $in: doctorRoles },
            }),
        orgType === OrgType.HOSPITAL
          ? this.wardModel.countDocuments({ providerId })
          : null,
        orgType === OrgType.DIAGNOSTIC
          ? this.testModel.countDocuments({ providerId, active: true })
          : null,
        this.appointmentModel.exists({ providerId }),
        orgType === OrgType.DIAGNOSTIC
          ? this.labOrderModel.exists({ providerId })
          : null,
        orgType === OrgType.HOSPITAL
          ? this.admissionModel.exists({ providerId })
          : null,
      ]);
    const letterhead = (provider?.letterhead ?? {}) as Record<string, unknown>;
    return {
      orgType,
      letterhead: LETTERHEAD_FIELDS.some((k) => {
        const v = letterhead[k];
        return typeof v === 'string' && v.trim().length > 0;
      }),
      doctors,
      wards,
      tests,
      firstPatient: !!(appointment || labOrder || admission),
    };
  }
}
