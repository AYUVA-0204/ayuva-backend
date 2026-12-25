import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { ClaudeService } from '../../ai/claude/claude.service';
import { serviceUse } from '../../common/observability/service-use';
import { MailService } from '../../mail/mail.service';
import {
  FCM_SENDER,
  type FcmSender,
} from '../../notifications/fcm/fcm-sender.interface';
import { SMS_SENDER, type SmsSender } from '../../notifications/sms/sms-sender';
import {
  WHATSAPP_SENDER,
  type WhatsAppSender,
} from '../../notifications/sms/whatsapp-sender';
import { TRIGGER_CATALOG } from '../../partner/notify/partner-triggers';
import {
  PartnerWebhookDelivery,
  PartnerWebhookDeliveryDocument,
} from '../../partner/notify/schemas/partner-webhook-delivery.schema';
import { describeServices } from './outside-services';

const LATEST = 100;

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};

@Injectable()
export class AdminIntegrationsService {
  constructor(
    @Inject(FCM_SENDER) private readonly push: FcmSender,
    @Inject(WHATSAPP_SENDER) private readonly whatsapp: WhatsAppSender,
    @Inject(SMS_SENDER) private readonly sms: SmsSender,
    private readonly mail: MailService,
    private readonly claude: ClaudeService,
    @InjectModel(PartnerWebhookDelivery.name)
    private readonly deliveryModel: Model<PartnerWebhookDeliveryDocument>,
  ) {}

  /** Each outside service as this server really has it, with setting names only. */
  services() {
    const { env } = process;
    return {
      startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(),
      services: describeServices(
        env,
        {
          push: !!this.push.live,
          whatsapp: this.whatsapp.live,
          sms: !!this.sms.live,
          email: this.mail.live,
          ai: this.claude.isEnabled(),
          video: !!env.TELECONSULT_TURN_URLS?.trim(),
          google: !!(
            env.GOOGLE_WEB_CLIENT_ID ||
            env.GOOGLE_ANDROID_CLIENT_ID ||
            env.GOOGLE_IOS_CLIENT_ID
          ),
        },
        (service) => serviceUse.get(service),
      ),
    };
  }

  /**
   * The latest events sent to hospitals' and labs' own systems. The address is
   * cut to its host: the rest of it can hold the partner's key.
   */
  async deliveries() {
    const rows = await this.deliveryModel
      .find()
      .sort({ createdAt: -1 })
      .limit(LATEST)
      .populate<{ providerId: { _id: Types.ObjectId; name: string } | null }>(
        'providerId',
        'name',
      )
      .lean()
      .exec();
    return rows.map((r) => ({
      id: r._id.toString(),
      provider: r.providerId?.name ?? 'Removed provider',
      event:
        TRIGGER_CATALOG.find((t) => String(t.trigger) === r.trigger)?.label ??
        r.trigger,
      host: hostOf(r.url),
      ok: r.ok,
      statusCode: r.statusCode ?? null,
      error: r.error ?? null,
      durationMs: r.durationMs,
      test: r.test,
      at: r.createdAt,
    }));
  }
}
