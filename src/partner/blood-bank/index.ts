import { ModelDefinition } from '@nestjs/mongoose';
import {
  BloodBankController,
  BloodSensorController,
} from './blood-bank.controller';
import { BloodDispatchService } from './blood-dispatch.service';
import { BloodRequestsService } from './blood-requests.service';
import { BloodStockService } from './blood-stock.service';
import { BloodStorageService } from './blood-storage.service';
import { BloodTransfusionService } from './blood-transfusion.service';
import {
  BloodBankSettings,
  BloodBankSettingsSchema,
  BloodDonation,
  BloodDonationSchema,
  BloodInvoice,
  BloodInvoiceSchema,
  BloodReading,
  BloodReadingSchema,
  BloodRequest,
  BloodRequestSchema,
  BloodStorage,
  BloodStorageSchema,
  BloodTransfusion,
  BloodTransfusionSchema,
  BloodUnit,
  BloodUnitSchema,
} from './schemas/blood-bank.schema';

/** Registered in PartnerModule, where the ward, theatre and billing services live. */
export const BLOOD_BANK_MODELS: ModelDefinition[] = [
  { name: BloodBankSettings.name, schema: BloodBankSettingsSchema },
  { name: BloodDonation.name, schema: BloodDonationSchema },
  { name: BloodUnit.name, schema: BloodUnitSchema },
  { name: BloodStorage.name, schema: BloodStorageSchema },
  { name: BloodReading.name, schema: BloodReadingSchema },
  { name: BloodRequest.name, schema: BloodRequestSchema },
  { name: BloodTransfusion.name, schema: BloodTransfusionSchema },
  { name: BloodInvoice.name, schema: BloodInvoiceSchema },
];
export const BLOOD_BANK_CONTROLLERS = [
  BloodBankController,
  BloodSensorController,
];
export const BLOOD_BANK_SERVICES = [
  BloodStockService,
  BloodStorageService,
  BloodRequestsService,
  BloodTransfusionService,
  BloodDispatchService,
];
