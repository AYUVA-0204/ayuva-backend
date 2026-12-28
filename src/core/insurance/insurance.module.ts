import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { User, UserSchema } from '../users/schemas/user.schema';
import { StorageModule } from '../../storage/storage.module';
import { InsuranceController } from './insurance.controller';
import { InsuranceService } from './insurance.service';
import {
  PatientInsurance,
  PatientInsuranceSchema,
} from './patient-insurance.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: PatientInsurance.name, schema: PatientInsuranceSchema },
      // Read by ConsentGuard.
      { name: User.name, schema: UserSchema },
    ]),
    StorageModule,
  ],
  controllers: [InsuranceController],
  providers: [InsuranceService],
  exports: [InsuranceService],
})
export class InsuranceModule {}
