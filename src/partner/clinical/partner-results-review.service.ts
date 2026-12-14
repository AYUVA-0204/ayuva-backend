import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  LisSample,
  LisSampleDocument,
  LisStatus,
} from '../hospital/schemas/lis-sample.schema';
import { isCriticalFlag } from '../lab/lab-flags';
import {
  LabOrderDocument,
  LabOrderStatus,
  PartnerLabOrder,
} from '../lab/schemas/lab-order.schema';
import { LabResult, LabResultDocument } from '../lab/schemas/lab-result.schema';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import {
  Referral,
  ReferralDocument,
} from '../referrals/schemas/referral.schema';
import {
  ResultReview,
  ResultReviewDocument,
} from './schemas/result-review.schema';

/** How far back the strip looks for newly verified results. */
export const REVIEW_WINDOW_DAYS = 14;

export interface ResultToReview {
  key: string;
  source: 'hospital_lab' | 'diagnostic_centre';
  ref: string;
  patientId: string | null;
  patientName: string;
  tests: string[];
  at: string;
  critical: boolean;
  /** Out-of-range values, e.g. "Haemoglobin 8.1 g/dL (low)". Empty when all are in range. */
  abnormal: string[];
}

const FLAG_WORD: Record<string, string> = {
  low: 'low',
  high: 'high',
  critical_low: 'critical low',
  critical_high: 'critical high',
  abnormal: 'abnormal',
};

/**
 * "Lab results to review" on a doctor's dashboard: results verified in the
 * last two weeks for tests this doctor ordered (hospital lab samples they
 * requested, and diagnostic-centre orders from their referrals), abnormal ones
 * first, until the doctor ticks them reviewed.
 */
@Injectable()
export class PartnerResultsReviewService {
  constructor(
    @InjectModel(LisSample.name)
    private readonly lisModel: Model<LisSampleDocument>,
    @InjectModel(Referral.name)
    private readonly referralModel: Model<ReferralDocument>,
    @InjectModel(PartnerLabOrder.name)
    private readonly orderModel: Model<LabOrderDocument>,
    @InjectModel(LabResult.name)
    private readonly resultModel: Model<LabResultDocument>,
    @InjectModel(ResultReview.name)
    private readonly reviewModel: Model<ResultReviewDocument>,
  ) {}

  async list(actor: PartnerActor): Promise<ResultToReview[]> {
    const since = new Date(Date.now() - REVIEW_WINDOW_DAYS * 86_400_000);
    const me = actor.member._id;
    const providerId = actor.provider._id;
    const [samples, referrals] = await Promise.all([
      this.lisModel
        .find({
          providerId,
          'requestedBy.memberId': me,
          status: LisStatus.VERIFIED,
          verifiedAt: { $gte: since },
        })
        .sort({ verifiedAt: -1 })
        .limit(100)
        .exec(),
      this.referralModel
        .find({
          fromProviderId: providerId,
          fromMemberId: me,
          labOrderId: { $exists: true, $ne: null },
        })
        .sort({ createdAt: -1 })
        .limit(300)
        .exec(),
    ]);
    const orderIds = referrals.flatMap((r) =>
      r.labOrderId ? [r.labOrderId] : [],
    );
    const [orders, results] = orderIds.length
      ? await Promise.all([
          this.orderModel
            .find({
              _id: { $in: orderIds },
              status: LabOrderStatus.DELIVERED,
              deliveredAt: { $gte: since },
            })
            .exec(),
          this.resultModel
            .find({ orderId: { $in: orderIds }, status: 'released' })
            .exec(),
        ])
      : [[], []];
    const resultByOrder = new Map(
      results.map((r) => [r.orderId.toString(), r]),
    );

    const items: ResultToReview[] = [
      ...samples.map((s) => ({
        key: `lis:${s.id as string}`,
        source: 'hospital_lab' as const,
        ref: s.accessionNo,
        patientId: s.patientId?.toString() ?? null,
        patientName: s.patientName,
        tests: s.tests,
        at: (s.verifiedAt ?? new Date()).toISOString(),
        critical: !!s.critical,
        // Hospital lab results are text entries: only the critical flag is structured.
        abnormal: [],
      })),
      ...orders.map((o) => {
        const r = resultByOrder.get(o.id as string);
        const values = (r?.tests ?? []).flatMap((t) =>
          t.values.filter((v) => FLAG_WORD[v.flag]),
        );
        return {
          key: `lab:${o.id as string}`,
          source: 'diagnostic_centre' as const,
          ref: o.orderNo,
          patientId: o.patientId.toString(),
          patientName: o.patientName,
          tests: o.items.map((i) => i.name),
          at: (o.deliveredAt ?? new Date()).toISOString(),
          critical: !!r?.critical || values.some((v) => isCriticalFlag(v.flag)),
          abnormal: values
            .slice(0, 8)
            .map(
              (v) =>
                `${v.name} ${v.value}${v.unit ? ` ${v.unit}` : ''} (${FLAG_WORD[v.flag]})`,
            ),
        };
      }),
    ];
    if (!items.length) return [];
    const reviewed = await this.reviewModel
      .find({ memberId: me, key: { $in: items.map((i) => i.key) } })
      .select('key')
      .lean()
      .exec();
    const done = new Set(reviewed.map((r) => r.key));
    return items
      .filter((i) => !done.has(i.key))
      .sort(
        (a, b) =>
          Number(b.critical) - Number(a.critical) ||
          Number(b.abnormal.length > 0) - Number(a.abnormal.length > 0) ||
          b.at.localeCompare(a.at),
      );
  }

  async markReviewed(actor: PartnerActor, key: string) {
    if (!/^(lis|lab):[a-f0-9]{24}$/.test(key))
      throw new BadRequestException('Unknown result');
    await this.reviewModel
      .updateOne(
        { memberId: actor.member._id, key },
        {
          $setOnInsert: {
            providerId: actor.provider._id,
            memberId: actor.member._id,
            key,
          },
        },
        { upsert: true },
      )
      .exec();
    return { key, reviewed: true };
  }
}
