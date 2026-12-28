import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Lab, LabSchema } from './schemas/lab.schema';
import { DiagnosticTest, DiagnosticTestSchema } from './schemas/diagnostic-test.schema';
import { LabsController, TestsController } from './labs.controller';
import { LabsService, TestsService } from './labs.service';
import {
  Provider,
  ProviderSchema,
} from '../providers/schemas/provider.schema';
import {
  LabCatalogItem,
  LabCatalogItemSchema,
} from '../../partner/lab/schemas/lab-catalog-item.schema';
import { AuthModule } from '../../auth/auth.module';

@Module({
  imports: [
    AuthModule,
    MongooseModule.forFeature([
      { name: Lab.name, schema: LabSchema },
      { name: DiagnosticTest.name, schema: DiagnosticTestSchema },
      { name: Provider.name, schema: ProviderSchema },
      { name: LabCatalogItem.name, schema: LabCatalogItemSchema },
    ]),
  ],
  controllers: [LabsController, TestsController],
  providers: [LabsService, TestsService],
  exports: [MongooseModule, TestsService],
})
export class LabsModule {}
