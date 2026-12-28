import { Types } from 'mongoose';
import { AppointmentStatus } from '../../core/appointments/schemas/appointment.schema';
import { LabOrderStatus } from '../../partner/lab/schemas/lab-order.schema';
import {
  appointmentFilter,
  appointmentStanding,
  BOOKING_STATES,
  cursorOf,
  labOrderFilter,
  labOrderStanding,
  newestFirst,
  olderThan,
  shortName,
} from './booking-feed';

describe('where a booking stands', () => {
  const arrivedAt = new Date();
  const { CONFIRMED, COMPLETED, REQUESTED } = AppointmentStatus;

  it('follows a visit from the booking to the doctor', () => {
    expect(appointmentStanding({ status: REQUESTED }, false)).toEqual({
      state: 'requested',
      label: 'Waiting for approval',
    });
    expect(appointmentStanding({ status: CONFIRMED }, false).state).toBe(
      'booked',
    );
    expect(
      appointmentStanding({ status: CONFIRMED, arrivedAt }, false).label,
    ).toBe('Checked in');
    expect(
      appointmentStanding({ status: CONFIRMED, arrivedAt }, true).label,
    ).toBe('On a video call');
    // Finished, whatever the call says.
    expect(
      appointmentStanding({ status: COMPLETED, arrivedAt }, true).label,
    ).toBe('Completed');
  });

  it('has words for every status there is', () => {
    for (const s of Object.values(AppointmentStatus))
      expect(BOOKING_STATES).toContain(
        appointmentStanding({ status: s }, false).state,
      );
    for (const s of Object.values(LabOrderStatus))
      expect(BOOKING_STATES).toContain(labOrderStanding(s).state);
  });

  it('puts each status under one filter only', () => {
    const statuses = BOOKING_STATES.filter((s) => s !== 'in_progress').flatMap(
      (s) => (appointmentFilter(s, []).status as { $in: string[] }).$in,
    );
    expect(statuses.sort()).toEqual(Object.values(AppointmentStatus).sort());
  });

  it('keeps people who are here, or on a call, out of "booked"', () => {
    const onCall = [new Types.ObjectId()];
    expect(appointmentFilter('booked', onCall)).toMatchObject({
      arrivedAt: null,
      _id: { $nin: onCall },
    });
    expect(appointmentFilter('in_progress', onCall).$or).toEqual([
      { arrivedAt: { $ne: null } },
      { _id: { $in: onCall } },
    ]);
  });

  it('asks for no lab orders where none can be', () => {
    expect(labOrderFilter('requested')).toBeNull();
    expect(labOrderFilter('no_show')).toBeNull();
    expect(labOrderFilter('done')).toEqual({ status: { $in: ['delivered'] } });
  });
});

describe('the list', () => {
  it('shortens names', () => {
    expect(shortName('Meera Nair')).toBe('Meera N.');
    expect(shortName(' Fatima  Al Mansoori ')).toBe('Fatima M.');
    expect(shortName('Prince')).toBe('Prince');
    expect(shortName('')).toBe('Patient');
    expect(shortName(null)).toBe('Patient');
  });

  it('pages without skipping bookings made in the same moment', () => {
    const at = '2026-12-25T10:00:00.000Z';
    const [low, high] = ['a', 'b'].map((c) => c.repeat(24));
    const rows = [
      { bookedAt: at, id: low },
      { bookedAt: '2026-12-25T11:00:00.000Z', id: low },
      { bookedAt: at, id: high },
    ].sort(newestFirst);
    expect(rows.map((r) => r.id)).toEqual([low, high, low]);
    expect(olderThan(cursorOf(rows[1]))).toEqual({
      $or: [
        { createdAt: { $lt: new Date(at) } },
        { createdAt: new Date(at), _id: { $lt: new Types.ObjectId(high) } },
      ],
    });
  });
});
