import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { AuthModule } from '../auth/auth.module';
import { VedaEntry, VedaEntrySchema } from './schemas/veda-entry.schema';
import { AdminVedaController, VedaController } from './veda.controller';
import { VedaService } from './veda.service';

@Module({
  imports: [
    AuthModule,
    AuditLogModule,
    MongooseModule.forFeature([
      { name: VedaEntry.name, schema: VedaEntrySchema },
    ]),
  ],
  controllers: [VedaController, AdminVedaController],
  providers: [VedaService],
})
export class VedaModule {}
