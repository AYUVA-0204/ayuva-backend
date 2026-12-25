import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';
import {
  HANDOFF_REASONS,
  SUPPORT_TOPICS,
  type HandoffReason,
  type SupportTopic,
} from '../support-rules';

export const TICKET_SOURCES = ['app', 'portal'] as const;
export type TicketSource = (typeof TICKET_SOURCES)[number];

/** waiting: nobody has picked it up; live: a person is answering; resolved: closed. */
export const TICKET_STATUSES = ['waiting', 'live', 'resolved'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export const OPEN_STATUSES: TicketStatus[] = ['waiting', 'live'];

/** One line of the chat with the help bot, as it stood when a person was called. */
@Schema({ _id: false })
export class TranscriptLine {
  @Prop({ type: String, enum: ['user', 'assistant'], required: true })
  from: 'user' | 'assistant';
  @Prop({ required: true }) text: string;
  @Prop() at?: Date;
}
export const TranscriptLineSchema =
  SchemaFactory.createForClass(TranscriptLine);

@Schema()
export class SupportMessage {
  _id: Types.ObjectId;
  /** `system`: AYUVA's own notes in the chat ("Priya has joined"), seen by both sides. */
  @Prop({ type: String, enum: ['user', 'agent', 'system'], required: true })
  from: 'user' | 'agent' | 'system';
  @Prop({ required: true }) text: string;
  @Prop({ required: true }) at: Date;
  @Prop() byName?: string;
  @Prop({ type: SchemaTypes.ObjectId, ref: 'User' }) byId?: Types.ObjectId;
}
export const SupportMessageSchema =
  SchemaFactory.createForClass(SupportMessage);

export type SupportTicketDocument = HydratedDocument<SupportTicket>;

/**
 * A chat handed from the help bot to AYUVA's support team: the bot's
 * transcript, then the live conversation. Opened from the patient app or the
 * Partner Portal, answered in the Operations Desk.
 */
@Schema({ timestamps: true, collection: 'support_tickets' })
export class SupportTicket {
  @Prop({ required: true, unique: true }) seq: number;
  /** SUP-0142 */
  @Prop({ required: true }) ticketNo: string;

  @Prop({ type: String, enum: TICKET_SOURCES, required: true })
  source: TicketSource;

  /** The login that asked: a patient, or a member of a partner's staff. */
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  })
  userId: Types.ObjectId;
  @Prop({ required: true, trim: true }) personName: string;

  // Partner Portal: their organisation, and what they do there.
  @Prop({
    type: SchemaTypes.ObjectId,
    ref: 'Provider',
    index: true,
    sparse: true,
  })
  providerId?: Types.ObjectId;
  @Prop() providerName?: string;
  @Prop() personRole?: string;

  /** Patient app: the family member they were looking after when they asked. */
  @Prop({ type: SchemaTypes.ObjectId, ref: 'User' }) aboutId?: Types.ObjectId;
  @Prop() aboutName?: string;

  /** ISO country, when the account says. */
  @Prop() region?: string;

  @Prop({ type: String, enum: HANDOFF_REASONS, required: true })
  reason: HandoffReason;
  @Prop({ type: String, enum: SUPPORT_TOPICS, required: true })
  topic: SupportTopic;
  @Prop({ default: false }) urgent: boolean;
  @Prop({ default: false }) danger: boolean;
  /** The words that brought a person in. */
  @Prop({ trim: true, maxlength: 200 }) subject: string;
  /** Where in the app or portal they were. */
  @Prop({ trim: true, maxlength: 80 }) screen?: string;

  @Prop({
    type: String,
    enum: TICKET_STATUSES,
    default: 'waiting',
    index: true,
  })
  status: TicketStatus;
  /** Set until the chat is resolved; carries the one-open-chat index below. */
  @Prop({ type: Boolean }) open?: true;

  @Prop({ type: [TranscriptLineSchema], default: [] })
  transcript: TranscriptLine[];
  @Prop({ type: [SupportMessageSchema], default: [] })
  messages: SupportMessage[];

  @Prop({ type: SchemaTypes.ObjectId, ref: 'User' })
  assignedTo?: Types.ObjectId;
  @Prop() assignedName?: string;
  @Prop() takenOverAt?: Date;

  /** Admins who have opened it, so each one is put on the audit trail once. */
  @Prop({ type: [SchemaTypes.ObjectId], default: [] })
  viewedBy: Types.ObjectId[];

  /** Since when they have been waiting for an answer; empty once answered. */
  @Prop({ index: true }) awaitingSince?: Date;
  @Prop({ required: true }) lastMessageAt: Date;
  @Prop({ default: 0 }) unreadForDesk: number;
  @Prop({ default: 0 }) unreadForUser: number;

  @Prop() resolvedAt?: Date;
  @Prop() resolvedByName?: string;
  /** `user`: they closed it themselves. */
  @Prop({ type: String, enum: ['agent', 'user'] }) closedBy?: 'agent' | 'user';
  /** What was done, for AYUVA's own staff. */
  @Prop({ trim: true, maxlength: 500 }) resolution?: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export const SupportTicketSchema = SchemaFactory.createForClass(SupportTicket);
SupportTicketSchema.index({ status: 1, lastMessageAt: -1 });
// One open chat per login and place (the app, or one organisation's portal).
// Two taps at once can't open two tickets.
SupportTicketSchema.index(
  { userId: 1, source: 1, providerId: 1 },
  {
    name: 'one_open_chat',
    unique: true,
    partialFilterExpression: { open: true },
  },
);
