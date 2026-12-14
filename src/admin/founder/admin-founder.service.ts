import { Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { FounderDoc, FounderDocDocument } from './schemas/founder-doc.schema';
import { FounderMilestone, FounderMilestoneDocument } from './schemas/founder-milestone.schema';
import { FounderRisk, FounderRiskDocument } from './schemas/founder-risk.schema';
import { AuditLogService } from '../../audit-log/audit-log.service';
import { AuditAction } from '../../audit-log/schemas/audit-log.schema';
import { User, UserDocument, UserRole } from '../../core/users/schemas/user.schema';
import {
  Provider,
  ProviderCategory,
  ProviderDocument,
  ProviderStatus,
} from '../../core/providers/schemas/provider.schema';
import {
  Plan,
  PlanDocument,
  Subscription,
  SubscriptionDocument,
  SubscriptionStatus,
} from '../subscriptions/schemas/subscription.schema';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The sample entries an empty vault used to be filled with, matched exactly. */
const SAMPLE_DOCS: [string, string][] = [
  ['Ayuva Series-A Pitch Deck & Growth Thesis.pdf', '/vault/docs/Ayuva_Series_A_Deck.pdf'],
  ['Board Resolutions & FY26 Budget Approval.pdf', '/vault/docs/Board_Resolutions_FY26.pdf'],
  ['Master Hospital Network Master Services Agreement (MSA).pdf', '/vault/docs/Hospital_Network_MSA.pdf'],
  ['Ayuva AI 5-Year Clinical Evaluation & Governance Strategy.pdf', '/vault/docs/AI_Clinical_Strategy_2026_2031.pdf'],
];
const SAMPLE_MILESTONES: [string, string][] = [
  ['Enterprise Hospital EMR Bi-Directional Synchronization', 'Engineering & Integration Ops'],
  ['ISO-27001 & ABDM Milestone 3 Production Audit', 'Security & Compliance'],
  ['Expansion into Mumbai & Delhi Diagnostic Hubs', 'Network Growth Team'],
  ['Multi-Language Voice Assisted Symptom Navigation', 'AI Research Group'],
];
const SAMPLE_RISKS: [string, string][] = [
  ['Clinical Boundary Policy Compliance & Safe AI Output', 'Dr. Sarah Jenkins (Chief Medical Officer)'],
  ['Health Data Residency & ABDM Regulatory Updates', 'Compliance Lead'],
  ['External LIMS / EMR API Latency Spikes during Peak Hours', 'Infrastructure Lead'],
];

@Injectable()
export class AdminFounderService implements OnModuleInit {
  private readonly logger = new Logger(AdminFounderService.name);

  constructor(
    @InjectModel(FounderDoc.name)
    private readonly docModel: Model<FounderDocDocument>,
    @InjectModel(FounderMilestone.name)
    private readonly milestoneModel: Model<FounderMilestoneDocument>,
    @InjectModel(FounderRisk.name)
    private readonly riskModel: Model<FounderRiskDocument>,
    private readonly auditLogService: AuditLogService,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Provider.name) private readonly providerModel: Model<ProviderDocument>,
    @InjectModel(Plan.name) private readonly planModel: Model<PlanDocument>,
    @InjectModel(Subscription.name)
    private readonly subscriptionModel: Model<SubscriptionDocument>,
  ) {}

  /**
   * Removes the sample vault documents, roadmap milestones and risks that
   * earlier versions inserted, matched exactly. Runs in the background at
   * start-up and never holds it up.
   */
  onModuleInit() {
    void Promise.all([
      this.docModel
        .deleteMany({ $or: SAMPLE_DOCS.map(([title, fileUrl]) => ({ title, fileUrl })) })
        .exec(),
      this.milestoneModel
        .deleteMany({ $or: SAMPLE_MILESTONES.map(([title, owner]) => ({ title, owner })) })
        .exec(),
      this.riskModel
        .deleteMany({ $or: SAMPLE_RISKS.map(([title, owner]) => ({ title, owner })) })
        .exec(),
    ])
      .then((results) => {
        const n = results.reduce((sum, r) => sum + r.deletedCount, 0);
        if (n) this.logger.log(`Removed ${n} sample Founder Vault entr${n === 1 ? 'y' : 'ies'}`);
      })
      .catch((err: Error) => this.logger.warn(`Founder Vault sample clean-up skipped: ${err.message}`));
  }

  /**
   * Figures AYUVA can work out from its own data. Company finances (capital
   * raised, cash, burn, runway, margin, LTV/CAC) aren't recorded anywhere in
   * AYUVA, so they come back empty (null) rather than as sample numbers.
   */
  async getExecutiveMetrics() {
    const now = Date.now();
    const ninetyDaysAgo = new Date(now - 90 * DAY_MS);
    // Desk-registered and family accounts can't sign in, so they don't count.
    const canSignIn = {
      role: UserRole.PATIENT,
      managedBy: null,
      managedByProviderId: null,
      createdAt: { $lte: ninetyDaysAgo },
    };
    const [mrrRows, cohort, returning, hospitalPartners] = await Promise.all([
      this.subscriptionModel.aggregate<{ mrr: number }>([
        { $match: { status: SubscriptionStatus.ACTIVE } },
        {
          $lookup: {
            from: this.planModel.collection.name,
            localField: 'planId',
            foreignField: '_id',
            as: 'plan',
          },
        },
        { $unwind: '$plan' },
        { $group: { _id: null, mrr: { $sum: { $ifNull: ['$plan.priceMonthly', 0] } } } },
      ]),
      this.userModel.countDocuments(canSignIn),
      this.userModel.countDocuments({ ...canSignIn, lastLoginAt: { $gte: ninetyDaysAgo } }),
      this.providerModel.countDocuments({
        type: ProviderCategory.HOSPITAL,
        status: { $in: [ProviderStatus.ACTIVE, ProviderStatus.VERIFIED] },
      }),
    ]);
    const mrr = mrrRows[0]?.mrr ?? 0;
    return {
      arr: mrr * 12,
      mrr,
      momGrowthPercent: null,
      grossMarginPercent: null,
      netBurnRateMonthly: null,
      runwayMonths: null,
      activePatientRetentionRate:
        cohort > 0 ? Math.round((returning / cohort) * 1000) / 10 : null,
      ltvCacRatio: null,
      totalCapitalRaised: null,
      cashInBank: null,
      strategicPartnerCount: hospitalPartners,
    };
  }

  // The vault, roadmap and risk register list only what was added to them. (An
  // empty one used to be filled with sample entries, such as a pitch deck that
  // didn't exist and a made-up Chief Medical Officer.)
  async getDocuments(actorId: string, actorName = 'Founder'): Promise<FounderDoc[]> {
    const docs = await this.docModel.find().sort({ createdAt: -1 }).exec();
    await this.auditLogService.record({
      actorId: actorId as any,
      action: AuditAction.RECORD_VIEW,
      targetType: 'FounderVaultDocuments',
      metadata: { action: 'founder_vault_accessed', actorName },
    });
    return docs;
  }

  async createDocument(data: Partial<FounderDoc>, actorId: string, actorName = 'Founder'): Promise<FounderDoc> {
    const doc = new this.docModel({
      ...data,
      uploadedBy: actorName,
    });
    const saved = await doc.save();

    await this.auditLogService.record({
      actorId: actorId as any,
      action: AuditAction.ADMIN_USER_CREATE,
      targetType: 'FounderDoc',
      targetId: saved._id as any,
      metadata: { title: saved.title, confidentiality: saved.confidentialityLevel },
    });

    return saved;
  }

  async getMilestones(): Promise<FounderMilestone[]> {
    const list = await this.milestoneModel.find().sort({ targetQuarter: 1 }).exec();
    return list;
  }

  async createMilestone(data: Partial<FounderMilestone>): Promise<FounderMilestone> {
    const item = new this.milestoneModel(data);
    return item.save();
  }

  async updateMilestone(id: string, update: Partial<FounderMilestone>): Promise<FounderMilestone> {
    const updated = await this.milestoneModel.findByIdAndUpdate(id, update, { new: true }).exec();
    if (!updated) throw new NotFoundException(`Milestone ${id} not found`);
    return updated;
  }

  async getRisks(): Promise<FounderRisk[]> {
    const risks = await this.riskModel.find().sort({ impact: -1 }).exec();
    return risks;
  }

  async createRisk(data: Partial<FounderRisk>): Promise<FounderRisk> {
    const item = new this.riskModel(data);
    return item.save();
  }
}
