import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes } from 'node:crypto';
import { Model, Types } from 'mongoose';
import { AuditLogService } from '../../audit-log/audit-log.service';
import { AuditAction } from '../../audit-log/schemas/audit-log.schema';
import { LiveBus } from '../../common/live/live-bus.service';
import { PartnerNotifierService } from '../notify/partner-notifier.service';
import { PartnerTrigger } from '../notify/partner-triggers';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import {
  degreesOut,
  rangeText,
  trackExcursion,
  type Excursion,
} from './blood-rules';
import { BloodStockService } from './blood-stock.service';
import {
  CreateStorageDto,
  TemperatureDto,
  UpdateStorageDto,
} from './dto/blood-bank.dto';
import { isDuplicate } from './numbering';
import {
  BloodBankSettings,
  BloodReading,
  BloodReadingDocument,
  BloodStorage,
  BloodStorageDocument,
  BloodUnit,
  BloodUnitDocument,
  IN_HOUSE,
} from './schemas/blood-bank.schema';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Without a sensor the temperature is written down every four hours. */
const MANUAL_STALE = 4 * HOUR;
const SENSOR_STALE = HOUR;
/** Points drawn on a fridge's chart. */
const CHART_POINTS = 240;

const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');
const newKey = () => `abb_${randomBytes(24).toString('base64url')}`;

/** Blood fridges, freezers and platelet agitators: their readings and alarms. */
@Injectable()
export class BloodStorageService {
  constructor(
    @InjectModel(BloodStorage.name)
    private readonly storageModel: Model<BloodStorageDocument>,
    @InjectModel(BloodReading.name)
    private readonly readingModel: Model<BloodReadingDocument>,
    @InjectModel(BloodUnit.name)
    private readonly unitModel: Model<BloodUnitDocument>,
    private readonly stock: BloodStockService,
    private readonly notifier: PartnerNotifierService,
    private readonly live: LiveBus,
    private readonly audit: AuditLogService,
  ) {}

  async list(actor: PartnerActor) {
    const [settings, rows, bags] = await Promise.all([
      this.stock.settings(actor.provider._id),
      this.storageModel
        .find({ providerId: actor.provider._id })
        .sort({ active: -1, kind: -1, name: 1 })
        .exec(),
      this.unitModel.aggregate<{ _id: Types.ObjectId; n: number }>([
        {
          $match: {
            providerId: actor.provider._id,
            status: { $in: IN_HOUSE.filter((s) => s !== 'issued') },
            storageId: { $exists: true },
          },
        },
        { $group: { _id: '$storageId', n: { $sum: 1 } } },
      ]),
    ]);
    const count = new Map(bags.map((b) => [b._id.toString(), b.n]));
    return rows.map((s) => this.view(s, settings, count.get(s.id) ?? 0));
  }

  /** The readings behind a fridge's chart, thinned out but keeping every one out of range. */
  async readings(actor: PartnerActor, id: string, hours: number) {
    const s = await this.load(actor, id);
    const range = this.stock.rangeOf(
      await this.stock.settings(actor.provider._id),
      s.kind,
    );
    const rows = await this.readingModel
      .find({
        storageId: s._id,
        at: { $gte: new Date(Date.now() - hours * HOUR) },
      })
      .sort({ at: 1 })
      .select('at tempC source byName')
      .lean()
      .exec();
    const step = Math.max(1, Math.ceil(rows.length / CHART_POINTS));
    return {
      minC: range.minC,
      maxC: range.maxC,
      readings: rows
        .filter(
          (r, i) =>
            i % step === 0 ||
            i === rows.length - 1 ||
            degreesOut(r.tempC, range) > 0,
        )
        .map((r) => ({
          at: r.at.toISOString(),
          tempC: r.tempC,
          source: r.source,
          byName: r.byName ?? null,
        })),
    };
  }

  async create(actor: PartnerActor, dto: CreateStorageDto) {
    try {
      const s = await this.storageModel.create({
        providerId: actor.provider._id,
        name: dto.name,
        kind: dto.kind,
      });
      return await this.saved(actor, s, `${s.name} added`);
    } catch (err) {
      if (isDuplicate(err))
        throw new ConflictException(`There is already a ${dto.name}`);
      throw err;
    }
  }

  async update(actor: PartnerActor, id: string, dto: UpdateStorageDto) {
    const s = await this.load(actor, id);
    if (dto.name) s.name = dto.name;
    if (dto.active === false && s.active) {
      const bags = await this.bagsIn(s._id);
      if (bags)
        throw new ConflictException(
          `${s.name} still holds ${bags} bag${bags === 1 ? '' : 's'} — move them first`,
        );
      // A retired fridge has nothing left to alarm about.
      s.excursion = undefined;
    }
    if (dto.active !== undefined) s.active = dto.active;
    try {
      await s.save();
    } catch (err) {
      if (isDuplicate(err))
        throw new ConflictException(`There is already a ${dto.name}`);
      throw err;
    }
    return this.saved(
      actor,
      s,
      `${s.name} ${dto.active === false ? 'retired' : 'updated'}`,
    );
  }

  /** A new key for the sensor. Shown this once; the old one stops working. */
  async sensorKey(actor: PartnerActor, id: string) {
    const s = await this.load(actor, id);
    const key = newKey();
    s.keyHash = hashKey(key);
    s.keyHint = key.slice(-4);
    await s.save();
    await this.saved(actor, s, `${s.name}: sensor key issued`);
    return { key };
  }

  async logReading(actor: PartnerActor, id: string, dto: TemperatureDto) {
    const s = await this.load(actor, id);
    if (!s.active) throw new BadRequestException(`${s.name} is out of use`);
    await this.apply(s, [this.clean(dto)], 'manual', actor.member.fullName);
    await this.record(actor, s, `${s.name}: ${dto.tempC} °C logged`);
    return this.one(actor, s._id);
  }

  /** Readings a fridge's own sensor posts, by its key. */
  async ingest(key: string | undefined, readings: TemperatureDto[]) {
    if (!key) throw new UnauthorizedException('Missing x-sensor-key header');
    const s = await this.storageModel
      .findOne({ keyHash: hashKey(key), active: true })
      .exec();
    if (!s) throw new UnauthorizedException('Unknown sensor key');
    const stored = await this.apply(
      s,
      readings.map((r) => this.clean(r)),
      'sensor',
    );
    return { stored };
  }

  async acknowledge(actor: PartnerActor, id: string, note?: string) {
    const s = await this.load(actor, id);
    const e = s.excursion;
    if (!e?.alertedAt)
      throw new BadRequestException(`${s.name} has no alarm to acknowledge`);
    // Back in range: seen and done. Still out: it stays on screen until it recovers.
    s.excursion = e.endedAt
      ? undefined
      : Object.assign(e, {
          ackAt: new Date(),
          ackByName: actor.member.fullName,
          ackNote: note || undefined,
        });
    s.markModified('excursion');
    await s.save();
    await this.record(
      actor,
      s,
      `${s.name}: alarm acknowledged (worst ${e.worstC} °C since ${e.startedAt.toISOString()})${note ? ` — ${note}` : ''}`,
    );
    this.live.publish(actor.provider._id, 'blood');
    return this.one(actor, s._id);
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private clean(r: TemperatureDto) {
    const now = Date.now();
    const at = r.at ? new Date(r.at) : new Date(now);
    if (at.getTime() < now - 7 * 24 * HOUR)
      throw new BadRequestException('Readings can be at most a week old');
    // A sensor clock running ahead must not hide the readings that follow.
    return {
      at: at.getTime() > now + MINUTE ? new Date(now) : at,
      tempC: Math.round(r.tempC * 10) / 10,
    };
  }

  /** Stores the readings and works out the alarm from the ones newer than the last. */
  private async apply(
    s: BloodStorageDocument,
    raw: { at: Date; tempC: number }[],
    source: 'sensor' | 'manual',
    byName?: string,
  ): Promise<number> {
    const readings = [...raw].sort((a, b) => a.at.getTime() - b.at.getTime());
    const result = await this.readingModel.bulkWrite(
      readings.map((r) => ({
        // Sent twice after a dropped connection: stored once.
        updateOne: {
          filter: { storageId: s._id, at: r.at },
          update: {
            $setOnInsert: {
              providerId: s.providerId,
              storageId: s._id,
              ...r,
              source,
              ...(byName && { byName }),
            },
          },
          upsert: true,
        },
      })),
      { ordered: false },
    );
    const fresh = readings.filter((r) => !s.lastAt || r.at > s.lastAt);
    if (fresh.length) {
      const settings = await this.stock.settings(s.providerId);
      const range = this.stock.rangeOf(settings, s.kind);
      let e: Excursion | null = s.excursion
        ? (s.toObject().excursion as Excursion)
        : null;
      let alert = false;
      const wait = source === 'manual' ? 0 : settings.alertDelayMinutes;
      for (const r of fresh) {
        e = trackExcursion(e, r, range);
        if (
          e &&
          !e.alertedAt &&
          r.at.getTime() - e.startedAt.getTime() >= wait * MINUTE
        ) {
          e.alertedAt = new Date();
          alert = true;
        }
      }
      const last = fresh[fresh.length - 1];
      // Only if no newer batch got in first, so one excursion alerts once.
      const won = await this.storageModel
        .updateOne(
          {
            _id: s._id,
            $or: [{ lastAt: { $exists: false } }, { lastAt: { $lt: last.at } }],
          },
          {
            $set: {
              lastAt: last.at,
              lastTempC: last.tempC,
              lastSource: source,
              ...(e && { excursion: e }),
            },
            ...(!e && { $unset: { excursion: 1 } }),
          },
        )
        .exec();
      if (won.modifiedCount && alert && e) await this.alarm(s, e, range);
    }
    this.live.publish(s.providerId, 'blood');
    return result.upsertedCount;
  }

  private async alarm(
    s: BloodStorageDocument,
    e: Excursion,
    range: { minC: number | null; maxC: number | null },
  ) {
    const bags = await this.bagsIn(s._id);
    await this.notifier.emit(s.providerId, {
      trigger: PartnerTrigger.COLD_CHAIN_EXCURSION,
      title: `${s.name} is out of range`,
      message: `${s.name} reached ${e.worstC} °C (should be ${rangeText(range)}). It holds ${bags} bag${bags === 1 ? '' : 's'}: check the unit and move them if it doesn't recover.`,
      route: '/partner/blood-bank',
      params: { tab: 'stock' },
      data: { storageId: s.id },
    });
  }

  private view(s: BloodStorageDocument, set: BloodBankSettings, bags: number) {
    const range = this.stock.rangeOf(set, s.kind);
    const e = s.excursion;
    const age = s.lastAt ? Date.now() - s.lastAt.getTime() : null;
    const stale =
      age !== null &&
      age > (s.lastSource === 'sensor' ? SENSOR_STALE : MANUAL_STALE);
    return {
      id: s.id,
      name: s.name,
      kind: s.kind,
      active: s.active,
      minC: range.minC,
      maxC: range.maxC,
      range: rangeText(range),
      lastTempC: s.lastTempC ?? null,
      lastAt: s.lastAt?.toISOString() ?? null,
      lastSource: s.lastSource ?? null,
      // An old reading says nothing about the temperature now.
      state:
        s.lastTempC === undefined
          ? ('none' as const)
          : stale
            ? ('stale' as const)
            : degreesOut(s.lastTempC, range)
              ? ('out' as const)
              : ('ok' as const),
      excursion: e
        ? {
            startedAt: e.startedAt.toISOString(),
            worstC: e.worstC,
            alerted: !!e.alertedAt,
            endedAt: e.endedAt?.toISOString() ?? null,
            ackAt: e.ackAt?.toISOString() ?? null,
            ackByName: e.ackByName ?? null,
            ackNote: e.ackNote ?? null,
          }
        : null,
      sensorKeyHint: s.keyHint ?? null,
      bags,
    };
  }

  private async one(actor: PartnerActor, _id: Types.ObjectId) {
    const [settings, s, bags] = await Promise.all([
      this.stock.settings(actor.provider._id),
      this.load(actor, _id.toString()),
      this.bagsIn(_id),
    ]);
    return this.view(s, settings, bags);
  }

  private bagsIn(storageId: Types.ObjectId) {
    return this.unitModel
      .countDocuments({
        storageId,
        status: { $in: IN_HOUSE.filter((x) => x !== 'issued') },
      })
      .exec();
  }

  private async load(actor: PartnerActor, id: string) {
    const s = Types.ObjectId.isValid(id)
      ? await this.storageModel
          .findOne({ _id: id, providerId: actor.provider._id })
          .exec()
      : null;
    if (!s) throw new NotFoundException('Fridge or freezer not found');
    return s;
  }

  private async saved(
    actor: PartnerActor,
    s: BloodStorageDocument,
    label: string,
  ) {
    await this.record(actor, s, label);
    this.live.publish(actor.provider._id, 'blood');
    return this.one(actor, s._id);
  }

  private record(actor: PartnerActor, s: BloodStorageDocument, label: string) {
    return this.audit.record({
      actorId: actor.userId,
      action: AuditAction.PARTNER_BLOOD_BANK,
      targetType: 'BloodStorage',
      targetId: s.id,
      metadata: { providerId: actor.provider.id, label },
      ipAddress: actor.ip,
    });
  }
}
