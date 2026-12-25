import { ExceptionWatchService } from './exception-watch.service';
import {
  AdminIssue,
  AdminIssueSchema,
} from '../operations/schemas/admin-issue.schema';
import {
  Provider,
  ProviderSchema,
} from '../../core/providers/schemas/provider.schema';
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  AIInteractionLog,
  AIInteractionLogSchema,
} from '../../ai/ai-interaction-log/schemas/ai-interaction-log.schema';
import { AuthModule } from '../../auth/auth.module';
import { NotificationsModule } from '../../notifications/notifications.module';
import {
  SupportTicket,
  SupportTicketSchema,
} from '../../support/schemas/support-ticket.schema';
import { AdminLiveGateway } from './admin-live.gateway';
import { SystemPulseService } from './system-pulse.service';

/** The Admin Panel's live socket: system graph and log tail. */
@Module({
  imports: [
    AuthModule,
    NotificationsModule,
    MongooseModule.forFeature([
      { name: AIInteractionLog.name, schema: AIInteractionLogSchema },
      { name: AdminIssue.name, schema: AdminIssueSchema },
      { name: Provider.name, schema: ProviderSchema },
      { name: SupportTicket.name, schema: SupportTicketSchema },
    ]),
  ],
  providers: [SystemPulseService, AdminLiveGateway, ExceptionWatchService],
  exports: [SystemPulseService],
})
export class AdminLiveModule {}
