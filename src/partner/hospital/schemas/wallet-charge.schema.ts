import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export enum WalletChargeStatus {
  PENDING = 'pending',
  VERIFIED = 'verified',
  EXPIRED = 'expired',
}

export type PartnerWalletChargeDocument = HydratedDocument<PartnerWalletCharge>;

/**
 * A Care Pay charge started by scanning the patient's Emergency/Intake QR at
 * the desk. The QR only identifies the patient — the wallet isn't touched
 * until the one-time code emailed to the patient is read back and confirmed.
 */
@Schema({ timestamps: true, collection: 'partner_wallet_charges' })
export class PartnerWalletCharge {
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'Provider',
    required: true,
    index: true,
  })
  providerId: Types.ObjectId;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'User', required: true, index: true })
  patientId: Types.ObjectId;

  @Prop({ required: true, trim: true })
  patientName: string;

  @Prop({ required: true, min: 0.01 })
  amount: number;

  @Prop({ trim: true })
  description?: string;

  @Prop({ required: true })
  otpCode: string;

  @Prop({ required: true })
  otpExpiresAt: Date;

  @Prop({ default: 0 })
  attempts: number;

  @Prop({
    type: String,
    enum: WalletChargeStatus,
    default: WalletChargeStatus.PENDING,
    index: true,
  })
  status: WalletChargeStatus;

  @Prop()
  verifiedAt?: Date;

  // The desk receipt this charge settled, once confirmed.
  @Prop({ type: SchemaTypes.ObjectId, ref: 'PartnerBillPayment' })
  paymentId?: Types.ObjectId;

  @Prop()
  requestedByName?: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export const PartnerWalletChargeSchema =
  SchemaFactory.createForClass(PartnerWalletCharge);
PartnerWalletChargeSchema.index({ providerId: 1, createdAt: -1 });
