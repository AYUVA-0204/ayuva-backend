import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { AuthModule } from '../auth/auth.module';
import {
  Appointment,
  AppointmentSchema,
} from '../core/appointments/schemas/appointment.schema';
import { LabsModule } from '../core/labs/labs.module';
import { User, UserSchema } from '../core/users/schemas/user.schema';
import {
  PartnerLabOrder,
  PartnerLabOrderSchema,
} from '../partner/lab/schemas/lab-order.schema';
import { AdTargetsService } from './ad-targets.service';
import { AdminAdsService } from './admin-ads.service';
import { AdminAdsController, AdsController } from './ads.controller';
import { AdsService } from './ads.service';
import { AdCampaign, AdCampaignSchema } from './schemas/ad-campaign.schema';
import { AdDay, AdDaySchema } from './schemas/ad-day.schema';
import { AdImage, AdImageSchema } from './schemas/ad-image.schema';
import { AdTouch, AdTouchSchema } from './schemas/ad-touch.schema';

@Module({
  imports: [
    AuthModule,
    AuditLogModule,
    LabsModule,
    MongooseModule.forFeature([
      { name: AdCampaign.name, schema: AdCampaignSchema },
      { name: AdImage.name, schema: AdImageSchema },
      { name: AdDay.name, schema: AdDaySchema },
      { name: AdTouch.name, schema: AdTouchSchema },
      { name: Appointment.name, schema: AppointmentSchema },
      { name: PartnerLabOrder.name, schema: PartnerLabOrderSchema },
      { name: User.name, schema: UserSchema },
    ]),
  ],
  controllers: [AdsController, AdminAdsController],
  providers: [AdsService, AdminAdsService, AdTargetsService],
  exports: [AdsService],
})
export class AdsModule {}
