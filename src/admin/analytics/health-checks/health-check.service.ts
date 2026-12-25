import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  AIInteractionLog,
  AIInteractionLogDocument,
} from '../../../ai/ai-interaction-log/schemas/ai-interaction-log.schema';
import {
  requestMetrics,
  type TrafficArea,
} from '../../../common/observability/request-metrics';
import { timed } from '../../../common/observability/timed';
import {
  Hospital,
  HospitalDocument,
  HospitalType,
} from '../../../core/hospitals/schemas/hospital.schema';
import { Lab, LabDocument } from '../../../core/labs/schemas/lab.schema';
import {
  Transaction,
  TransactionDocument,
  TransactionStatus,
} from '../../../core/payments/schemas/transaction.schema';
import {
  Provider,
  ProviderCategory,
  ProviderDocument,
} from '../../../core/providers/schemas/provider.schema';
import {
  MedicalRecord,
  MedicalRecordDocument,
  RecordStatusEnhanced,
} from '../../../core/records/schemas/medical-record.schema';
import {
  User,
  UserDocument,
  UserRole,
  UserStatus,
} from '../../../core/users/schemas/user.schema';
import {
  PartnerNotificationSettings,
  PartnerNotificationSettingsDocument,
} from '../../../partner/notify/schemas/partner-notification-settings.schema';
import {
  PartnerWebhookDelivery,
  PartnerWebhookDeliveryDocument,
} from '../../../partner/notify/schemas/partner-webhook-delivery.schema';
import {
  apiStatus,
  pingStatus,
  type NodeStatus,
} from '../../live/system-pulse';
import { countDirectory } from '../../partner-directory';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Long enough for a quiet platform to have some traffic to measure. */
const TRAFFIC_WINDOW_MS = 15 * 60 * 1000;

/** One card of the ecosystem health matrix. Every figure is measured or counted. */
export interface HealthCheckResult {
  key: string;
  name: string;
  status: NodeStatus;
  /** Null when there was nothing to time. */
  latencyMs: number | null;
  /** Null when there is nothing to count yet. */
  activeCount: number | null;
  unit: string;
  /** What is behind the count. */
  detail: string;
}

export interface NetworkCounts {
  hospitals: { listed: number; live: number };
  labs: { listed: number; live: number };
}

const ago = (ms: number) => new Date(Date.now() - ms);
const percent = (part: number, whole: number) =>
  whole ? Math.round((part / whole) * 1000) / 10 : null;
const count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

@Injectable()
export class HealthCheckService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Provider.name)
    private readonly providerModel: Model<ProviderDocument>,
    @InjectModel(Lab.name) private readonly labModel: Model<LabDocument>,
    @InjectModel(Hospital.name)
    private readonly hospitalModel: Model<HospitalDocument>,
    @InjectModel(AIInteractionLog.name)
    private readonly aiLogModel: Model<AIInteractionLogDocument>,
    @InjectModel(MedicalRecord.name)
    private readonly recordModel: Model<MedicalRecordDocument>,
    @InjectModel(Transaction.name)
    private readonly transactionModel: Model<TransactionDocument>,
    @InjectModel(PartnerNotificationSettings.name)
    private readonly notifySettingsModel: Model<PartnerNotificationSettingsDocument>,
    @InjectModel(PartnerWebhookDelivery.name)
    private readonly deliveryModel: Model<PartnerWebhookDeliveryDocument>,
  ) {}

  /** Hospitals (not clinics) and labs in the directories, Partner Portal sign-ups included. */
  async network(): Promise<NetworkCounts> {
    const partners = (type: ProviderCategory) =>
      this.providerModel.find({ type }).select('name status').lean().exec();
    const [hospitals, hospitalPartners, labs, labPartners] = await Promise.all([
      this.hospitalModel
        .find({ type: { $ne: HospitalType.CLINIC } })
        .select('name status')
        .lean()
        .exec(),
      partners(ProviderCategory.HOSPITAL),
      this.labModel.find().select('name status').lean().exec(),
      partners(ProviderCategory.DIAGNOSTIC),
    ]);
    return {
      hospitals: countDirectory(hospitals, hospitalPartners),
      labs: countDirectory(labs, labPartners),
    };
  }

  async runAll(network: NetworkCounts): Promise<HealthCheckResult[]> {
    const portal = this.traffic('partner');
    const [app, ai, records, payments, integrations] = await Promise.all([
      this.userApp(),
      this.aiServices(),
      this.recordPipeline(),
      this.payments(),
      this.integrations(),
    ]);
    return [
      app,
      {
        key: 'hospital_portal',
        name: 'Hospital Command Portal',
        ...portal,
        activeCount: network.hospitals.live,
        unit: 'live hospitals',
        detail: `${network.hospitals.listed} listed`,
      },
      {
        key: 'lab_network',
        name: 'Diagnostic Lab Network',
        ...portal,
        activeCount: network.labs.live,
        unit: 'active labs',
        detail: `${network.labs.listed} listed`,
      },
      ai,
      records,
      payments,
      integrations,
    ];
  }

  /** How requests from one side of the platform have been answered lately. */
  private traffic(area: TrafficArea) {
    const seen = requestMetrics.snapshot({ area, windowMs: TRAFFIC_WINDOW_MS });
    return {
      status: apiStatus(seen),
      latencyMs: seen.count ? seen.p95Ms : null,
    };
  }

  private async userApp(): Promise<HealthCheckResult> {
    const patients = { role: UserRole.PATIENT };
    const [active, joined] = await Promise.all([
      this.userModel.countDocuments({ ...patients, status: UserStatus.ACTIVE }),
      this.userModel.countDocuments({
        ...patients,
        createdAt: { $gte: ago(7 * DAY_MS) },
      }),
    ]);
    return {
      key: 'user_app',
      name: 'User Mobile & Web App',
      ...this.traffic('app'),
      activeCount: active,
      unit: 'active users',
      detail: `${joined.toLocaleString('en-IN')} new in 7 days`,
    };
  }

  private async aiServices(): Promise<HealthCheckResult> {
    const [row] = await this.aiLogModel
      .aggregate<{ queries: number; avgMs: number | null; flagged: number }>([
        { $match: { createdAt: { $gte: ago(DAY_MS) } } },
        {
          $group: {
            _id: null,
            queries: { $sum: 1 },
            avgMs: { $avg: '$latencyMs' },
            flagged: { $sum: { $cond: ['$flagged', 1, 0] } },
          },
        },
      ])
      .exec();
    return {
      key: 'ai_services',
      name: 'AYUVA AI Reasoning Engine',
      status: row ? 'operational' : 'idle',
      latencyMs: row?.avgMs == null ? null : Math.round(row.avgMs),
      activeCount: row?.queries ?? 0,
      unit: 'queries 24h',
      detail: `${row?.flagged ?? 0} flagged`,
    };
  }

  private async recordPipeline(): Promise<HealthCheckResult> {
    const [total, problems, pingMs] = await Promise.all([
      this.recordModel.countDocuments(),
      this.recordModel.countDocuments({
        status: {
          $in: [RecordStatusEnhanced.FAILED, RecordStatusEnhanced.NEEDS_REVIEW],
        },
      }),
      timed(() => this.recordModel.db.db!.admin().ping()),
    ]);
    return {
      key: 'record_pipeline',
      name: 'Record Vault & OCR Pipeline',
      status: pingStatus(pingMs !== null, pingMs, 250),
      latencyMs: pingMs,
      activeCount: percent(total - problems, total),
      unit: '% clean ingestion',
      detail: `${problems.toLocaleString('en-IN')} to review`,
    };
  }

  private async payments(): Promise<HealthCheckResult> {
    const since = { createdAt: { $gte: ago(30 * DAY_MS) } };
    const [failed, tried] = await Promise.all([
      this.transactionModel.countDocuments({
        ...since,
        status: TransactionStatus.FAILED,
      }),
      this.transactionModel.countDocuments({
        ...since,
        status: { $ne: TransactionStatus.PENDING },
      }),
    ]);
    const rate = percent(tried - failed, tried);
    return {
      key: 'payment_systems',
      name: 'Payments & Settlement Mesh',
      status: rate === null ? 'idle' : rate < 80 ? 'degraded' : 'operational',
      latencyMs: null,
      activeCount: rate,
      unit: '% success rate',
      detail: `${count(tried, 'payment')} in 30 days`,
    };
  }

  /** The webhooks partners have switched on for their own systems. */
  private async integrations(): Promise<HealthCheckResult> {
    const [active, [sent]] = await Promise.all([
      this.notifySettingsModel.countDocuments({ 'webhook.enabled': true }),
      this.deliveryModel
        .aggregate<{ total: number; failed: number; avgMs: number }>([
          { $match: { createdAt: { $gte: ago(DAY_MS) } } },
          {
            $group: {
              _id: null,
              total: { $sum: 1 },
              failed: { $sum: { $cond: ['$ok', 0, 1] } },
              avgMs: { $avg: '$durationMs' },
            },
          },
        ])
        .exec(),
    ]);
    return {
      key: 'integrations',
      name: 'External EMR & API Connectors',
      status: !active
        ? 'idle'
        : sent && sent.failed / sent.total >= 0.25
          ? 'degraded'
          : 'operational',
      latencyMs: sent ? Math.round(sent.avgMs) : null,
      activeCount: active,
      unit: active === 1 ? 'active webhook' : 'active webhooks',
      detail: sent
        ? `${sent.failed} of ${sent.total} failed`
        : 'None sent today',
    };
  }
}
