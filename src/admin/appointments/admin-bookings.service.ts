import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { regionOf } from '../../common/utils/region';
import {
  Appointment,
  AppointmentDocument,
  AppointmentStatus,
} from '../../core/appointments/schemas/appointment.schema';
import {
  AppointmentSlot,
  AppointmentSlotDocument,
} from '../../core/providers/schemas/appointment-slot.schema';
import {
  Provider,
  ProviderCategory,
  ProviderDocument,
} from '../../core/providers/schemas/provider.schema';
import { User, UserDocument } from '../../core/users/schemas/user.schema';
import { dateStart, dayStart, slotNow } from '../../partner/hospital/clock';
import {
  LabOrderDocument,
  PartnerLabOrder,
} from '../../partner/lab/schemas/lab-order.schema';
import {
  Teleconsult,
  TeleconsultDocument,
  TeleconsultStatus,
} from '../../partner/teleconsult/schemas/teleconsult.schema';
import {
  AHEAD,
  appointmentFilter,
  appointmentStanding,
  cursorOf,
  labOrderFilter,
  labOrderStanding,
  newestFirst,
  olderThan,
  shortName,
  type BookingKind,
  type Standing,
} from './booking-feed';
import type { QueryBookingFeedDto } from './dto/query-booking-feed.dto';

const DAY_MS = 86_400_000;
const PAGE = 40;
/** One day's visits are listed whole, up to this many. */
const DAY_MAX = 500;

/** An order made from an app booking is that same booking. */
const OWN_ORDERS = { source: { $ne: 'appointment' } };

const LAB: string = ProviderCategory.DIAGNOSTIC;

interface Place {
  id: string;
  name: string;
  type: string;
  region: string | null;
}

/**
 * One booking in the feed. What it is for (the reason, the tests) stays with
 * the clinic, and the patient is a first name and an initial.
 */
export interface BookingRow extends Standing {
  id: string;
  kind: BookingKind;
  bookedAt: string;
  source: 'app' | 'desk' | 'walk_in' | 'referral' | null;
  patient: string;
  place: Place | null;
  doctor: string | null;
  department: string | null;
  /** The day and time of the visit, in the clinic's own time. */
  date: string | null;
  time: string | null;
}

type Filter = Record<string, unknown>;

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Every hospital's, clinic's and lab's bookings in one list (Admin → Appointments). */
@Injectable()
export class AdminBookingsService {
  constructor(
    @InjectModel(Appointment.name)
    private readonly appointmentModel: Model<AppointmentDocument>,
    @InjectModel(AppointmentSlot.name)
    private readonly slotModel: Model<AppointmentSlotDocument>,
    @InjectModel(PartnerLabOrder.name)
    private readonly orderModel: Model<LabOrderDocument>,
    @InjectModel(Teleconsult.name)
    private readonly callModel: Model<TeleconsultDocument>,
    @InjectModel(Provider.name)
    private readonly providerModel: Model<ProviderDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
  ) {}

  /** The newest bookings first, or everything on one day by time. */
  async feed(q: QueryBookingFeedDto) {
    const [places, onCall] = await Promise.all([this.places(), this.onCall()]);
    const isLab = (p: Place) => p.type === LAB;
    const search = q.search?.trim().toLowerCase();
    const chosen = [...places.values()].filter(
      (p) =>
        (!q.region || p.region === q.region) &&
        (!search || p.name.toLowerCase().includes(search)) &&
        (q.kind !== 'lab' || isLab(p)) &&
        (q.kind !== 'visit' || !isLab(p)),
    );
    const at =
      chosen.length < places.size
        ? { providerId: { $in: chosen.map((p) => new Types.ObjectId(p.id)) } }
        : {};
    const mode =
      q.kind === 'video'
        ? { consultMode: 'video' }
        : q.kind === 'visit'
          ? { consultMode: { $ne: 'video' } }
          : {};
    const page = q.date
      ? await this.day(q.date)
      : q.before
        ? { visits: olderThan(q.before), orders: olderThan(q.before) }
        : { visits: {}, orders: {} };
    const visits: Filter[] = [
      at,
      mode,
      page.visits,
      q.state ? appointmentFilter(q.state, onCall) : {},
    ];
    const orderState = q.state ? labOrderFilter(q.state) : {};
    const orders: Filter[] | null =
      orderState && (!q.kind || q.kind === 'lab')
        ? [at, OWN_ORDERS, page.orders, orderState]
        : null;

    const max = (q.date ? DAY_MAX : PAGE) + 1;
    const [appointments, labOrders] = await Promise.all([
      this.appointmentModel
        .find({ $and: visits })
        .sort({ createdAt: -1, _id: -1 })
        .limit(max)
        .exec(),
      orders
        ? this.orderModel
            .find({ $and: orders })
            .select(
              'providerId patientName source referringDoctorName sampleCollection status createdAt',
            )
            .sort({ createdAt: -1, _id: -1 })
            .limit(max)
            .exec()
        : [],
    ]);
    const rows = [
      ...(await this.visitRows(appointments, places, onCall)),
      ...labOrders.map((o) => this.orderRow(o, places)),
    ].sort(newestFirst);
    const items = rows.slice(0, max - 1);
    const more = rows.length > items.length;
    if (q.date) items.sort((a, b) => a.time!.localeCompare(b.time!));
    return {
      items,
      more,
      next: more && !q.date ? cursorOf(items.at(-1)!) : null,
    };
  }

  /** The counts over the feed. */
  async now() {
    const at = new Date();
    const since = { createdAt: { $gte: dayStart(at) } };
    const [{ visits: today }, onCall, calls] = await Promise.all([
      this.day(ymd(slotNow(at).date)),
      this.onCall(),
      this.callModel.countDocuments(this.liveCalls()),
    ]);
    const { COMPLETED, NO_SHOW, REQUESTED, PENDING } = AppointmentStatus;
    const count = (filter: Filter) =>
      this.appointmentModel.countDocuments(filter);
    const [booked, ordered, visits, waiting, toApprove] = await Promise.all([
      count(since),
      this.orderModel.countDocuments({ ...OWN_ORDERS, ...since }),
      count({ ...today, status: { $in: [...AHEAD, COMPLETED, NO_SHOW] } }),
      count({
        ...today,
        status: { $in: AHEAD },
        arrivedAt: { $ne: null },
        _id: { $nin: onCall },
      }),
      count({ status: { $in: [REQUESTED, PENDING] } }),
    ]);
    return {
      bookedToday: booked + ordered,
      visitsToday: visits,
      checkedIn: waiting,
      onCall: calls,
      toApprove,
    };
  }

  /** Filters for what happens on one calendar day at the clinics. */
  private async day(date: string) {
    const day = new Date(`${date}T00:00:00.000Z`);
    const slots = await this.slotModel
      .find({ date: { $gte: day, $lt: new Date(day.getTime() + DAY_MS) } })
      .distinct('_id')
      .exec();
    const start = dateStart(date);
    const within = { $gte: start, $lt: new Date(start.getTime() + DAY_MS) };
    return {
      visits: { slotId: { $in: slots } },
      // Home collections on their day, the rest on the day they were ordered.
      orders: {
        $or: [
          { 'sampleCollection.scheduledAt': within },
          { 'sampleCollection.scheduledAt': null, createdAt: within },
        ],
      },
    };
  }

  private liveCalls() {
    return {
      status: TeleconsultStatus.LIVE,
      expiresAt: { $gt: new Date() },
    };
  }

  /** The bookings whose patient is on a video call at this moment. */
  private async onCall(): Promise<Types.ObjectId[]> {
    const ids = await this.callModel
      .find(this.liveCalls())
      .distinct('appointmentId')
      .exec();
    return ids.filter((id): id is Types.ObjectId => !!id);
  }

  private async places(): Promise<Map<string, Place>> {
    const all = await this.providerModel
      .find()
      .select('name type phone locations.address')
      .lean()
      .exec();
    return new Map(
      all.map((p) => [
        p._id.toString(),
        {
          id: p._id.toString(),
          name: p.name,
          type: p.type,
          region: regionOf({
            phone: p.phone,
            address: p.locations?.[0]?.address,
          }),
        },
      ]),
    );
  }

  private async visitRows(
    list: AppointmentDocument[],
    places: Map<string, Place>,
    onCall: Types.ObjectId[],
  ): Promise<BookingRow[]> {
    const [slots, people] = await Promise.all([
      this.slotModel
        .find({ _id: { $in: list.map((a) => a.slotId) } })
        .select('date time')
        .lean()
        .exec(),
      this.userModel
        .find({
          _id: {
            $in: list
              .map((a) => a.patientId)
              .filter((id): id is Types.ObjectId => Boolean(id)),
          },
        })
        .select('fullName')
        .lean()
        .exec(),
    ]);
    const slotById = new Map(slots.map((s) => [s._id.toString(), s]));
    const nameById = new Map(people.map((u) => [u._id.toString(), u.fullName]));
    return list.map((a) => {
      const place = places.get(a.providerId.toString()) ?? null;
      const slot = slotById.get(a.slotId.toString());
      return {
        id: a.id,
        kind:
          place?.type === LAB
            ? 'lab'
            : a.consultMode === 'video'
              ? 'video'
              : 'visit',
        bookedAt: (a.createdAt ?? a._id.getTimestamp()).toISOString(),
        // Older bookings didn't record where they were made; these marks only come from a clinic.
        source: a.walkIn
          ? 'walk_in'
          : (a.source ?? (a.visitType || a.followUpOfId ? 'desk' : null)),
        patient: shortName(
          a.patientId
            ? nameById.get(a.patientId.toString())
            : a.manualPatient?.name,
        ),
        place,
        doctor: a.assignedName ?? null,
        department: a.department ?? null,
        date: slot ? ymd(slot.date) : null,
        time: slot?.time ?? null,
        ...appointmentStanding(
          a,
          onCall.some((id) => id.equals(a._id)),
        ),
      };
    });
  }

  private orderRow(
    o: LabOrderDocument,
    places: Map<string, Place>,
  ): BookingRow {
    const bookedAt = o.createdAt ?? o._id.getTimestamp();
    const { date, time } = slotNow(o.sampleCollection?.scheduledAt ?? bookedAt);
    return {
      id: o.id,
      kind: 'lab',
      bookedAt: bookedAt.toISOString(),
      source: o.source === 'referral' ? 'referral' : 'desk',
      patient: shortName(o.patientName),
      place: places.get(o.providerId.toString()) ?? null,
      doctor: o.referringDoctorName ?? null,
      department: null,
      date: ymd(date),
      time,
      ...labOrderStanding(o.status),
    };
  }
}
