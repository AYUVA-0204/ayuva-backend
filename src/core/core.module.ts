import { Module } from '@nestjs/common';
import { UsersModule } from './users/users.module';
import { HealthProfileModule } from './health-profile/health-profile.module';
import { ProfileModule } from './profile/profile.module';
import { MyPlanModule } from './plans/my-plan.module';
import { WaitlistModule } from './appointments/waitlist/waitlist.module';
import { PatientLiveModule } from './live/patient-live.module';
import { MedicationsModule } from './medications/medications.module';
import { ProvidersModule } from './providers/providers.module';
import { AppointmentsModule } from './appointments/appointments.module';
import { RecordsModule } from './records/records.module';
import { FeedbackModule } from './feedback/feedback.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { HospitalsModule } from './hospitals/hospitals.module';
import { LabsModule } from './labs/labs.module';
import { PaymentsModule } from './payments/payments.module';
import { OnlinePaymentsModule } from './payments/online-payments.module';
import { AdminUsersModule } from './admin-users/admin-users.module';
import { RolesModule } from './roles/roles.module';
import { ContentModule } from './content/content.module';
import { SharingModule } from './sharing/sharing.module';

/**
 * Core Service domain (TRD §1): users, providers, appointments, records.
 * Kept as its own module tree — separate from the AI domain — so it can be
 * split into an independently deployed service later without a rewrite.
 */
import { FamilyModule } from './family/family.module';

@Module({
  imports: [
    UsersModule,
    HealthProfileModule,
    ProfileModule,
    MyPlanModule,
    WaitlistModule,
    PatientLiveModule,
    MedicationsModule,
    ProvidersModule,
    AppointmentsModule,
    RecordsModule,
    FeedbackModule,
    DashboardModule,
    HospitalsModule,
    LabsModule,
    PaymentsModule,
    OnlinePaymentsModule,
    AdminUsersModule,
    RolesModule,
    ContentModule,
    SharingModule,
    FamilyModule,
  ],
})
export class CoreModule {}
