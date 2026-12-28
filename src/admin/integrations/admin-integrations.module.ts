import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ClaudeModule } from '../../ai/claude/claude.module';
import {
  Provider,
  ProviderSchema,
} from '../../core/providers/schemas/provider.schema';
import { NotificationsModule } from '../../notifications/notifications.module';
import {
  PartnerWebhookDelivery,
  PartnerWebhookDeliverySchema,
} from '../../partner/notify/schemas/partner-webhook-delivery.schema';
import { AdminIntegrationsController } from './admin-integrations.controller';
import { AdminIntegrationsService } from './admin-integrations.service';

@Module({
  imports: [
    ClaudeModule,
    NotificationsModule,
    MongooseModule.forFeature([
      {
        name: PartnerWebhookDelivery.name,
        schema: PartnerWebhookDeliverySchema,
      },
      { name: Provider.name, schema: ProviderSchema },
    ]),
  ],
  controllers: [AdminIntegrationsController],
  providers: [AdminIntegrationsService],
})
export class AdminIntegrationsModule {}
