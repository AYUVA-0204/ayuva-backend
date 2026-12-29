import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter, Types } from 'mongoose';
import { AuditLogService } from '../../audit-log/audit-log.service';
import { AuditAction } from '../../audit-log/schemas/audit-log.schema';
import { LiveBus } from '../../common/live/live-bus.service';
import { buildSafeRegex } from '../../common/utils/regex.util';
import { dateStart, dayStart } from '../hospital/clock';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import {
  BLOOD_COMPONENTS,
  BLOOD_GROUPS,
  COMPONENT_LABEL,
  COMPONENT_SUFFIX,
  SHELF_LIFE_DAYS,
  STORED_IN,
  TTI_LABEL,
  TTI_TESTS,
  bagCode,
  bagExpiry,
  defaultExpiry,
  lastUse,
  screeningVerdict,
  type BloodComponent,
  type StorageKind,
  type TempRange,
  type TtiResult,
  type TtiTest,
} from './blood-rules';
import {
  BloodSettingsDto,
  DiscardBagDto,
  DonationsQueryDto,
  MoveBagDto,
  ReceiveBagDto,
  RegisterDonationDto,
  ScreeningResultDto,
  UnitsQueryDto,
} from './dto/blood-bank.dto';
import { isDuplicate, withNextNo } from './numbering';
import {
  BloodBankSettings,
  BloodBankSettingsDocument,
  BloodDonation,
  BloodDonationDocument,
  BloodStorage,
  BloodStorageDocument,
  BloodUnit,
  BloodUnitDocument,
  IN_HOUSE,
  UnitStatus,
} from './schemas/blood-bank.schema';

const DAY = 86_400_000;
const HELD: UnitStatus[] = ['reserved', 'issued'];
/** "Blood Fridge 1, Shelf 2" */
const place = (storage: string, slot?: string) =>
  slot ? `${storage}, ${slot}` : storage;
const PRICE_FIELD = {
  whole_blood: 'wholeBloodPrice',
  prbc: 'prbcPrice',
  platelets: 'plateletsPrice',
  ffp: 'ffpPrice',
} as const satisfies Record<BloodComponent, keyof BloodBankSettings>;

/** Blood bank settings, donations with their infection screening, and the bags in stock. */
@Injectable()
export class BloodStockService {
  constructor(
    @InjectModel(BloodBankSettings.name)
    private readonly settingsModel: Model<BloodBankSettingsDocument>,
    @InjectModel(BloodDonation.name)
    private readonly donationModel: Model<BloodDonationDocument>,
    @InjectModel(BloodUnit.name)
    private readonly unitModel: Model<BloodUnitDocument>,
    @InjectModel(BloodStorage.name)
    private readonly storageModel: Model<BloodStorageDocument>,
    private readonly live: LiveBus,
    private readonly audit: AuditLogService,
  ) {}

  // ── Settings ──────────────────────────────────────────────────────────────

  /** What the blood bank has set, or the national defaults when it hasn't. */
  async settings(
    providerId: Types.ObjectId,
  ): Promise<BloodBankSettingsDocument> {
    return (
      (await this.settingsModel.findOne({ providerId }).exec()) ??
      new this.settingsModel({ providerId })
    );
  }

  async settingsView(actor: PartnerActor) {
    return this.settingsOut(await this.settings(actor.provider._id));
  }

  async saveSettings(actor: PartnerActor, dto: BloodSettingsDto) {
    const s = await this.settings(actor.provider._id);
    const { licenceValidUntil, ...rest } = dto;
    s.set(
      Object.fromEntries(Object.entries(rest).filter(([, v]) => v != null)),
    );
    if (licenceValidUntil !== undefined)
      s.licenceValidUntil = licenceValidUntil
        ? dateStart(licenceValidUntil)
        : undefined;
    if (s.fridgeMinC >= s.fridgeMaxC || s.agitatorMinC >= s.agitatorMaxC)
      throw new BadRequestException(
        'The lowest temperature has to be below the highest one',
      );
    await s.save();
    await this.record(actor, 'BloodBankSettings', s.id, 'Blood bank settings');
    this.live.publish(actor.provider._id, 'blood');
    return this.settingsOut(s);
  }

  /** The price of a bag, in rupees. 0 when nobody has set one. */
  priceOf(s: BloodBankSettings, component: BloodComponent): number {
    return s[PRICE_FIELD[component]];
  }

  rangeOf(s: BloodBankSettings, kind: StorageKind): TempRange {
    if (kind === 'freezer') return { minC: null, maxC: s.freezerMaxC };
    return kind === 'fridge'
      ? { minC: s.fridgeMinC, maxC: s.fridgeMaxC }
      : { minC: s.agitatorMinC, maxC: s.agitatorMaxC };
  }

  // ── Stock ─────────────────────────────────────────────────────────────────

  /** The eight groups by component, with what is expiring, held and in quarantine. */
  async overview(actor: PartnerActor) {
    const now = new Date();
    const [settings, units] = await Promise.all([
      this.settings(actor.provider._id),
      this.unitModel
        .find({
          providerId: actor.provider._id,
          status: { $in: IN_HOUSE },
        })
        .select('group component status expiresAt')
        .lean()
        .exec(),
    ]);
    const cell = () => ({
      available: 0,
      expiring: 0,
      held: 0,
      quarantine: 0,
      nextExpiry: null as string | null,
    });
    const grid = new Map(
      BLOOD_GROUPS.map((g) => [
        g,
        new Map(BLOOD_COMPONENTS.map((c) => [c, cell()])),
      ]),
    );
    const totals = { ...cell(), expired: 0, blocked: 0 };
    for (const u of units) {
      const c = grid.get(u.group)?.get(u.component);
      if (!c) continue;
      const expiry = bagExpiry(u.expiresAt, now, settings.expiryAlertDays);
      if (u.status === 'blocked') totals.blocked += 1;
      else if (expiry === 'expired') totals.expired += 1;
      else if (u.status === 'quarantine') c.quarantine += 1;
      else if (HELD.includes(u.status)) c.held += 1;
      else {
        c.available += 1;
        if (expiry === 'expiring') c.expiring += 1;
        const at = u.expiresAt.toISOString();
        if (!c.nextExpiry || at < c.nextExpiry) c.nextExpiry = at;
      }
    }
    const groups = BLOOD_GROUPS.map((group) => {
      const components = [...grid.get(group)!].map(([component, c]) => ({
        component,
        label: COMPONENT_LABEL[component],
        ...c,
      }));
      return {
        group,
        available: components.reduce((n, c) => n + c.available, 0),
        components,
      };
    });
    for (const g of groups)
      for (const c of g.components) {
        totals.available += c.available;
        totals.expiring += c.expiring;
        totals.held += c.held;
        totals.quarantine += c.quarantine;
      }
    return {
      groups,
      totals: {
        available: totals.available,
        expiring: totals.expiring,
        held: totals.held,
        quarantine: totals.quarantine,
        expired: totals.expired,
        blocked: totals.blocked,
      },
      expiryAlertDays: settings.expiryAlertDays,
      licence: this.licence(settings),
    };
  }

  /** Bags one by one, first expiry first. */
  async units(actor: PartnerActor, q: UnitsQueryDto) {
    const now = new Date();
    const view = q.view ?? 'usable';
    const filter: QueryFilter<BloodUnitDocument> = {
      providerId: actor.provider._id,
      status: {
        $in:
          view === 'usable'
            ? ['available']
            : view === 'held'
              ? HELD
              : view === 'quarantine'
                ? ['quarantine', 'blocked']
                : view === 'used'
                  ? [
                      'transfusing',
                      'transfused',
                      'dispatched',
                      'separated',
                      'discarded',
                    ]
                  : IN_HOUSE,
      },
    };
    if (view === 'usable') filter.expiresAt = { $gt: now };
    if (view === 'expired') filter.expiresAt = { $lte: now };
    if (q.group) filter.group = q.group;
    if (q.component) filter.component = q.component;
    if (q.q?.trim()) {
      const rx = buildSafeRegex(bagCode(q.q));
      filter.$or = [{ bagNo: rx }, { batchNo: rx }];
    }
    const [settings, rows, storages] = await Promise.all([
      this.settings(actor.provider._id),
      this.unitModel
        .find(filter)
        .sort(view === 'used' ? { updatedAt: -1 } : { expiresAt: 1 })
        .limit(500)
        .exec(),
      this.storageModel.find({ providerId: actor.provider._id }).lean().exec(),
    ]);
    const byId = new Map(storages.map((s) => [s._id.toString(), s]));
    // Only bags bought in have a supplier; a donor's own name isn't sent here.
    const boughtIn = await this.donationModel
      .find({
        _id: { $in: rows.map((u) => u.donationId) },
        supplierName: { $type: 'string' },
      })
      .select('supplierName')
      .lean()
      .exec();
    const supplier = new Map(
      boughtIn.map((d) => [d._id.toString(), d.supplierName]),
    );
    return rows.map((u) => {
      const s = u.storageId ? byId.get(u.storageId.toString()) : undefined;
      return {
        ...this.unitOut(u, now, settings.expiryAlertDays),
        storage: s
          ? {
              id: s._id.toString(),
              name: s.name,
              outOfRange: !!s.excursion && !s.excursion.endedAt,
            }
          : null,
        slot: u.slot ?? null,
        supplierName: supplier.get(u.donationId.toString()) ?? null,
      };
    });
  }

  async moveBag(actor: PartnerActor, id: string, dto: MoveBagDto) {
    const u = await this.unit(actor, id);
    const s = await this.storageFor(actor, u.component, dto.storageId);
    if (!IN_HOUSE.includes(u.status))
      throw new BadRequestException(`Bag ${u.bagNo} is no longer in stock`);
    u.storageId = s._id;
    u.slot = dto.slot || undefined;
    this.log(u, `Moved to ${place(s.name, dto.slot)}`, actor);
    await u.save();
    await this.record(actor, 'BloodUnit', u.id, `${u.bagNo}: in ${s.name}`);
    this.live.publish(actor.provider._id, 'blood');
    return { id: u.id };
  }

  async discard(actor: PartnerActor, id: string, dto: DiscardBagDto) {
    const u = await this.unit(actor, id);
    if (HELD.includes(u.status))
      throw new ConflictException(
        `Bag ${u.bagNo} is assigned to a patient — release or return it first`,
      );
    // A reactive donation's bags say so, whatever reason was picked.
    const reason = u.status === 'blocked' ? 'reactive' : dto.reason;
    const what = `Discarded: ${reason.replace('_', ' ')}${dto.note ? ` — ${dto.note}` : ''}`;
    const done = await this.unitModel
      .findOneAndUpdate(
        {
          _id: u._id,
          status: { $in: ['quarantine', 'blocked', 'available'] },
        },
        {
          $set: { status: 'discarded', discardReason: reason },
          $push: { history: this.event(what, actor) },
        },
        { returnDocument: 'after' },
      )
      .exec();
    if (!done)
      throw new ConflictException(`Bag ${u.bagNo} is no longer in stock`);
    await this.record(actor, 'BloodUnit', u.id, `${u.bagNo}: ${what}`);
    this.live.publish(actor.provider._id, 'blood');
    return { id: u.id };
  }

  /**
   * A bag from another blood bank, tested there: usable at once. Who read the
   * supplier's results on the bag is kept; the tests aren't marked as done here.
   */
  async receiveBag(actor: PartnerActor, dto: ReceiveBagDto) {
    const { component, group, supplierName } = dto;
    const bagNo = bagCode(dto.bagNo);
    const today = dayStart(new Date());
    const expiresOn = dateStart(dto.expiryDate);
    if (expiresOn < today)
      throw new BadRequestException(
        'This bag has already expired: it can’t go into stock',
      );
    if (
      expiresOn > new Date(today.getTime() + SHELF_LIFE_DAYS[component] * DAY)
    )
      throw new BadRequestException(
        `The shelf life of ${COMPONENT_LABEL[component]} is at most ${SHELF_LIFE_DAYS[component]} days: check the expiry date`,
      );
    const home = dto.storageId
      ? await this.storageFor(actor, component, dto.storageId)
      : null;
    const storageId =
      home?._id ??
      (await this.onlyStorages(actor.provider._id)).get(STORED_IN[component]);
    if (await this.unitModel.exists({ providerId: actor.provider._id, bagNo }))
      throw this.duplicateBag(bagNo, component);

    let donation: BloodDonationDocument;
    try {
      donation = await withNextNo(
        this.donationModel,
        actor.provider._id,
        'DN',
        (donationNo) =>
          this.donationModel.create({
            providerId: actor.provider._id,
            donationNo,
            bagNo,
            source: 'blood_centre',
            supplierName,
            supplierLicenceNo: dto.supplierLicenceNo || undefined,
            screenedBySupplier: true,
            group,
            status: 'released',
            releasedAt: new Date(),
            releasedByName: actor.member.fullName,
            registeredByName: actor.member.fullName,
          }),
      );
    } catch (err) {
      if (isDuplicate(err, bagNo)) throw this.duplicateBag(bagNo, component);
      throw err;
    }
    try {
      await this.unitModel.create({
        providerId: actor.provider._id,
        donationId: donation._id,
        bagNo,
        component,
        group,
        expiresAt: lastUse(expiresOn, 0),
        storageId,
        slot: dto.slot || undefined,
        status: 'available',
        history: [
          this.event(
            `Received from ${supplierName}, screened there${home ? `; put in ${place(home.name, dto.slot)}` : ''}`,
            actor,
          ),
        ],
      });
    } catch (err) {
      // Someone else took the bag number in between: leave nothing half-saved.
      await this.donationModel.deleteOne({ _id: donation._id }).exec();
      if (isDuplicate(err)) throw this.duplicateBag(bagNo, component);
      throw err;
    }
    await this.record(
      actor,
      'BloodDonation',
      donation.id,
      `${donation.donationNo}: bag ${bagNo} received from ${supplierName}, screened there`,
    );
    this.live.publish(actor.provider._id, 'blood');
    return this.oneDonation(actor, donation._id);
  }

  // ── Donations and the quarantine lock ─────────────────────────────────────

  async donations(actor: PartnerActor, q: DonationsQueryDto) {
    const filter: QueryFilter<BloodDonationDocument> = {
      providerId: actor.provider._id,
    };
    if (q.status && q.status !== 'all') filter.status = q.status;
    if (q.q?.trim()) {
      const rx = buildSafeRegex(q.q.trim());
      filter.$or = [
        { bagNo: buildSafeRegex(bagCode(q.q)) },
        { donationNo: rx },
        { donorName: rx },
        { supplierName: rx },
      ];
    }
    const rows = await this.donationModel
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(300)
      .exec();
    const units = await this.unitModel
      .find({ donationId: { $in: rows.map((d) => d._id) } })
      .select('donationId bagNo component status expiresAt')
      .lean()
      .exec();
    return rows.map((d) =>
      this.donationOut(
        d,
        units.filter((u) => u.donationId.equals(d._id)),
      ),
    );
  }

  /** Logs a donation (or bags received from another centre). Every bag starts in quarantine. */
  async registerDonation(actor: PartnerActor, dto: RegisterDonationDto) {
    const received = dto.source === 'blood_centre';
    if (received ? !dto.supplierName : !dto.donorName)
      throw new BadRequestException(
        received
          ? 'Name the blood centre the bags came from'
          : "Enter the donor's name",
      );
    const parts = dto.bags.map((b) => b.component);
    if (parts.includes('whole_blood') && parts.length > 1)
      throw new BadRequestException(
        "A donation kept as whole blood can't also be split into components",
      );
    const collectedAt = dateStart(dto.collectedOn);
    if (collectedAt > dayStart(new Date()))
      throw new BadRequestException(
        "The collection date can't be in the future",
      );

    const bagNo = bagCode(dto.bagNo);
    const bags = dto.bags.map((b) => {
      const latest = defaultExpiry(b.component, collectedAt);
      const expiresAt = b.expiryDate
        ? lastUse(dateStart(b.expiryDate), 0)
        : latest;
      if (expiresAt > latest || expiresAt <= collectedAt)
        throw new BadRequestException(
          `${COMPONENT_LABEL[b.component]} keeps for at most ${SHELF_LIFE_DAYS[b.component]} days from collection — check the expiry date`,
        );
      return {
        ...b,
        expiresAt,
        bagNo:
          dto.bags.length === 1
            ? bagNo
            : `${bagNo}-${COMPONENT_SUFFIX[b.component]}`,
      };
    });
    const taken = await this.unitModel
      .findOne({
        providerId: actor.provider._id,
        bagNo: { $in: [bagNo, ...bags.map((b) => b.bagNo)] },
      })
      .select('bagNo')
      .lean()
      .exec();
    if (taken) throw this.duplicateBag(taken.bagNo);

    let donation: BloodDonationDocument;
    try {
      donation = await withNextNo(
        this.donationModel,
        actor.provider._id,
        'DN',
        (donationNo) =>
          this.donationModel.create({
            providerId: actor.provider._id,
            donationNo,
            bagNo,
            source: dto.source,
            ...(received
              ? {
                  supplierName: dto.supplierName,
                  supplierLicenceNo: dto.supplierLicenceNo || undefined,
                }
              : {
                  donorName: dto.donorName,
                  donorAge: dto.donorAge,
                  donorGender: dto.donorGender,
                  donorPhone: dto.donorPhone || undefined,
                  replacementFor:
                    dto.source === 'replacement'
                      ? dto.replacementFor || undefined
                      : undefined,
                }),
            group: dto.group,
            collectedAt,
            registeredByName: actor.member.fullName,
          }),
      );
    } catch (err) {
      if (isDuplicate(err, bagNo)) throw this.duplicateBag(bagNo);
      throw err;
    }
    const homes = await this.onlyStorages(actor.provider._id);
    try {
      await this.unitModel.insertMany(
        bags.map((b) => ({
          providerId: actor.provider._id,
          donationId: donation._id,
          bagNo: b.bagNo,
          batchNo: dto.batchNo || undefined,
          component: b.component,
          group: dto.group,
          volumeMl: b.volumeMl,
          collectedAt,
          expiresAt: b.expiresAt,
          storageId: homes.get(STORED_IN[b.component]),
          status: 'quarantine',
          history: [
            this.event(`Registered with ${donation.donationNo}`, actor),
          ],
        })),
      );
    } catch (err) {
      // Someone else took a bag number in between: leave nothing half-saved.
      await this.unitModel.deleteMany({ donationId: donation._id }).exec();
      await this.donationModel.deleteOne({ _id: donation._id }).exec();
      if (isDuplicate(err)) throw this.duplicateBag(bagNo);
      throw err;
    }
    await this.record(
      actor,
      'BloodDonation',
      donation.id,
      `${donation.donationNo}: bag ${bagNo} registered`,
    );
    this.live.publish(actor.provider._id, 'blood');
    return this.oneDonation(actor, donation._id);
  }

  /** One of the five tests. A reactive result locks every bag of the donation for good. */
  async recordTest(actor: PartnerActor, id: string, dto: ScreeningResultDto) {
    const entry =
      dto.result === 'pending'
        ? { $unset: { [`tests.${dto.test}`]: 1 } }
        : {
            $set: {
              [`tests.${dto.test}`]: {
                result: dto.result,
                at: new Date(),
                byName: actor.member.fullName,
              },
              ...(dto.result === 'reactive' && { status: 'reactive' }),
            },
          };
    const d = await this.donationModel
      .findOneAndUpdate(
        {
          _id: this.oid(id),
          providerId: actor.provider._id,
          status: 'quarantine',
        },
        entry,
        { returnDocument: 'after' },
      )
      .exec();
    if (!d) {
      const now = await this.donation(actor, id);
      throw new ConflictException(
        now.status === 'reactive'
          ? `${now.donationNo} has a reactive result: its bags are locked and can only be discarded`
          : `${now.donationNo} was already released — its results can't be changed`,
      );
    }
    if (d.status === 'reactive') await this.lockBags(actor, d);
    await this.record(
      actor,
      'BloodDonation',
      d.id,
      `${d.donationNo}: ${TTI_LABEL[dto.test]} ${dto.result.replace('_', '-')}`,
    );
    this.live.publish(actor.provider._id, 'blood');
    return this.oneDonation(actor, d._id);
  }

  /**
   * Quarantine → usable stock. The five results are part of the update's own
   * condition, so a bag can't get through on a stale screen or a race.
   */
  async release(actor: PartnerActor, id: string) {
    const _id = this.oid(id);
    const allClear = Object.fromEntries(
      TTI_TESTS.map((t) => [`tests.${t}.result`, 'non_reactive']),
    );
    const d = await this.donationModel
      .findOneAndUpdate(
        {
          _id,
          providerId: actor.provider._id,
          status: { $in: ['quarantine', 'released'] },
          ...allClear,
        },
        [
          {
            $set: {
              status: 'released',
              releasedAt: { $ifNull: ['$releasedAt', new Date()] },
              releasedByName: {
                $ifNull: [
                  '$releasedByName',
                  { $literal: actor.member.fullName },
                ],
              },
            },
          },
        ],
        { returnDocument: 'after', updatePipeline: true },
      )
      .exec();
    if (!d) {
      const now = await this.donation(actor, id);
      this.assertCleared(now);
      throw new ConflictException(`${now.donationNo} can't be released`);
    }
    await this.unitModel
      .updateMany(
        { donationId: d._id, status: 'quarantine' },
        {
          $set: { status: 'available' },
          $push: {
            history: this.event('Screening clear, released to stock', actor),
          },
        },
      )
      .exec();
    await this.record(
      actor,
      'BloodDonation',
      d.id,
      `${d.donationNo}: all five tests non-reactive, released to stock`,
    );
    this.live.publish(actor.provider._id, 'blood');
    return this.oneDonation(actor, d._id);
  }

  /**
   * Cleared whole blood made into its components. Each gets its own bag number
   * and the shelf life of its kind, counted from the day the blood was given.
   */
  async split(actor: PartnerActor, id: string, parts: BloodComponent[]) {
    const d = await this.donation(actor, id);
    const whole = await this.unitModel
      .findOne({
        donationId: d._id,
        component: 'whole_blood',
        status: 'quarantine',
      })
      .exec();
    if (!whole || !d.collectedAt)
      throw new ConflictException(
        `Only whole blood waiting in quarantine can be split, and ${d.donationNo} has none`,
      );
    const collectedAt = d.collectedAt;
    const now = new Date();
    const bags = parts.map((component) => ({
      component,
      bagNo: `${d.bagNo}-${COMPONENT_SUFFIX[component]}`,
      expiresAt: defaultExpiry(component, collectedAt),
    }));
    const late = bags.find((b) => b.expiresAt <= now);
    if (late)
      throw new BadRequestException(
        `${COMPONENT_LABEL[late.component]} keeps for ${SHELF_LIFE_DAYS[late.component]} days from collection: too late to make them from this bag`,
      );
    this.assertCleared(d);

    const names = parts.map((c) => COMPONENT_LABEL[c]).join(', ');
    const claimed = await this.unitModel.updateOne(
      { _id: whole._id, status: 'quarantine' },
      {
        $set: { status: 'separated' },
        $push: { history: this.event(`Separated into ${names}`, actor) },
      },
    );
    if (!claimed.modifiedCount)
      throw new ConflictException(
        `${d.donationNo} was released a moment ago: refresh the page`,
      );
    const homes = await this.onlyStorages(actor.provider._id);
    try {
      await this.unitModel.insertMany(
        bags.map((b) => ({
          ...b,
          providerId: actor.provider._id,
          donationId: d._id,
          batchNo: whole.batchNo,
          group: d.group,
          collectedAt,
          storageId: homes.get(STORED_IN[b.component]),
          // Released together with the donation, just below.
          status: 'quarantine',
          history: [this.event(`Made from bag ${whole.bagNo}`, actor)],
        })),
      );
    } catch (err) {
      await this.unitModel
        .deleteMany({ donationId: d._id, _id: { $ne: whole._id } })
        .exec();
      await this.unitModel.updateOne(
        { _id: whole._id },
        { $set: { status: 'quarantine' }, $pop: { history: 1 } },
      );
      if (isDuplicate(err)) throw this.duplicateBag(d.bagNo);
      throw err;
    }
    return this.release(actor, id);
  }

  // ── Shared with requests and transfusions ─────────────────────────────────

  async findBag(
    providerId: Types.ObjectId,
    raw: string,
  ): Promise<BloodUnitDocument | null> {
    return this.unitModel.findOne({ providerId, bagNo: bagCode(raw) }).exec();
  }

  async usableBags(
    providerId: Types.ObjectId,
    component: BloodComponent,
  ): Promise<BloodUnitDocument[]> {
    return this.unitModel
      .find({
        providerId,
        component,
        status: 'available',
        expiresAt: { $gt: new Date() },
      })
      .sort({ expiresAt: 1 })
      .limit(500)
      .exec();
  }

  /**
   * Moves a bag from one status to the next, only if it still is in the
   * expected one. Returns null when someone else was faster.
   */
  async moveStatus(
    unitId: Types.ObjectId,
    from: UnitStatus,
    to: UnitStatus,
    what: string,
    actor: PartnerActor,
    o: { requestId?: Types.ObjectId; discardReason?: string } = {},
  ): Promise<BloodUnitDocument | null> {
    const back = to === 'available' || to === 'discarded';
    return this.unitModel
      .findOneAndUpdate(
        {
          _id: unitId,
          status: from,
          ...(from !== 'available' &&
            o.requestId && { requestId: o.requestId }),
          // Nothing expired leaves the shelf.
          ...(['reserved', 'issued', 'dispatched', 'transfusing'].includes(
            to,
          ) && { expiresAt: { $gt: new Date() } }),
        },
        {
          $set: {
            status: to,
            ...(!back && o.requestId && { requestId: o.requestId }),
            ...(o.discardReason && { discardReason: o.discardReason }),
          },
          ...(back && { $unset: { requestId: 1 } }),
          $push: { history: this.event(what, actor) },
        },
        { returnDocument: 'after' },
      )
      .exec();
  }

  unitOut(u: BloodUnitDocument, now: Date, warnDays: number) {
    return {
      id: u.id,
      bagNo: u.bagNo,
      batchNo: u.batchNo ?? null,
      component: u.component,
      componentLabel: COMPONENT_LABEL[u.component],
      group: u.group,
      volumeMl: u.volumeMl ?? null,
      collectedAt: u.collectedAt?.toISOString() ?? null,
      expiresAt: u.expiresAt.toISOString(),
      expiry: bagExpiry(u.expiresAt, now, warnDays),
      daysLeft: Math.floor((u.expiresAt.getTime() - now.getTime()) / DAY),
      status: u.status,
      discardReason: u.discardReason ?? null,
      history: u.history.map((h) => ({
        at: h.at.toISOString(),
        what: h.what,
        byName: h.byName ?? null,
      })),
    };
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  /** Says which tests are missing, or that one is reactive. */
  private assertCleared(d: BloodDonationDocument) {
    if (d.status === 'reactive')
      throw new ConflictException(
        `${d.donationNo} has a reactive result and can't be released`,
      );
    const left = TTI_TESTS.filter(
      (t) => d.tests?.[t]?.result !== 'non_reactive',
    ).map((t) => TTI_LABEL[t]);
    if (left.length)
      throw new ConflictException(
        `Locked in quarantine: ${left.join(', ')} not marked non-reactive yet`,
      );
  }

  /** A fridge, freezer or agitator of this blood bank that can hold the component. */
  private async storageFor(
    actor: PartnerActor,
    component: BloodComponent,
    storageId: string,
  ) {
    const s = await this.storageModel
      .findOne({
        _id: storageId,
        providerId: actor.provider._id,
        active: true,
      })
      .exec();
    if (!s) throw new NotFoundException('That fridge or freezer is gone');
    if (STORED_IN[component] !== s.kind)
      throw new BadRequestException(
        `${COMPONENT_LABEL[component]} isn't kept in ${s.kind === 'agitator' ? 'an' : 'a'} ${s.kind}`,
      );
    return s;
  }

  private async lockBags(actor: PartnerActor, d: BloodDonationDocument) {
    await this.unitModel
      .updateMany(
        { donationId: d._id, status: 'quarantine' },
        {
          $set: { status: 'blocked' },
          $push: {
            history: this.event('Reactive screening result: locked', actor),
          },
        },
      )
      .exec();
  }

  /** Where a new bag goes when there is only one fridge / freezer / agitator of its kind. */
  private async onlyStorages(providerId: Types.ObjectId) {
    const rows = await this.storageModel
      .find({ providerId, active: true })
      .select('kind')
      .lean()
      .exec();
    const out = new Map<StorageKind, Types.ObjectId>();
    for (const kind of new Set(rows.map((r) => r.kind))) {
      const same = rows.filter((r) => r.kind === kind);
      if (same.length === 1) out.set(kind, same[0]._id);
    }
    return out;
  }

  private licence(s: BloodBankSettings) {
    const until = s.licenceValidUntil;
    const days = until
      ? Math.floor((until.getTime() + DAY - Date.now()) / DAY)
      : null;
    return {
      no: s.licenceNo || null,
      validUntil: until?.toISOString() ?? null,
      expired: days !== null && days < 0,
      daysLeft: days,
    };
  }

  private settingsOut(s: BloodBankSettings) {
    return {
      licence: this.licence(s),
      crossMatchFee: s.crossMatchFee,
      wholeBloodPrice: s.wholeBloodPrice,
      prbcPrice: s.prbcPrice,
      plateletsPrice: s.plateletsPrice,
      ffpPrice: s.ffpPrice,
      fridgeMinC: s.fridgeMinC,
      fridgeMaxC: s.fridgeMaxC,
      freezerMaxC: s.freezerMaxC,
      agitatorMinC: s.agitatorMinC,
      agitatorMaxC: s.agitatorMaxC,
      alertDelayMinutes: s.alertDelayMinutes,
      expiryAlertDays: s.expiryAlertDays,
    };
  }

  private async oneDonation(actor: PartnerActor, _id: Types.ObjectId) {
    const [d, units] = await Promise.all([
      this.donation(actor, _id.toString()),
      this.unitModel
        .find({ donationId: _id })
        .select('donationId bagNo component status expiresAt')
        .lean()
        .exec(),
    ]);
    return this.donationOut(d, units);
  }

  private donationOut(
    d: BloodDonationDocument,
    units: Pick<
      BloodUnit & { _id: Types.ObjectId },
      '_id' | 'bagNo' | 'component' | 'status' | 'expiresAt'
    >[],
  ) {
    const results = Object.fromEntries(
      TTI_TESTS.map((t) => [t, d.tests?.[t]?.result ?? 'pending']),
    ) as Record<TtiTest, TtiResult>;
    return {
      id: d.id,
      donationNo: d.donationNo,
      bagNo: d.bagNo,
      source: d.source,
      donorName: d.donorName ?? null,
      donorAge: d.donorAge ?? null,
      donorGender: d.donorGender ?? null,
      donorPhone: d.donorPhone ?? null,
      replacementFor: d.replacementFor ?? null,
      supplierName: d.supplierName ?? null,
      supplierLicenceNo: d.supplierLicenceNo ?? null,
      screenedBySupplier: !!d.screenedBySupplier,
      group: d.group,
      collectedAt: d.collectedAt?.toISOString() ?? null,
      status: d.status,
      verdict: screeningVerdict(results),
      tests: TTI_TESTS.map((t) => ({
        test: t,
        label: TTI_LABEL[t],
        result: results[t],
        at: d.tests?.[t]?.at?.toISOString() ?? null,
        byName: d.tests?.[t]?.byName ?? null,
      })),
      bags: units.map((u) => ({
        id: u._id.toString(),
        bagNo: u.bagNo,
        component: u.component,
        componentLabel: COMPONENT_LABEL[u.component],
        status: u.status,
        expiresAt: u.expiresAt.toISOString(),
      })),
      releasedAt: d.releasedAt?.toISOString() ?? null,
      releasedByName: d.releasedByName ?? null,
      registeredByName: d.registeredByName ?? null,
    };
  }

  private async donation(actor: PartnerActor, id: string) {
    const d = await this.donationModel
      .findOne({ _id: this.oid(id), providerId: actor.provider._id })
      .exec();
    if (!d) throw new NotFoundException('Donation not found');
    return d;
  }

  private async unit(actor: PartnerActor, id: string) {
    const u = await this.unitModel
      .findOne({ _id: this.oid(id), providerId: actor.provider._id })
      .exec();
    if (!u) throw new NotFoundException('Bag not found');
    return u;
  }

  private oid(id: string) {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Not found');
    return new Types.ObjectId(id);
  }

  private duplicateBag(bagNo: string, received?: BloodComponent) {
    // Suppliers print one donation number on all of its component bags.
    const other = received
      ? `. For another component of the same donation, add its type: ${bagNo}-${COMPONENT_SUFFIX[received]}`
      : '';
    return new ConflictException(`Bag ${bagNo} is already registered${other}`);
  }

  private event(what: string, actor: PartnerActor) {
    return { at: new Date(), what, byName: actor.member.fullName };
  }

  private log(u: BloodUnitDocument, what: string, actor: PartnerActor) {
    u.history.push(this.event(what, actor));
  }

  private record(
    actor: PartnerActor,
    targetType: string,
    targetId: string,
    label: string,
  ) {
    return this.audit.record({
      actorId: actor.userId,
      action: AuditAction.PARTNER_BLOOD_BANK,
      targetType,
      targetId,
      metadata: { providerId: actor.provider.id, label },
      ipAddress: actor.ip,
    });
  }
}
