import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../../auth/auth.module';
import { AppointmentsModule } from '../../core/appointments/appointments.module';
import {
  Appointment,
  AppointmentSchema,
} from '../../core/appointments/schemas/appointment.schema';
import {
  AppointmentSlot,
  AppointmentSlotSchema,
} from '../../core/providers/schemas/appointment-slot.schema';
import {
  Provider,
  ProviderSchema,
} from '../../core/providers/schemas/provider.schema';
import { User, UserSchema } from '../../core/users/schemas/user.schema';
import {
  PartnerLabOrder,
  PartnerLabOrderSchema,
} from '../../partner/lab/schemas/lab-order.schema';
import {
  Teleconsult,
  TeleconsultSchema,
} from '../../partner/teleconsult/schemas/teleconsult.schema';
import { AdminAppointmentsController } from './admin-appointments.controller';
import { AdminBookingsService } from './admin-bookings.service';

/**
 * Changing a booking goes through the real AppointmentsService (reschedule/
 * cancel atomicity, reminder cancellation), so that logic isn't duplicated here
 * (PRD Admin Portal Appointment Slot Management). The bookings feed only reads.
 */
@Module({
  imports: [
    AuthModule,
    AppointmentsModule,
    MongooseModule.forFeature([
      { name: Appointment.name, schema: AppointmentSchema },
      { name: AppointmentSlot.name, schema: AppointmentSlotSchema },
      { name: PartnerLabOrder.name, schema: PartnerLabOrderSchema },
      { name: Teleconsult.name, schema: TeleconsultSchema },
      { name: Provider.name, schema: ProviderSchema },
      { name: User.name, schema: UserSchema },
    ]),
  ],
  controllers: [AdminAppointmentsController],
  providers: [AdminBookingsService],
})
export class AdminAppointmentsModule {}
