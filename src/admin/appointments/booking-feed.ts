import { Types } from 'mongoose';
import { AppointmentStatus } from '../../core/appointments/schemas/appointment.schema';
import { LabOrderStatus } from '../../partner/lab/schemas/lab-order.schema';

/** The bookings feed's words and rules: one vocabulary for appointments and lab orders. */

export const BOOKING_KINDS = ['visit', 'video', 'lab'] as const;
export type BookingKind = (typeof BOOKING_KINDS)[number];

export const BOOKING_STATES = [
  'requested',
  'booked',
  'in_progress',
  'done',
  'cancelled',
  'no_show',
] as const;
export type BookingState = (typeof BOOKING_STATES)[number];

export interface Standing {
  state: BookingState;
  label: string;
}

type Filter = Record<string, unknown>;

const { CONFIRMED, RESCHEDULED } = AppointmentStatus;
/** Agreed, and not over yet. */
export const AHEAD = [CONFIRMED, RESCHEDULED];

const APPOINTMENT: Record<AppointmentStatus, Standing> = {
  requested: { state: 'requested', label: 'Waiting for approval' },
  pending: { state: 'requested', label: 'Waiting for approval' },
  confirmed: { state: 'booked', label: 'Confirmed' },
  rescheduled: { state: 'booked', label: 'Rescheduled' },
  completed: { state: 'done', label: 'Completed' },
  cancelled_by_patient: { state: 'cancelled', label: 'Cancelled by patient' },
  cancelled_by_provider: { state: 'cancelled', label: 'Declined by clinic' },
  refunded: { state: 'cancelled', label: 'Refunded' },
  disputed: { state: 'cancelled', label: 'Disputed' },
  no_show: { state: 'no_show', label: 'No-show' },
};

const LAB_ORDER: Record<LabOrderStatus, Standing> = {
  ordered: { state: 'booked', label: 'Ordered' },
  sample_collected: { state: 'in_progress', label: 'Sample collected' },
  processing: { state: 'in_progress', label: 'Being tested' },
  report_ready: { state: 'in_progress', label: 'Report ready' },
  delivered: { state: 'done', label: 'Report delivered' },
  cancelled: { state: 'cancelled', label: 'Cancelled' },
};

export function appointmentStanding(
  a: { status: AppointmentStatus; arrivedAt?: Date | null },
  onCall: boolean,
): Standing {
  if (AHEAD.includes(a.status)) {
    if (onCall) return { state: 'in_progress', label: 'On a video call' };
    if (a.arrivedAt) return { state: 'in_progress', label: 'Checked in' };
  }
  return APPOINTMENT[a.status];
}

export const labOrderStanding = (status: LabOrderStatus): Standing =>
  LAB_ORDER[status];

const statusesIn = <S extends string>(
  table: Record<S, Standing>,
  state: BookingState,
) => (Object.keys(table) as S[]).filter((s) => table[s].state === state);

/** `appointmentStanding` as a database filter. */
export function appointmentFilter(
  state: BookingState,
  onCall: Types.ObjectId[],
): Filter {
  if (state === 'in_progress')
    return {
      status: { $in: AHEAD },
      $or: [{ arrivedAt: { $ne: null } }, { _id: { $in: onCall } }],
    };
  return {
    status: { $in: statusesIn(APPOINTMENT, state) },
    ...(state === 'booked' && { arrivedAt: null, _id: { $nin: onCall } }),
  };
}

/** The same for lab orders; null when none can be in that state. */
export function labOrderFilter(state: BookingState): Filter | null {
  const statuses = statusesIn(LAB_ORDER, state);
  return statuses.length ? { status: { $in: statuses } } : null;
}

/** "Meera Nair" → "Meera N.": enough to recognise a booking by. */
export function shortName(fullName: string | null | undefined): string {
  const [first, ...rest] = (fullName ?? '').trim().split(/\s+/);
  if (!first) return 'Patient';
  const last = rest.at(-1);
  return last ? `${first} ${[...last][0].toUpperCase()}.` : first;
}

export const cursorOf = (row: { bookedAt: string; id: string }) =>
  `${row.bookedAt}_${row.id}`;

/** Everything after a cursor, newest first. */
export function olderThan(cursor: string): Filter {
  const [at, id] = cursor.split('_');
  const createdAt = new Date(at);
  return {
    $or: [
      { createdAt: { $lt: createdAt } },
      { createdAt, _id: { $lt: new Types.ObjectId(id) } },
    ],
  };
}

export const newestFirst = (
  a: { bookedAt: string; id: string },
  b: { bookedAt: string; id: string },
) => b.bookedAt.localeCompare(a.bookedAt) || b.id.localeCompare(a.id);
