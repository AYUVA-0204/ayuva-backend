import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';
import {
  KeyFrame,
  KeyFrameSchema,
} from '../../clinical/schemas/key-frame.schema';

export enum AdmissionStatus {
  ADMITTED = 'admitted',
  DISCHARGED = 'discharged',
}

@Schema({ _id: false })
export class AdmissionTransfer {
  @Prop({ required: true }) at: Date;
  @Prop({ required: true }) fromWardName: string;
  @Prop({ required: true }) fromBedLabel: string;
  @Prop({ required: true }) toWardName: string;
  @Prop({ required: true }) toBedLabel: string;
  @Prop() fromDepartment?: string;
  @Prop() toDepartment?: string;
  @Prop() reason?: string;
  @Prop() byName?: string;
}
export const AdmissionTransferSchema =
  SchemaFactory.createForClass(AdmissionTransfer);

/** A bed the patient occupied, from when, at which rate (the bill's bed charges). */
@Schema({ _id: false })
export class AdmissionStayBed {
  @Prop({ required: true }) from: Date;
  @Prop({ required: true }) wardName: string;
  @Prop({ required: true }) bedLabel: string;
  @Prop({ default: 0 }) dailyRate: number;
  @Prop({ default: 0 }) taxPct: number;
}
export const AdmissionStayBedSchema =
  SchemaFactory.createForClass(AdmissionStayBed);

export const DIETS = ['normal', 'diabetic', 'soft', 'liquid', 'npo'] as const;
export type Diet = (typeof DIETS)[number];

/** What the patient may eat; "npo" (nothing by mouth) is the fasting flag on the bed. */
@Schema({ _id: false })
export class AdmissionDiet {
  @Prop({ type: String, enum: DIETS, required: true }) type: Diet;
  @Prop({ trim: true }) note?: string;
  // Fasting until a scan or an operation.
  @Prop() until?: Date;
  @Prop({ required: true }) at: Date;
  @Prop() byName?: string;
}
export const AdmissionDietSchema = SchemaFactory.createForClass(AdmissionDiet);

/** A medicine the patient goes home with, from a signed prescription of the stay. */
@Schema({ _id: false })
export class HomeMedicine {
  @Prop({ required: true }) name: string;
  @Prop({ default: '' }) dosage: string;
  @Prop({ default: '' }) frequency: string;
  @Prop({ default: '' }) duration: string;
  @Prop() instructions?: string;
  @Prop() rxNumber?: string;
}
export const HomeMedicineSchema = SchemaFactory.createForClass(HomeMedicine);

/** The doctor's "summary ready" mark: step 1 of the discharge readiness bar. */
@Schema({ _id: false })
export class DoctorSummaryReady {
  @Prop({ required: true }) at: Date;
  @Prop({ type: SchemaTypes.ObjectId, ref: 'PartnerMember' })
  byMemberId?: Types.ObjectId;
  @Prop() byName?: string;
}
export const DoctorSummaryReadySchema =
  SchemaFactory.createForClass(DoctorSummaryReady);

export const ADMISSION_TYPES = ['planned', 'emergency', 'mlc'] as const;
export type AdmissionType = (typeof ADMISSION_TYPES)[number];

export type AdmissionDocument = HydratedDocument<PartnerAdmission>;

/** An inpatient stay: admission → bed/department transfers → discharge. */
@Schema({ timestamps: true, collection: 'partner_admissions' })
export class PartnerAdmission {
  @Prop({ required: true, unique: true })
  admissionNo: string;

  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'Provider',
    required: true,
    index: true,
  })
  providerId: Types.ObjectId;

  // Set when the patient has an Ayuva account linked to this hospital; walk-ins have a name only.
  @Prop({ type: SchemaTypes.ObjectId, ref: 'User', index: true, sparse: true })
  patientId?: Types.ObjectId;

  @Prop({ required: true, trim: true })
  patientName: string;

  @Prop({ trim: true }) patientPhone?: string;
  @Prop() age?: number;
  @Prop() gender?: string;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'Ward', required: true })
  wardId: Types.ObjectId;

  @Prop({ required: true })
  wardName: string;

  @Prop({ type: SchemaTypes.ObjectId, required: true })
  bedId: Types.ObjectId;

  @Prop({ required: true })
  bedLabel: string;

  @Prop({ trim: true })
  department?: string;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'PartnerMember' })
  attendingMemberId?: Types.ObjectId;

  @Prop()
  attendingName?: string;

  @Prop({ default: '' })
  reason: string;

  @Prop({ type: String, enum: ADMISSION_TYPES, default: 'planned' })
  admissionType: AdmissionType;

  // What the desk was told about a walk-in, who has no record to read it from.
  @Prop({ trim: true }) allergies?: string;

  // Medico-legal case: who brought the patient, police station, MLC number.
  @Prop({ trim: true }) mlcDetails?: string;

  @Prop({ type: AdmissionDietSchema }) diet?: AdmissionDiet;

  // Beds occupied so far, oldest first.
  @Prop({ type: [AdmissionStayBedSchema], default: [] })
  stay: AdmissionStayBed[];

  @Prop({ required: true })
  admittedAt: Date;

  @Prop()
  expectedDischargeAt?: Date;

  @Prop({
    type: String,
    enum: AdmissionStatus,
    default: AdmissionStatus.ADMITTED,
    index: true,
  })
  status: AdmissionStatus;

  @Prop()
  dischargedAt?: Date;

  // 'routine' | 'lama' | 'referred' | 'deceased'
  @Prop()
  dischargeType?: string;

  @Prop({ default: '' })
  dischargeNote: string;

  // A doctor marked the discharge summary ready; cleared when they take it back.
  @Prop({ type: DoctorSummaryReadySchema })
  doctorSummaryReady?: DoctorSummaryReady;

  // Medicines to continue at home, added to the patient's app on discharge.
  @Prop({ type: [HomeMedicineSchema], default: [] })
  homeMedicines: HomeMedicine[];

  // Left against advice: who accepted the risk, and the signed form.
  @Prop() dischargeSignedBy?: string;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'MedicalRecord' })
  vaultRecordId?: Types.ObjectId;

  @Prop({ type: [AdmissionTransferSchema], default: [] })
  transfers: AdmissionTransfer[];

  /** Scan pictures from the imaging viewer, printed on the discharge summary. */
  @Prop({ type: [KeyFrameSchema], default: [] })
  keyFrames: KeyFrame[];

  @Prop() admittedByName?: string;

  // The outpatient visit this stay started from.
  @Prop({ type: SchemaTypes.ObjectId, ref: 'Appointment' })
  appointmentId?: Types.ObjectId;

  createdAt?: Date;
  updatedAt?: Date;
}

export const PartnerAdmissionSchema =
  SchemaFactory.createForClass(PartnerAdmission);
PartnerAdmissionSchema.index({ providerId: 1, status: 1, admittedAt: -1 });
