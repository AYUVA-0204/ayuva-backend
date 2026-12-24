import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Provider, ProviderSchema } from './schemas/provider.schema';
import {
  AppointmentSlot,
  AppointmentSlotSchema,
} from './schemas/appointment-slot.schema';
import {
  MarketplaceTaxonomy,
  MarketplaceTaxonomySchema,
} from '../../admin/marketplace/schemas/marketplace-taxonomy.schema';
import {
  PartnerMember,
  PartnerMemberSchema,
} from '../../partner/staff/schemas/partner-member.schema';
import { ProvidersController } from './providers.controller';
import { SpecializationsController } from './specializations.controller';
import { ProvidersService } from './providers.service';
import { AuthModule } from '../../auth/auth.module';

@Module({
  imports: [
    AuthModule,
    MongooseModule.forFeature([
      { name: Provider.name, schema: ProviderSchema },
      { name: AppointmentSlot.name, schema: AppointmentSlotSchema },
      // Read-only here: patient search expands queries through these categories.
      { name: MarketplaceTaxonomy.name, schema: MarketplaceTaxonomySchema },
      // Read-only here: a search finds the hospital a specialist works at.
      { name: PartnerMember.name, schema: PartnerMemberSchema },
    ]),
  ],
  controllers: [ProvidersController, SpecializationsController],
  providers: [ProvidersService],
  exports: [MongooseModule],
})
export class ProvidersModule {}
