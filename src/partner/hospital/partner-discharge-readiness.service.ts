import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { PartnerActor } from '../rbac/partner-perm.guard';
import {
  AdmissionDocument,
  AdmissionStatus,
  PartnerAdmission,
} from './schemas/admission.schema';
import {
  LisSample,
  LisSampleDocument,
  LisStatus,
} from './schemas/lis-sample.schema';
import { ClaimStatus } from './schemas/insurance-claim.schema';
import {
  CaseEntryDocument,
  PartnerCaseEntry,
} from './schemas/case-file.schema';
import { Dispense, DispenseDocument } from './schemas/dispense.schema';
import {
  Prescription,
  PrescriptionDocument,
  PrescriptionStatus,
} from '../clinical/schemas/prescription.schema';
import { PartnerChargesService } from './partner-charges.service';
import { PartnerClaimsService } from './partner-claims.service';
import { PartnerTelemetryService } from './partner-telemetry.service';
import { READY_AT, dischargeReadiness } from './discharge-readiness';

const OPEN_LIS = [
  LisStatus.REQUESTED,
  LisStatus.COLLECTED,
  LisStatus.RECEIVED,
  LisStatus.PROCESSING,
  LisStatus.RESULTED,
];

/**
 * The bed board's "% discharge ready" cue per admitted patient. A forecast
 * only: the discharge itself always needs a named person's approval.
 */
@Injectable()
export class PartnerDischargeReadinessService {
  constructor(
    @InjectModel(PartnerAdmission.name)
    private readonly admissionModel: Model<AdmissionDocument>,
    @InjectModel(LisSample.name)
    private readonly lisModel: Model<LisSampleDocument>,
    @InjectModel(PartnerCaseEntry.name)
    private readonly entryModel: Model<CaseEntryDocument>,
    @InjectModel(Prescription.name)
    private readonly rxModel: Model<PrescriptionDocument>,
    @InjectModel(Dispense.name)
    private readonly dispenseModel: Model<DispenseDocument>,
    private readonly telemetry: PartnerTelemetryService,
    private readonly claims: PartnerClaimsService,
    private readonly charges: PartnerChargesService,
  ) {}

  async forProvider(actor: PartnerActor) {
    const providerId = actor.provider._id;
    const admitted = await this.admissionModel
      .find({ providerId, status: AdmissionStatus.ADMITTED })
      .limit(1000)
      .exec();
    const ids = admitted.map((a) => a._id);
    const patientIds = admitted
      .map((a) => a.patientId)
      .filter((id): id is Types.ObjectId => !!id);
    const [warnings, claims, pending, rounds, rxList, balances] =
      await Promise.all([
        this.telemetry.warningLevels(providerId, admitted),
        this.claims.latestByAdmission(providerId, ids),
        this.lisModel
          .aggregate<{ _id: unknown; n: number }>([
            {
              $match: {
                providerId,
                admissionId: { $in: ids },
                status: { $in: OPEN_LIS },
              },
            },
            { $group: { _id: '$admissionId', n: { $sum: 1 } } },
          ])
          .exec(),
        this.entryModel
          .aggregate<{ _id: unknown; n: number }>([
            {
              $match: {
                providerId,
                admissionId: { $in: ids },
                kind: 'round',
                struckAt: { $exists: false },
              },
            },
            { $group: { _id: '$admissionId', n: { $sum: 1 } } },
          ])
          .exec(),
        patientIds.length
          ? this.rxModel
              .find({
                providerId,
                patientId: { $in: patientIds },
                status: PrescriptionStatus.SIGNED,
                dispatchTo: 'internal_pharmacy',
              })
              .select('patientId signedAt')
              .exec()
          : Promise.resolve([] as PrescriptionDocument[]),
        this.charges.balances(
          actor,
          admitted.map((a) => a.id as string),
        ),
      ]);

    const dispenses = rxList.length
      ? await this.dispenseModel
          .find({
            providerId,
            prescriptionId: { $in: rxList.map((r) => r._id) },
          })
          .select('prescriptionId')
          .lean()
          .exec()
      : [];
    const dispensedRxIds = new Set(
      dispenses
        .map((d) => d.prescriptionId?.toString())
        .filter((x): x is string => !!x),
    );

    const pendingBy = new Map(pending.map((p) => [String(p._id), p.n]));
    const roundsBy = new Map(rounds.map((r) => [String(r._id), r.n]));
    const now = new Date();
    return {
      readyAt: READY_AT,
      note: 'A rule-based forecast to help plan discharges. It never discharges anyone: a head nurse or administrator approves every discharge.',
      admissions: admitted.map((a) => {
        const c = claims.get(a.id);
        const r = dischargeReadiness({
          admittedAt: a.admittedAt,
          expectedDischargeAt: a.expectedDischargeAt ?? null,
          now,
          warning: warnings.get(a.id) ?? null,
          pendingLabs: pendingBy.get(a.id) ?? 0,
          claim: !c
            ? 'none'
            : c.cleared
              ? 'cleared'
              : c.status === ClaimStatus.REJECTED
                ? 'rejected'
                : 'pending',
        });
        // Ticked by the doctor ("Mark Doctor Summary Ready"), not by the first
        // ward round: a round on day 1 doesn't mean the summary is ready.
        const marked = a.doctorSummaryReady?.at ? a.doctorSummaryReady : null;
        const roundCount = roundsBy.get(a.id) ?? 0;
        const doctorSummaryDone =
          !!marked ||
          (a.homeMedicines?.length ?? 0) > 0 ||
          !!a.dischargeNote?.trim();
        const ordered = a.patientId
          ? rxList.filter(
              (rx) =>
                rx.patientId.equals(a.patientId!) &&
                (rx.signedAt ?? new Date(0)) >= a.admittedAt,
            )
          : [];
        const stayRx = ordered.length;
        const openRx = ordered.filter(
          (rx) => !dispensedRxIds.has(rx.id),
        ).length;
        const pharmacySettledDone = openRx === 0;
        const insuranceClearedDone = !c || c.cleared;
        const bal = balances.get(a.id);
        const approvedIns = c?.cleared
          ? (c.amountSettled ?? c.amountApproved ?? 0)
          : 0;
        const patientDue = Math.max(0, (bal?.balance ?? 0) - approvedIns);
        const coPayPaidDone = patientDue <= 0;

        return {
          admissionId: a.id,
          bedId: a.bedId.toString(),
          ...r,
          steps: [
            {
              key: 'doctor_summary',
              label: 'Doctor Summary',
              done: doctorSummaryDone,
              detail: marked
                ? `Marked ready by ${marked.byName ?? 'the doctor'}`
                : doctorSummaryDone
                  ? 'Discharge note / home medicines ready'
                  : roundCount > 0
                    ? `${roundCount} ward round${roundCount === 1 ? '' : 's'} written · doctor to mark ready`
                    : 'Doctor to write rounds and mark ready',
            },
            {
              key: 'pharmacy_settled',
              label: 'Pharmacy Settled',
              done: pharmacySettledDone,
              detail: pharmacySettledDone
                ? stayRx
                  ? 'All ward Rx settled'
                  : 'No ward medicines ordered'
                : `${openRx} pending E-Rx in pharmacy`,
            },
            {
              key: 'insurance_cleared',
              label: 'Insurance Cleared',
              done: insuranceClearedDone,
              detail: !c
                ? 'Self-pay (no claim)'
                : c.cleared
                  ? 'Insurer cleared'
                  : 'Awaiting insurer clearance',
            },
            {
              key: 'copay_paid',
              label: 'Final Co-Pay Paid',
              done: coPayPaidDone,
              detail: coPayPaidDone
                ? 'Zero patient balance'
                : `₹${patientDue.toLocaleString('en-IN')} due`,
            },
          ],
        };
      }),
    };
  }
}
