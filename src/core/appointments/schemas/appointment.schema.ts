import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';
import { User } from '../../users/schemas/user.schema';
import { Provider } from '../../providers/schemas/provider.schema';
import { AppointmentSlot } from '../../providers/schemas/appointment-slot.schema';

export enum AppointmentStatus {
  REQUESTED = 'requested',
  PENDING = 'pending',
  CONFIRMED = 'confirmed',
  RESCHEDULED = 'rescheduled',
  COMPLETED = 'completed',
  CANCELLED_BY_PATIENT = 'cancelled_by_patient',
  CANCELLED_BY_PROVIDER = 'cancelled_by_provider',
  NO_SHOW = 'no_show',
  REFUNDED = 'refunded',
  DISPUTED = 'disputed',
}

export const TRIAGE_PRIORITIES = ['normal', 'urgent'] as const;
export type TriagePriority = (typeof TRIAGE_PRIORITIES)[number];

export type AppointmentDocument = HydratedDocument<Appointment>;

@Schema({ timestamps: true })
export class Appointment {
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: User.name,
    required: false,
    index: true,
  })
  patientId?: Types.ObjectId;

  @Prop({ default: false })
  isManual?: boolean;

  @Prop({
    type: {
      name: { type: String, required: true },
      phone: { type: String },
      email: { type: String },
      gender: { type: String },
      age: { type: Number },
      notes: { type: String },
    },
    _id: false,
  })
  manualPatient?: {
    name: string;
    phone?: string;
    email?: string;
    gender?: string;
    age?: number;
    notes?: string;
  };

  @Prop({
    type: SchemaTypes.ObjectId,
    ref: Provider.name,
    required: true,
    index: true,
  })
  providerId: Types.ObjectId;

  @Prop({
    type: SchemaTypes.ObjectId,
    ref: AppointmentSlot.name,
    required: true,
  })
  slotId: Types.ObjectId;

  @Prop({
    type: String,
    enum: AppointmentStatus,
    default: AppointmentStatus.CONFIRMED,
  })
  status: AppointmentStatus;

  @Prop({ default: false })
  reminderEnabled: boolean;

  @Prop({ type: String, enum: ['pending', 'paid', 'failed', 'refunded'], default: 'pending' })
  paymentStatus: string;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'Transaction' })
  transactionId?: Types.ObjectId;

  @Prop()
  cancelledAt?: Date;

  @Prop()
  completedAt?: Date;

  // The clinic checked the patient in ("Arrived") on the day.
  @Prop()
  arrivedAt?: Date;

  @Prop()
  disputeReason?: string;

  @Prop()
  internalNotes?: string;

  // Set when a partner schedules a follow-up from a completed visit (P05).
  @Prop({ type: SchemaTypes.ObjectId, ref: 'Appointment' })
  followUpOfId?: Types.ObjectId;

  @Prop()
  rejectionReason?: string;

  // Partner Portal: the practitioner (PartnerMember) seeing this patient, e.g.
  // a hospital front desk assigning an OPD booking to a doctor.
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'PartnerMember',
    index: true,
    sparse: true,
  })
  assignedMemberId?: Types.ObjectId;

  @Prop()
  assignedName?: string;

  // Booked at the desk: a first consultation, or the free review soon after one.
  @Prop({ type: String, enum: ['new', 'follow_up'] })
  visitType?: 'new' | 'follow_up';

  // Came without a booking.
  @Prop()
  walkIn?: boolean;

  // Where it was booked: by the patient in the app, or by the clinic. Unset on older bookings.
  @Prop({ type: String, enum: ['app', 'desk'] })
  source?: 'app' | 'desk';

  // The app banner (Growth Studio Ads) the patient tapped before booking this.
  @Prop({ type: SchemaTypes.ObjectId, index: true, sparse: true })
  adCampaignId?: Types.ObjectId;

  // A video consultation: booked as one at the desk, or the doctor opened a video room for it.
  @Prop({ type: String, enum: ['in_person', 'video'] })
  consultMode?: 'in_person' | 'video';

  // What the visit costs, fixed when it was booked at the desk.
  @Prop({ min: 0 })
  fee?: number;

  // The desk's receipt for the fee.
  @Prop()
  receiptNo?: string;

  // Queue number for the day, given on arrival.
  @Prop()
  tokenNo?: number;

  // The nurse has taken vitals: ready for the doctor.
  @Prop()
  vitalsAt?: Date;

  // The nurse's triage when taking vitals: urgent patients are seen first.
  @Prop({ type: String, enum: TRIAGE_PRIORITIES })
  triagePriority?: TriagePriority;

  // Department the visit is booked under — drives department analytics.
  @Prop()
  department?: string;

  @Prop()
  itemTitle?: string;

  @Prop()
  visitType?: string;

  @Prop()
  address?: string;

  @Prop()
  preparation?: string;

  @Prop()
  patientName?: string;

  @Prop()
  passId?: string;

  @Prop()
  price?: number;

  @Prop()
  cashback?: number;

  // What the patient is coming for, e.g. the test they picked.
  @Prop({ trim: true, maxlength: 120 })
  reason?: string;

  createdAt?: Date;
}

export const AppointmentSchema = SchemaFactory.createForClass(Appointment);
// The admin bookings feed: the newest first, or one day's visits.
AppointmentSchema.index({ createdAt: -1 });
AppointmentSchema.index({ slotId: 1 });
