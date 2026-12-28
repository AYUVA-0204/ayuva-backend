import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { istDateKey } from '../common/utils/ist-calendar';
import { regionOf } from '../common/utils/region';
import { User, UserDocument } from '../core/users/schemas/user.schema';
import { AdTargetsService } from './ad-targets.service';
import {
  AD_REGIONS,
  adStatus,
  COUNT_AGAIN_MS,
  CREDIT_DAYS,
  leadsTo,
} from './ads-rules';
import type { ActiveAdsDto, AdEventDto } from './dto/ads.dto';
import { AdCampaign, AdCampaignDocument } from './schemas/ad-campaign.schema';
import { AdDay, AdDayDocument } from './schemas/ad-day.schema';
import { AdImage, AdImageDocument } from './schemas/ad-image.schema';
import { AdTouch, AdTouchDocument } from './schemas/ad-touch.schema';

const CREDIT_MS = CREDIT_DAYS * 24 * 60 * 60_000;
/** Every screen with a banner asks; the list itself changes a few times a day. */
const CACHE_MS = 15_000;

export const imagePath = (id?: Types.ObjectId | null) =>
  id ? `/ads/images/${id.toString()}` : null;

/** Banners as patients meet them: which ones run, who saw and tapped them, what they booked. */
@Injectable()
export class AdsService {
  private running?: { until: number; ads: ReturnType<AdsService['load']> };

  constructor(
    @InjectModel(AdCampaign.name)
    private readonly campaigns: Model<AdCampaignDocument>,
    @InjectModel(AdImage.name) private readonly images: Model<AdImageDocument>,
    @InjectModel(AdDay.name) private readonly days: Model<AdDayDocument>,
    @InjectModel(AdTouch.name) private readonly touches: Model<AdTouchDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    private readonly targets: AdTargetsService,
  ) {}

  /**
   * The banners running now, chosen by region only and never by anything about
   * the person's health. In a new order each time, so sponsors take turns in
   * front. With nothing to tell the region by, all of them.
   */
  async active(q: ActiveAdsDto, personId?: string) {
    const region = q.region ?? (await this.regionFor(personId, q.tz));
    const anywhere = !personId && !q.region && !q.tz;
    const ads = (await this.now())
      .filter(
        (ad) =>
          (!q.placement || ad.placement === q.placement) &&
          (anywhere ||
            ad.regions.some((r) => r === region) ||
            ad.regions.length === AD_REGIONS.length),
      )
      .map((ad) => ({ ad, turn: Math.random() }))
      .sort((a, b) => a.turn - b.turn);
    return { items: ads.map(({ ad }) => ad) };
  }

  /** Changes an admin makes show at once, not when the short cache runs out. */
  refresh() {
    this.running = undefined;
  }

  async image(id: string): Promise<AdImageDocument> {
    const image = isValidObjectId(id) && (await this.images.findById(id));
    if (!image) throw new NotFoundException('Image not found');
    return image;
  }

  /** Banners that were on this person's screen, or that they tapped. Only running ones count. */
  async count(personId: string, events: AdEventDto[]) {
    const running = new Set((await this.now()).map((ad) => ad.id));
    for (const { id, type } of events) {
      if (!running.has(id)) continue;
      // Whoever tapped it has seen it, however quickly they tapped.
      await this.once(personId, id, 'seenAt');
      if (type === 'tapped') await this.once(personId, id, 'tappedAt');
    }
  }

  /** The banner a booking came from: the last one they tapped this week that was for it. */
  async behind(
    personId: string,
    booking: { providerId: string; reason?: string },
  ): Promise<Types.ObjectId | undefined> {
    const tapped = await this.touches
      .find({
        personId: new Types.ObjectId(personId),
        tappedAt: { $gte: new Date(Date.now() - CREDIT_MS) },
      })
      .sort({ tappedAt: -1 })
      .lean()
      .exec();
    if (!tapped.length) return undefined;
    const ads = await this.campaigns
      .find({ _id: { $in: tapped.map((t) => t.campaignId) } })
      .select('target')
      .lean()
      .exec();
    const names = await this.targets.testNames(
      ads.flatMap((ad) => ad.target ?? []),
    );
    return tapped.find(({ campaignId }) => {
      const target = ads.find((ad) => ad._id.equals(campaignId))?.target;
      return (
        target && leadsTo(target, booking, names.get(String(target.refId)))
      );
    })?.campaignId;
  }

  // ----------------------------------------------------------------- helpers

  private now() {
    if (!this.running || this.running.until < Date.now()) {
      const ads = this.load();
      this.running = { until: Date.now() + CACHE_MS, ads };
      ads.catch(() => this.refresh());
    }
    return this.running.ads;
  }

  private async load() {
    const now = new Date();
    const rows = (
      await this.campaigns.find({ state: 'on' }).lean().exec()
    ).filter((ad) => adStatus(ad, now) === 'live');
    const open = await this.targets.describe(
      rows.flatMap((ad) => ad.target ?? []),
    );
    return rows.flatMap((ad) => {
      // A doctor who has left, a test no longer offered: never a dead end.
      const link = ad.target && open(ad.target).link;
      if (!link) return [];
      return [
        {
          id: ad._id.toString(),
          placement: ad.placement,
          regions: ad.regions,
          title: ad.title,
          subtitle: ad.subtitle,
          cta: ad.cta,
          image: imagePath(ad.imageId),
          /** Shown with the word "Sponsored". Null for AYUVA's own. */
          sponsor: ad.sponsor || null,
          link,
        },
      ];
    });
  }

  private async regionFor(personId?: string, tz?: string) {
    const user =
      personId &&
      (await this.users
        .findById(personId)
        .select('country phone timezone')
        .lean()
        .exec());
    return regionOf({
      ...(user && { country: user.country, phone: user.phone }),
      timezone: (user && user.timezone) || tz,
    });
  }

  /** Adds one to the day, unless this person was counted a moment ago. */
  private async once(
    personId: string,
    campaignId: string,
    field: 'seenAt' | 'tappedAt',
  ) {
    const at = new Date();
    const who = {
      personId: new Types.ObjectId(personId),
      campaignId: new Types.ObjectId(campaignId),
    };
    try {
      // Counted recently: nothing matches, and adding a second row for them is refused.
      await this.touches.updateOne(
        {
          ...who,
          [field]: { $not: { $gt: new Date(at.getTime() - COUNT_AGAIN_MS) } },
        },
        {
          $set: { [field]: at, expiresAt: new Date(at.getTime() + CREDIT_MS) },
        },
        { upsert: true },
      );
    } catch (err) {
      if ((err as { code?: number }).code === 11000) return;
      throw err;
    }
    await this.days.updateOne(
      { campaignId: who.campaignId, day: istDateKey(at) },
      { $inc: { [field === 'seenAt' ? 'impressions' : 'clicks']: 1 } },
      { upsert: true },
    );
  }
}
