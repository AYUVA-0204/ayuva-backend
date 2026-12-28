import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export enum TransactionStatus {
  PENDING = 'PENDING',
  SUCCESSFUL = 'SUCCESSFUL',
  FAILED = 'FAILED',
  REFUNDED = 'REFUNDED',
  PARTIALLY_REFUNDED = 'PARTIALLY_REFUNDED',
}

/** Money sent back through the payment gateway for one refund. */
export interface GatewayRefund {
  /** Ours, sent with every attempt, so the same refund is never paid twice. */
  key: string;
  amount: number;
  /** `sending`: not confirmed by the gateway yet, and tried again until it is. */
  status: 'sending' | 'sent' | 'processed' | 'failed';
  refundId?: string;
  error?: string;
  at: Date;
}

export type TransactionDocument = HydratedDocument<Transaction>;

@Schema({ timestamps: true })
export class Transaction {
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  })
  patientId: Types.ObjectId;

  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'Provider',
    required: true,
    index: true,
  })
  providerId: Types.ObjectId;

  @Prop({ type: SchemaTypes.ObjectId, ref: 'Appointment' })
  appointmentId?: Types.ObjectId;

  @Prop({ required: true })
  amount: number;

  @Prop({ default: 'INR' })
  currency: string;

  @Prop()
  paymentMethod?: string;

  @Prop({
    type: String,
    enum: TransactionStatus,
    default: TransactionStatus.PENDING,
    index: true,
  })
  status: TransactionStatus;

  @Prop()
  paidAt?: Date;

  @Prop()
  refundedAt?: Date;

  @Prop()
  refundAmount?: number;

  @Prop()
  refundReason?: string;

  // Partner payout tracking (P06) — only meaningful when the platform collected the fee.
  @Prop({ type: String, enum: ['unsettled', 'settled'], default: 'unsettled', index: true })
  settlementStatus: string;

  @Prop()
  settledAt?: Date;

  // Paid online: who took the money, and their ids for it. Unset = recorded by hand.
  @Prop({ type: String, enum: ['razorpay'] })
  gateway?: 'razorpay';

  @Prop({ index: { unique: true, sparse: true } })
  gatewayOrderId?: string;

  @Prop()
  gatewayPaymentId?: string;

  @Prop({ type: [SchemaTypes.Mixed], default: undefined })
  gatewayRefunds?: GatewayRefund[];

  // When the gateway was last asked about an order nobody has paid yet.
  @Prop()
  gatewayCheckedAt?: Date;

  @Prop({ type: SchemaTypes.Mixed, default: {} })
  metadata: Record<string, any>;

  createdAt?: Date;
  updatedAt?: Date;
}

export const TransactionSchema = SchemaFactory.createForClass(Transaction);
