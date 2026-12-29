import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';
import {
  BLOOD_COMPONENTS,
  BLOOD_GROUPS,
  STORAGE_KINDS,
  type BloodComponent,
  type BloodGroup,
  type StorageKind,
  type TtiResult,
} from '../blood-rules';

/** Licence, prices and alert limits of one blood bank. */
@Schema({ timestamps: true, collection: 'partner_blood_settings' })
export class BloodBankSettings {
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'Provider',
    required: true,
    unique: true,
  })
  providerId: Types.ObjectId;

  @Prop({ trim: true, default: '' }) licenceNo: string;
  @Prop() licenceValidUntil?: Date;

  // Rupees per bag. 0 means "not set": nothing is charged and the screen says so.
  @Prop({ default: 0, min: 0 }) crossMatchFee: number;
  @Prop({ default: 0, min: 0 }) wholeBloodPrice: number;
  @Prop({ default: 0, min: 0 }) prbcPrice: number;
  @Prop({ default: 0, min: 0 }) plateletsPrice: number;
  @Prop({ default: 0, min: 0 }) ffpPrice: number;

  @Prop({ default: 2 }) fridgeMinC: number;
  @Prop({ default: 6 }) fridgeMaxC: number;
  @Prop({ default: -30 }) freezerMaxC: number;
  @Prop({ default: 20 }) agitatorMinC: number;
  @Prop({ default: 24 }) agitatorMaxC: number;
  // A door left open for a moment isn't an alarm; this long is.
  @Prop({ default: 10, min: 0 }) alertDelayMinutes: number;
  @Prop({ default: 5, min: 1 }) expiryAlertDays: number;
}
export type BloodBankSettingsDocument = HydratedDocument<BloodBankSettings>;
export const BloodBankSettingsSchema =
  SchemaFactory.createForClass(BloodBankSettings);

export const DONATION_SOURCES = [
  'voluntary',
  'replacement',
  // Bags received from another blood centre, with its screening certificate.
  'blood_centre',
] as const;
export type DonationSource = (typeof DONATION_SOURCES)[number];

@Schema({ _id: false })
export class ScreeningTest {
  @Prop({ type: String, required: true }) result: TtiResult;
  @Prop() at?: Date;
  @Prop() byName?: string;
}
export const ScreeningTestSchema = SchemaFactory.createForClass(ScreeningTest);

/** The five mandatory infection tests. A missing entry has not been tested. */
@Schema({ _id: false })
export class ScreeningPanel {
  @Prop({ type: ScreeningTestSchema }) hiv?: ScreeningTest;
  @Prop({ type: ScreeningTestSchema }) hbsag?: ScreeningTest;
  @Prop({ type: ScreeningTestSchema }) hcv?: ScreeningTest;
  @Prop({ type: ScreeningTestSchema }) malaria?: ScreeningTest;
  @Prop({ type: ScreeningTestSchema }) syphilis?: ScreeningTest;
}
export const ScreeningPanelSchema =
  SchemaFactory.createForClass(ScreeningPanel);

export type DonationStatus = 'quarantine' | 'released' | 'reactive';

/**
 * One donation (or one batch received from another blood centre). Its five
 * tests decide for every bag made from it: until all are non-reactive and it
 * is released, those bags stay in quarantine.
 */
@Schema({ timestamps: true, collection: 'partner_blood_donations' })
export class BloodDonation {
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'Provider',
    required: true,
    index: true,
  })
  providerId: Types.ObjectId;
  @Prop({ required: true }) donationNo: string;
  @Prop({ required: true }) bagNo: string;

  @Prop({ type: String, enum: DONATION_SOURCES, required: true })
  source: DonationSource;
  @Prop({ trim: true }) donorName?: string;
  @Prop() donorAge?: number;
  @Prop() donorGender?: string;
  @Prop({ trim: true }) donorPhone?: string;
  // A replacement donor gives for a patient of the hospital.
  @Prop({ trim: true }) replacementFor?: string;
  @Prop({ trim: true }) supplierName?: string;
  @Prop({ trim: true }) supplierLicenceNo?: string;
  // Tested by the supplying blood bank, as someone here confirmed on receipt.
  // Its five tests stay empty: they weren't done here.
  @Prop() screenedBySupplier?: boolean;

  @Prop({ type: String, enum: BLOOD_GROUPS, required: true })
  group: BloodGroup;
  // A bag received ready to use says when it expires, not always when it was given.
  @Prop() collectedAt?: Date;

  @Prop({ type: ScreeningPanelSchema, default: () => ({}) })
  tests: ScreeningPanel;
  @Prop({ type: String, default: 'quarantine', index: true })
  status: DonationStatus;
  @Prop() releasedAt?: Date;
  @Prop() releasedByName?: string;
  @Prop() registeredByName?: string;

  createdAt?: Date;
}
export type BloodDonationDocument = HydratedDocument<BloodDonation>;
export const BloodDonationSchema = SchemaFactory.createForClass(BloodDonation);
BloodDonationSchema.index({ providerId: 1, donationNo: 1 }, { unique: true });
BloodDonationSchema.index({ providerId: 1, bagNo: 1 }, { unique: true });

export const UNIT_STATUSES = [
  'quarantine',
  // A reactive donation: may only be discarded.
  'blocked',
  'available',
  // Cross-matched for one request.
  'reserved',
  // Out of the blood bank, on its way to the patient.
  'issued',
  'transfusing',
  'transfused',
  // Sent to another hospital.
  'dispatched',
  // Whole blood that was split into the donation's component bags.
  'separated',
  'discarded',
] as const;
export type UnitStatus = (typeof UNIT_STATUSES)[number];
/** Still in the building and not yet used. */
export const IN_HOUSE: UnitStatus[] = [
  'quarantine',
  'blocked',
  'available',
  'reserved',
  'issued',
];

@Schema({ _id: false })
export class UnitEvent {
  @Prop({ required: true }) at: Date;
  @Prop({ required: true }) what: string;
  @Prop() byName?: string;
}
export const UnitEventSchema = SchemaFactory.createForClass(UnitEvent);

/** One bag of blood or a component, by its barcode. */
@Schema({ timestamps: true, collection: 'partner_blood_units' })
export class BloodUnit {
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'Provider',
    required: true,
    index: true,
  })
  providerId: Types.ObjectId;
  @Prop({ type: SchemaTypes.ObjectId, ref: 'BloodDonation', required: true })
  donationId: Types.ObjectId;

  @Prop({ required: true }) bagNo: string;
  @Prop({ trim: true }) batchNo?: string;
  @Prop({ type: String, enum: BLOOD_COMPONENTS, required: true })
  component: BloodComponent;
  @Prop({ type: String, enum: BLOOD_GROUPS, required: true })
  group: BloodGroup;
  @Prop() volumeMl?: number;
  @Prop() collectedAt?: Date;
  @Prop({ required: true }) expiresAt: Date;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'BloodStorage' })
  storageId?: Types.ObjectId;
  // Where in the fridge, e.g. "Shelf 2".
  @Prop({ trim: true }) slot?: string;

  @Prop({
    type: String,
    enum: UNIT_STATUSES,
    default: 'quarantine',
    index: true,
  })
  status: UnitStatus;
  // Set from cross-match on, so a bag can only be used for that request.
  @Prop({ type: SchemaTypes.ObjectId, ref: 'BloodRequest' })
  requestId?: Types.ObjectId;

  @Prop() discardReason?: string;
  @Prop({ type: [UnitEventSchema], default: [] }) history: UnitEvent[];

  createdAt?: Date;
}
export type BloodUnitDocument = HydratedDocument<BloodUnit>;
export const BloodUnitSchema = SchemaFactory.createForClass(BloodUnit);
BloodUnitSchema.index({ providerId: 1, bagNo: 1 }, { unique: true });
BloodUnitSchema.index({ providerId: 1, status: 1, expiresAt: 1 });
BloodUnitSchema.index({ donationId: 1 });

/** Temperature outside the limits, from its first reading until it recovers. */
@Schema({ _id: false })
export class StorageExcursion {
  @Prop({ required: true }) startedAt: Date;
  @Prop({ required: true }) worstC: number;
  @Prop() alertedAt?: Date;
  @Prop() endedAt?: Date;
  @Prop() ackAt?: Date;
  @Prop() ackByName?: string;
  @Prop() ackNote?: string;
}
export const StorageExcursionSchema =
  SchemaFactory.createForClass(StorageExcursion);

/** A blood fridge, deep freezer or platelet agitator. */
@Schema({ timestamps: true, collection: 'partner_blood_storage' })
export class BloodStorage {
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'Provider',
    required: true,
    index: true,
  })
  providerId: Types.ObjectId;
  @Prop({ required: true, trim: true }) name: string;
  @Prop({ type: String, enum: STORAGE_KINDS, required: true })
  kind: StorageKind;
  @Prop({ default: true }) active: boolean;

  // Its temperature sensor's key: only a hash is kept, the key is shown once.
  @Prop() keyHash?: string;
  @Prop() keyHint?: string;

  @Prop() lastAt?: Date;
  @Prop() lastTempC?: number;
  @Prop() lastSource?: 'sensor' | 'manual';
  @Prop({ type: StorageExcursionSchema }) excursion?: StorageExcursion;

  createdAt?: Date;
}
export type BloodStorageDocument = HydratedDocument<BloodStorage>;
export const BloodStorageSchema = SchemaFactory.createForClass(BloodStorage);
BloodStorageSchema.index({ providerId: 1, name: 1 }, { unique: true });
BloodStorageSchema.index(
  { keyHash: 1 },
  { unique: true, partialFilterExpression: { keyHash: { $type: 'string' } } },
);

/** The temperature log. Kept: a licensed blood bank has to be able to show it. */
@Schema({ timestamps: false, collection: 'partner_blood_readings' })
export class BloodReading {
  @Prop({ type: SchemaTypes.ObjectId, ref: 'Provider', required: true })
  providerId: Types.ObjectId;
  @Prop({ type: SchemaTypes.ObjectId, ref: 'BloodStorage', required: true })
  storageId: Types.ObjectId;
  @Prop({ required: true }) at: Date;
  @Prop({ required: true }) tempC: number;
  @Prop({ required: true }) source: 'sensor' | 'manual';
  @Prop() byName?: string;
}
export type BloodReadingDocument = HydratedDocument<BloodReading>;
export const BloodReadingSchema = SchemaFactory.createForClass(BloodReading);
BloodReadingSchema.index({ storageId: 1, at: 1 }, { unique: true });

export const REQUEST_SOURCES = ['ward', 'ot', 'external'] as const;
export type RequestSource = (typeof REQUEST_SOURCES)[number];
export const REQUEST_PRIORITIES = ['routine', 'urgent', 'emergency'] as const;
export type RequestPriority = (typeof REQUEST_PRIORITIES)[number];

/** Another hospital that asks this blood bank for bags. */
@Schema({ _id: false })
export class ExternalHospital {
  @Prop({ required: true, trim: true }) name: string;
  @Prop({ trim: true }) contactName?: string;
  @Prop({ trim: true }) phone?: string;
  @Prop({ trim: true }) address?: string;
  @Prop({ trim: true }) gstin?: string;
}
export const ExternalHospitalSchema =
  SchemaFactory.createForClass(ExternalHospital);

export type BagStatus =
  | 'reserved'
  | 'issued'
  | 'transfusing'
  | 'transfused'
  | 'dispatched'
  | 'released'
  | 'returned'
  | 'discarded';
/** Bags that count towards a request: assigned and not handed back. */
export const HOLDING: BagStatus[] = [
  'reserved',
  'issued',
  'transfusing',
  'transfused',
  'dispatched',
];

/** A bag cross-matched for a request, and what became of it. */
@Schema({ _id: false })
export class AssignedBag {
  @Prop({ type: SchemaTypes.ObjectId, ref: 'BloodUnit', required: true })
  unitId: Types.ObjectId;
  @Prop({ required: true }) bagNo: string;
  @Prop({ type: String, required: true }) group: BloodGroup;
  @Prop({ required: true }) expiresAt: Date;
  @Prop({ type: String, required: true }) status: BagStatus;
  // False when only the group was checked: plasma, platelets, or another
  // hospital that sent no sample and cross-matches itself.
  @Prop({ default: true }) crossMatched: boolean;
  @Prop({ required: true }) matchedAt: Date;
  @Prop() matchedByName?: string;
  // Why an out-of-group platelet bag was accepted.
  @Prop() note?: string;
  @Prop() issuedAt?: Date;
  @Prop() issuedByName?: string;
  @Prop() handedTo?: string;
}
export const AssignedBagSchema = SchemaFactory.createForClass(AssignedBag);

/** A cross-match that failed; the bag stays in stock for others. */
@Schema({ _id: false })
export class FailedMatch {
  @Prop({ required: true }) bagNo: string;
  @Prop({ required: true }) at: Date;
  @Prop() byName?: string;
  @Prop() note?: string;
}
export const FailedMatchSchema = SchemaFactory.createForClass(FailedMatch);

export type RequestStatus = 'open' | 'ready' | 'completed' | 'cancelled';

/** Blood asked for a ward patient, a theatre case or another hospital. */
@Schema({ timestamps: true, collection: 'partner_blood_requests' })
export class BloodRequest {
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'Provider',
    required: true,
    index: true,
  })
  providerId: Types.ObjectId;
  @Prop({ required: true }) requestNo: string;
  @Prop({ type: String, enum: REQUEST_SOURCES, required: true })
  source: RequestSource;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'PartnerAdmission', index: true })
  admissionId?: Types.ObjectId;
  @Prop() admissionNo?: string;
  @Prop({ type: SchemaTypes.ObjectId, ref: 'OtCase', index: true })
  otCaseId?: Types.ObjectId;
  @Prop() otCaseNo?: string;
  @Prop({ type: SchemaTypes.ObjectId, ref: 'User' })
  patientId?: Types.ObjectId;
  @Prop({ type: ExternalHospitalSchema }) hospital?: ExternalHospital;

  // For another hospital's patient this is whatever reference it gave, if any.
  @Prop({ default: '', trim: true }) patientName: string;
  @Prop() age?: number;
  @Prop() gender?: string;
  // Ward and bed, or the theatre.
  @Prop({ default: '' }) location: string;

  // What the ward or the patient's profile says. Never trusted on its own:
  // the group tested from the patient's sample is `testedGroup`.
  @Prop({ type: String, enum: BLOOD_GROUPS }) statedGroup?: BloodGroup;
  @Prop({ type: String, enum: BLOOD_GROUPS }) testedGroup?: BloodGroup;
  @Prop() testedAt?: Date;
  @Prop() testedByName?: string;

  @Prop({ type: String, enum: BLOOD_COMPONENTS, required: true })
  component: BloodComponent;
  @Prop({ required: true, min: 1 }) units: number;
  @Prop({ type: String, enum: REQUEST_PRIORITIES, default: 'routine' })
  priority: RequestPriority;
  @Prop() neededBy?: Date;
  @Prop({ trim: true }) indication?: string;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'PartnerMember' })
  requestedByMemberId?: Types.ObjectId;
  @Prop() requestedByName?: string;

  @Prop({ type: String, default: 'open', index: true }) status: RequestStatus;
  @Prop({ type: [AssignedBagSchema], default: [] }) bags: AssignedBag[];
  @Prop({ type: [FailedMatchSchema], default: [] })
  failedMatches: FailedMatch[];
  @Prop() cancelReason?: string;
  @Prop() closedAt?: Date;

  createdAt?: Date;
}
export type BloodRequestDocument = HydratedDocument<BloodRequest>;
export const BloodRequestSchema = SchemaFactory.createForClass(BloodRequest);
BloodRequestSchema.index({ providerId: 1, requestNo: 1 }, { unique: true });
BloodRequestSchema.index({ providerId: 1, status: 1, createdAt: -1 });

export const VITAL_PHASES = ['before', 'during', 'after'] as const;
export type VitalPhase = (typeof VITAL_PHASES)[number];

@Schema({ _id: false })
export class TransfusionVitals {
  @Prop({ type: String, enum: VITAL_PHASES, required: true })
  phase: VitalPhase;
  @Prop({ required: true }) at: Date;
  @Prop() byName?: string;
  @Prop() hr?: number;
  @Prop() spo2?: number;
  @Prop() rr?: number;
  @Prop() systolic?: number;
  @Prop() diastolic?: number;
  @Prop() tempC?: number;
}
export const TransfusionVitalsSchema =
  SchemaFactory.createForClass(TransfusionVitals);

@Schema({ _id: false })
export class BilledLine {
  @Prop({ required: true }) name: string;
  @Prop({ required: true }) amount: number;
}
export const BilledLineSchema = SchemaFactory.createForClass(BilledLine);

/** One bag given to one patient. */
@Schema({ timestamps: true, collection: 'partner_blood_transfusions' })
export class BloodTransfusion {
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'Provider',
    required: true,
    index: true,
  })
  providerId: Types.ObjectId;
  @Prop({ type: SchemaTypes.ObjectId, ref: 'BloodRequest', required: true })
  requestId: Types.ObjectId;
  @Prop({ required: true }) requestNo: string;
  // One bag is transfused once.
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'BloodUnit',
    required: true,
    unique: true,
  })
  unitId: Types.ObjectId;
  @Prop({ required: true }) bagNo: string;
  @Prop({ type: String, required: true }) component: BloodComponent;
  @Prop({ type: String, required: true }) bagGroup: BloodGroup;
  @Prop({ type: String, required: true }) patientGroup: BloodGroup;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'PartnerAdmission', index: true })
  admissionId?: Types.ObjectId;
  @Prop() admissionNo?: string;
  @Prop({ type: SchemaTypes.ObjectId, ref: 'OtCase', index: true })
  otCaseId?: Types.ObjectId;
  @Prop() otCaseNo?: string;
  @Prop({ type: SchemaTypes.ObjectId, ref: 'User' })
  patientId?: Types.ObjectId;
  @Prop({ required: true }) patientName: string;
  @Prop({ default: '' }) location: string;

  // Out of the fridge since: a bag should be finished within four hours.
  @Prop() issuedAt?: Date;
  @Prop({ required: true }) startedAt: Date;
  @Prop() startedByName?: string;
  // The second person at the bedside identity check.
  @Prop() checkedWith?: string;
  @Prop({ type: [TransfusionVitalsSchema], default: [] })
  vitals: TransfusionVitals[];

  @Prop() endedAt?: Date;
  @Prop() endedByName?: string;
  @Prop() outcome?: 'completed' | 'stopped';
  @Prop() volumeMl?: number;
  @Prop({ trim: true }) reaction?: string;

  // What was put on the inpatient bill, or why nothing was.
  @Prop({ type: [BilledLineSchema], default: [] }) billed: BilledLine[];
  @Prop() notBilledReason?: string;

  createdAt?: Date;
}
export type BloodTransfusionDocument = HydratedDocument<BloodTransfusion>;
export const BloodTransfusionSchema =
  SchemaFactory.createForClass(BloodTransfusion);
BloodTransfusionSchema.index({ providerId: 1, startedAt: -1 });

@Schema({ _id: false })
export class InvoicePayment {
  @Prop({ required: true }) at: Date;
  @Prop({ required: true }) method: string;
  @Prop() reference?: string;
  @Prop() byName?: string;
}
export const InvoicePaymentSchema =
  SchemaFactory.createForClass(InvoicePayment);

/** The bill to another hospital for the bags sent to it. Voided with a reason, never deleted. */
@Schema({ timestamps: true, collection: 'partner_blood_invoices' })
export class BloodInvoice {
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'Provider',
    required: true,
    index: true,
  })
  providerId: Types.ObjectId;
  @Prop({ required: true }) invoiceNo: string;
  @Prop({ type: SchemaTypes.ObjectId, ref: 'BloodRequest', required: true })
  requestId: Types.ObjectId;
  @Prop({ required: true }) requestNo: string;
  @Prop({ type: ExternalHospitalSchema, required: true })
  hospital: ExternalHospital;
  @Prop({ default: '' }) patientRef: string;
  @Prop({ type: [String], default: [] }) bagNos: string[];
  @Prop({ type: [BilledLineSchema], default: [] }) lines: BilledLine[];
  @Prop({ required: true, min: 0 }) total: number;
  @Prop() issuedByName?: string;
  @Prop() handedTo?: string;
  @Prop({ type: InvoicePaymentSchema }) payment?: InvoicePayment;
  @Prop() voidedAt?: Date;
  @Prop() voidedByName?: string;
  @Prop() voidReason?: string;

  createdAt?: Date;
}
export type BloodInvoiceDocument = HydratedDocument<BloodInvoice>;
export const BloodInvoiceSchema = SchemaFactory.createForClass(BloodInvoice);
BloodInvoiceSchema.index({ providerId: 1, invoiceNo: 1 }, { unique: true });
