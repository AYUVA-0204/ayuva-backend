import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditAction } from '../audit-log/schemas/audit-log.schema';
import type { AdminActor } from '../common/admin-actor';
import { hasAdminPermission } from '../common/admin-modules';
import {
  istDateKey,
  istPeriodStarts,
  istStartOfDay,
} from '../common/utils/ist-calendar';
import {
  Appointment,
  AppointmentDocument,
} from '../core/appointments/schemas/appointment.schema';
import {
  LabOrderStatus,
  PartnerLabOrder,
  LabOrderDocument,
} from '../partner/lab/schemas/lab-order.schema';
import { sniffMime } from '../partner/vault/partner-vault.service';
import { adReport } from './ad-report';
import { AdTargetsService, type AdDestination } from './ad-targets.service';
import {
  addStats,
  adStatus,
  bookingStats,
  missingFromAd,
  noStats,
  PLACEMENT_NAME,
  type AdState,
  type AdStats,
} from './ads-rules';
import { AdsService, imagePath } from './ads.service';
import type { CreateAdDto, SaveAdDto } from './dto/ads.dto';
import { AdCampaign, AdCampaignDocument } from './schemas/ad-campaign.schema';
import { AdDay, AdDayDocument } from './schemas/ad-day.schema';
import { AdImage, AdImageDocument } from './schemas/ad-image.schema';

const DAY_MS = 24 * 60 * 60_000;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** Growth Studio Ads: the banners, and what they brought in. */
@Injectable()
export class AdminAdsService {
  constructor(
    @InjectModel(AdCampaign.name)
    private readonly campaigns: Model<AdCampaignDocument>,
    @InjectModel(AdImage.name) private readonly images: Model<AdImageDocument>,
    @InjectModel(AdDay.name) private readonly days: Model<AdDayDocument>,
    @InjectModel(Appointment.name)
    private readonly appointments: Model<AppointmentDocument>,
    @InjectModel(PartnerLabOrder.name)
    private readonly labOrders: Model<LabOrderDocument>,
    private readonly targets: AdTargetsService,
    private readonly app: AdsService,
    private readonly audit: AuditLogService,
  ) {}

  /** Every banner with its numbers for the last so many days. */
  async list(admin: AdminActor, days?: number) {
    const ads = await this.campaigns.find().sort({ createdAt: -1 }).exec();
    const [open, results] = await Promise.all([
      this.targets.describe(ads.flatMap((ad) => ad.target ?? [])),
      this.results(
        ads.map((ad) => ad._id),
        days,
      ),
    ]);
    const items = ads.map((ad) => ({
      ...this.view(ad, open),
      stats: addStats([...(results.get(ad.id)?.values() ?? [])]),
    }));
    return {
      items,
      totals: addStats(items.map((ad) => ad.stats)),
      canLaunch: this.may(admin, 'approve'),
    };
  }

  /** One row a day, quiet days included. */
  async byDay(id: string, days?: number) {
    const ad = await this.get(id);
    const results = (await this.results([ad._id], days)).get(id);
    const today = istStartOfDay(new Date());
    const began = istStartOfDay(ad.launchedAt ?? today);
    const count = days ?? (today.getTime() - began.getTime()) / DAY_MS + 1;
    return istPeriodStarts(today, 'daily', count).map(({ key }) => ({
      day: key,
      ...(results?.get(key) ?? noStats()),
    }));
  }

  /** For the hospital or lab that paid for it. */
  async report(id: string, days?: number) {
    const ad = await this.get(id);
    const open = await this.targets.describe(ad.target ? [ad.target] : []);
    return adReport(this.view(ad, open), await this.byDay(id, days));
  }

  async addImage(file?: Express.Multer.File) {
    const mime = file && sniffMime(file.buffer, '');
    if (!file || !mime || !IMAGE_TYPES.includes(mime))
      throw new BadRequestException('Choose a JPG, PNG or WebP image');
    const image = await this.images.create({
      mime,
      data: file.buffer,
      expiresAt: new Date(Date.now() + DAY_MS),
    });
    return { id: image.id };
  }

  async create(admin: AdminActor, dto: CreateAdDto) {
    this.assertMay(admin, 'create');
    const fields = await this.fields(dto);
    const ad = await this.campaigns.create(fields);
    await this.keepImage(ad.imageId);
    return this.done(admin, AuditAction.ADMIN_CONTENT_CREATE, ad, 'added');
  }

  /** On a running banner, phones have the change the next time they ask. */
  async save(admin: AdminActor, id: string, { rev, ...dto }: SaveAdDto) {
    const ad = await this.get(id);
    this.assertMay(admin, ad.state === 'on' ? 'approve' : 'edit');
    const fields = await this.fields(dto);
    if (ad.state !== 'draft') this.assertReady({ ...dto, ...fields });
    const saved = await this.change(ad, rev, {
      $set: fields,
      $unset: Object.fromEntries(
        (['imageId', 'target', 'startsAt', 'endsAt'] as const)
          .filter((k) => fields[k] === undefined)
          .map((k) => [k, 1 as const]),
      ),
    });
    await this.keepImage(saved.imageId, ad.imageId);
    return this.done(admin, AuditAction.ADMIN_CONTENT_UPDATE, saved, 'edited');
  }

  /** Starts it, or starts it again after a pause. */
  async launch(admin: AdminActor, id: string, rev: number) {
    this.assertMay(admin, 'approve');
    const ad = await this.get(id);
    this.assertReady(ad);
    // Checked again: the doctor may have left since the draft was written.
    await this.targets.parse({
      kind: ad.target!.kind,
      refId: ad.target!.refId?.toString(),
      labId: ad.target!.labId?.toString(),
      url: ad.target!.url,
    });
    const now = new Date();
    const saved = await this.change(ad, rev, {
      $set: {
        state: 'on',
        startsAt: ad.startsAt ?? now,
        launchedAt: ad.launchedAt ?? now,
      },
    });
    return this.done(
      admin,
      AuditAction.ADMIN_CONTENT_PUBLISH,
      saved,
      adStatus(saved) === 'scheduled'
        ? `scheduled for ${istDateKey(saved.startsAt!)}`
        : 'launched in the app',
    );
  }

  async pause(admin: AdminActor, id: string, rev: number) {
    this.assertMay(admin, 'edit');
    const ad = await this.get(id);
    if (ad.state !== 'on') throw new ConflictException('It isn’t running');
    const saved = await this.change(ad, rev, { $set: { state: 'paused' } });
    return this.done(admin, AuditAction.ADMIN_CONTENT_UPDATE, saved, 'paused');
  }

  /** Drafts only: once patients have seen a banner, its numbers stay. */
  async remove(admin: AdminActor, id: string, rev: number) {
    this.assertMay(admin, 'edit');
    const ad = await this.get(id);
    if (ad.state !== 'draft')
      throw new ConflictException('It has been in the app. Pause it instead');
    const gone = await this.campaigns.findOneAndDelete({ _id: ad._id, rev });
    if (!gone) throw this.changed();
    await this.keepImage(undefined, ad.imageId);
    await this.record(
      admin,
      AuditAction.ADMIN_CONTENT_UPDATE,
      ad,
      'draft deleted',
    );
    return { deleted: true };
  }

  // ----------------------------------------------------------------- helpers

  /** What each banner brought in, by day in India. Bookings are on the day they were made. */
  private async results(ids: Types.ObjectId[], days?: number) {
    const since = days && istPeriodStarts(new Date(), 'daily', days)[0].start;
    const [counted, booked] = await Promise.all([
      this.days
        .find({
          campaignId: { $in: ids },
          ...(since && { day: { $gte: istDateKey(since) } }),
        })
        .lean()
        .exec(),
      this.appointments
        .find({
          adCampaignId: { $in: ids },
          ...(since && { createdAt: { $gte: since } }),
        })
        .select('adCampaignId status fee createdAt')
        .lean()
        .exec(),
    ]);
    const orders = booked.length
      ? await this.labOrders
          .find({
            appointmentId: { $in: booked.map((b) => b._id) },
            status: { $ne: LabOrderStatus.CANCELLED },
          })
          .select('appointmentId status total')
          .lean()
          .exec()
      : [];
    const orderOf = new Map(orders.map((o) => [String(o.appointmentId), o]));

    const all = new Map<string, Map<string, AdStats>>();
    const add = (id: Types.ObjectId, day: string, more: AdStats) => {
      const key = id.toString();
      const own = all.get(key) ?? new Map<string, AdStats>();
      own.set(day, addStats([own.get(day) ?? noStats(), more]));
      all.set(key, own);
    };
    for (const { campaignId, day, impressions, clicks } of counted)
      add(campaignId, day, { ...noStats(), impressions, clicks });
    for (const b of booked)
      add(
        b.adCampaignId!,
        istDateKey(b.createdAt!),
        bookingStats(b, orderOf.get(b._id.toString())),
      );
    return all;
  }

  private async fields(dto: CreateAdDto) {
    if (dto.endsAt && dto.endsAt <= (dto.startsAt ?? new Date(0)))
      throw new BadRequestException('It has to end after it starts');
    if (dto.imageId && !(await this.images.exists({ _id: dto.imageId })))
      throw new BadRequestException('Upload the image again');
    return {
      title: dto.title,
      subtitle: dto.subtitle,
      cta: dto.cta,
      sponsor: dto.sponsor,
      placement: dto.placement,
      regions: dto.regions,
      imageId: dto.imageId ? new Types.ObjectId(dto.imageId) : undefined,
      target: dto.target && (await this.targets.parse(dto.target)),
      startsAt: dto.startsAt,
      endsAt: dto.endsAt,
    };
  }

  private assertReady(
    ad: Parameters<typeof missingFromAd>[0] & { endsAt?: Date },
  ) {
    const gaps = missingFromAd(ad);
    if (gaps.length)
      throw new BadRequestException(
        `Before it can run, add ${new Intl.ListFormat('en-GB').format(gaps)}.`,
      );
    if (ad.endsAt && ad.endsAt <= new Date())
      throw new BadRequestException(
        'Its end date has passed. Choose a later one',
      );
  }

  /** The picture in use stays; the one it replaced goes tomorrow, when no phone shows it any more. */
  private async keepImage(now?: Types.ObjectId, before?: Types.ObjectId) {
    if (now)
      await this.images.updateOne({ _id: now }, { $unset: { expiresAt: 1 } });
    if (before && !before.equals(now ?? null))
      await this.images.updateOne(
        { _id: before },
        { $set: { expiresAt: new Date(Date.now() + DAY_MS) } },
      );
  }

  private async get(id: string): Promise<AdCampaignDocument> {
    const ad = isValidObjectId(id) && (await this.campaigns.findById(id));
    if (!ad) throw new NotFoundException('This banner no longer exists');
    return ad;
  }

  /** Only if it is still the version they had on screen. */
  private async change(
    ad: AdCampaignDocument,
    rev: number,
    update: {
      $set: Partial<AdCampaign> & { state?: AdState };
      $unset?: Record<string, 1>;
    },
  ): Promise<AdCampaignDocument> {
    const saved = await this.campaigns.findOneAndUpdate(
      { _id: ad._id, rev, state: ad.state },
      { ...update, $inc: { rev: 1 } },
      { new: true },
    );
    if (!saved) throw this.changed();
    return saved;
  }

  private changed() {
    return new ConflictException(
      'Someone else changed this banner. Open it again to see their version.',
    );
  }

  private may(admin: AdminActor, what: 'create' | 'edit' | 'approve') {
    return hasAdminPermission(admin.perms, `growth:${what}`);
  }

  private assertMay(admin: AdminActor, what: 'create' | 'edit' | 'approve') {
    if (this.may(admin, what)) return;
    throw new ForbiddenException(
      what === 'approve'
        ? 'Your role can write banners but not change what runs in the app'
        : 'Your role can see banners but not change them',
    );
  }

  private view(
    ad: AdCampaignDocument,
    open: (target: NonNullable<AdCampaign['target']>) => AdDestination,
  ) {
    const { target } = ad;
    return {
      id: ad.id,
      rev: ad.rev,
      status: adStatus(ad),
      title: ad.title,
      subtitle: ad.subtitle,
      cta: ad.cta,
      sponsor: ad.sponsor,
      placement: ad.placement,
      regions: ad.regions,
      imageId: ad.imageId?.toString() ?? null,
      image: imagePath(ad.imageId),
      target: target
        ? {
            kind: target.kind,
            refId: target.refId?.toString() ?? null,
            labId: target.labId?.toString() ?? null,
            url: target.url ?? null,
            ...open(target),
          }
        : null,
      startsAt: ad.startsAt ?? null,
      endsAt: ad.endsAt ?? null,
      launchedAt: ad.launchedAt ?? null,
      updatedAt: ad.updatedAt,
    };
  }

  private async done(
    admin: AdminActor,
    action: AuditAction,
    ad: AdCampaignDocument,
    what: string,
  ) {
    this.app.refresh();
    await this.record(admin, action, ad, what);
    return this.view(
      ad,
      await this.targets.describe(ad.target ? [ad.target] : []),
    );
  }

  private record(
    admin: AdminActor,
    action: AuditAction,
    ad: AdCampaignDocument,
    what: string,
  ) {
    return this.audit.record({
      actorId: admin.id,
      action,
      targetType: 'AdCampaign',
      targetId: ad.id,
      ipAddress: admin.ip,
      metadata: {
        reason: `“${ad.title}” banner (${PLACEMENT_NAME[ad.placement]}) ${what}`,
      },
    });
  }
}

export type AdminAd = ReturnType<AdminAdsService['view']>;
