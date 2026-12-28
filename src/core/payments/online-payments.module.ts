import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../../auth/auth.module';
import { NotificationsModule } from '../../notifications/notifications.module';
import {
  Appointment,
  AppointmentSchema,
} from '../appointments/schemas/appointment.schema';
import { Provider, ProviderSchema } from '../providers/schemas/provider.schema';
import { OnlinePaymentsController } from './online-payments.controller';
import { OnlinePaymentsService } from './online-payments.service';
import { RazorpayClient } from './razorpay.client';
import { Transaction, TransactionSchema } from './schemas/transaction.schema';

@Module({
  imports: [
    AuthModule,
    NotificationsModule,
    MongooseModule.forFeature([
      { name: Transaction.name, schema: TransactionSchema },
      { name: Appointment.name, schema: AppointmentSchema },
      { name: Provider.name, schema: ProviderSchema },
    ]),
  ],
  controllers: [OnlinePaymentsController],
  providers: [OnlinePaymentsService, RazorpayClient],
  exports: [OnlinePaymentsService],
})
export class OnlinePaymentsModule {}
