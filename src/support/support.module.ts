import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AdminPaymentsModule } from '../admin/payments/admin-payments.module';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { AuthModule } from '../auth/auth.module';
import {
  Appointment,
  AppointmentSchema,
} from '../core/appointments/schemas/appointment.schema';
import {
  FamilyAccess,
  FamilyAccessSchema,
} from '../core/family/schemas/family-access.schema';
import {
  Transaction,
  TransactionSchema,
} from '../core/payments/schemas/transaction.schema';
import {
  AppointmentSlot,
  AppointmentSlotSchema,
} from '../core/providers/schemas/appointment-slot.schema';
import {
  Provider,
  ProviderSchema,
} from '../core/providers/schemas/provider.schema';
import {
  MedicalRecord,
  MedicalRecordSchema,
} from '../core/records/schemas/medical-record.schema';
import { User, UserSchema } from '../core/users/schemas/user.schema';
import { NotificationsModule } from '../notifications/notifications.module';
import { PartnerModule } from '../partner/partner.module';
import {
  SupportTicket,
  SupportTicketSchema,
} from './schemas/support-ticket.schema';
import {
  AdminSupportController,
  PartnerSupportController,
  SupportController,
} from './support.controller';
import { SupportDeskService } from './support-desk.service';
import { SupportTicketsService } from './support-tickets.service';

/** Live support: from the help bots in the app and portal to AYUVA's team. */
@Module({
  imports: [
    AuthModule,
    AuditLogModule,
    NotificationsModule,
    AdminPaymentsModule,
    PartnerModule,
    MongooseModule.forFeature([
      { name: SupportTicket.name, schema: SupportTicketSchema },
      { name: User.name, schema: UserSchema },
      { name: FamilyAccess.name, schema: FamilyAccessSchema },
      { name: Provider.name, schema: ProviderSchema },
      { name: MedicalRecord.name, schema: MedicalRecordSchema },
      { name: Appointment.name, schema: AppointmentSchema },
      { name: AppointmentSlot.name, schema: AppointmentSlotSchema },
      { name: Transaction.name, schema: TransactionSchema },
    ]),
  ],
  controllers: [
    SupportController,
    PartnerSupportController,
    AdminSupportController,
  ],
  providers: [SupportTicketsService, SupportDeskService],
})
export class SupportModule {}
