import { estimateFee } from './insurance-estimate';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, QueryFilter, Types } from 'mongoose';
import {
  Provider,
  ProviderCategory,
  ProviderDocument,
  ProviderStatus,
} from './schemas/provider.schema';
import {
  AppointmentSlot,
  AppointmentSlotDocument,
  AppointmentSlotStatus,
} from './schemas/appointment-slot.schema';
import {
  QueryProvidersDto,
  ProviderSortOption,
} from './dto/query-providers.dto';
import { ProviderResponseDto } from './dto/provider-response.dto';
import { AppointmentSlotResponseDto } from './dto/appointment-slot-response.dto';
import { buildSafeRegex } from '../../common/utils/regex.util';
import { isSlotInPast } from '../../common/utils/slot-time.util';
import {
  MarketplaceTaxonomy,
  MarketplaceTaxonomyDocument,
} from '../../admin/marketplace/schemas/marketplace-taxonomy.schema';
import {
  MemberStatus,
  PartnerMember,
  PartnerMemberDocument,
} from '../../partner/staff/schemas/partner-member.schema';
import { searchTerms, wordStart } from './medical-names';

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// Shorter search text would match most categories and widen results to everything.
const MIN_EXPANSION_LENGTH = 3;

@Injectable()
export class ProvidersService {
  constructor(
    @InjectModel(Provider.name)
    private readonly providerModel: Model<ProviderDocument>,
    @InjectModel(AppointmentSlot.name)
    private readonly slotModel: Model<AppointmentSlotDocument>,
    @InjectModel(MarketplaceTaxonomy.name)
    private readonly taxonomyModel: Model<MarketplaceTaxonomyDocument>,
    @InjectModel(PartnerMember.name)
    private readonly memberModel: Model<PartnerMemberDocument>,
  ) {}

  async findAll(
    query: QueryProvidersDto,
    userId: string,
  ): Promise<ProviderResponseDto[]> {
    const and: QueryFilter<ProviderDocument>[] = [
      { status: ProviderStatus.ACTIVE },
    ];

    if (query.query) {
      // A few letters count at the start of a word only: "ENT" isn't in "Smile Dental".
      const re =
        query.query.trim().length > MIN_EXPANSION_LENGTH
          ? buildSafeRegex(query.query)
          : wordStart(query.query);
      and.push({
        $or: [{ name: re }, ...(await this.specialtyMatchers(query.query))],
      });
    }
    if (query.specialty) {
      const re = buildSafeRegex(query.specialty);
      and.push({
        $or: [{ type: re }, ...(await this.specialtyMatchers(query.specialty))],
      });
    }
    if (query.insurer) and.push({ 'insurancePanel.insurer': query.insurer });
    if (query.onlineConsultation) and.push({ videoConsultEnabled: true });
    if (query.instantConfirmation) and.push({ requiresApproval: { $ne: true } });
    if (query.maxFee !== undefined)
      and.push({ consultationFee: { $lte: query.maxFee } });
    if (query.availability) {
      const ids = await this.providersWithOpenSlots(query.availability);
      and.push({ _id: { $in: ids } });
    }
    // femaleOnly is accepted but can't filter: providers have no recorded gender yet.
    if (query.location) {
      const re = buildSafeRegex(query.location);
      and.push({
        $or: [{ 'locations.label': re }, { 'locations.address': re }],
      });
    }

    const filter: QueryFilter<ProviderDocument> =
      and.length > 1 ? { $and: and } : and[0];

    // 'distance' needs the patient's live location, which nothing captures yet — fall back to rating.
    const sort: Record<string, 1 | -1> =
      query.sort === ProviderSortOption.WAIT
        ? { avgWaitMinutes: 1 }
        : query.sort === ProviderSortOption.FEE
          ? { consultationFee: 1, rating: -1 }
          : { rating: -1 };

    const providers = await this.providerModel.find(filter).sort(sort).exec();
    return providers.map((p) => this.toResponse(p, userId, query.insurer));
  }

  /**
   * Who offers what was searched for: clinics by their specialties, hospitals
   * by their departments, and either by the specialists on their staff.
   */
  private async specialtyMatchers(
    text: string,
  ): Promise<QueryFilter<ProviderDocument>[]> {
    const matchers: QueryFilter<ProviderDocument>[] = [
      { specialty: wordStart(text) },
      ...(await this.taxonomyMatchers(text)),
    ];
    // The category chips (GP, Physio…) are about the type of provider only.
    const terms = (Object.values(ProviderCategory) as string[]).includes(text)
      ? null
      : searchTerms(text);
    if (!terms) return matchers;
    const staffed = await this.memberModel
      .distinct('providerId', {
        status: MemberStatus.ACTIVE,
        // Their own title too, if it isn't a standard one: "Paediatric Urologist".
        specialization: { $in: [...terms.doctors, wordStart(text)] },
      })
      .exec();
    return [
      ...matchers,
      { specialty: { $in: terms.names } },
      { departments: { $in: terms.names } },
      ...(staffed.length ? [{ _id: { $in: staffed } }] : []),
    ];
  }

  /**
   * Marketplace Governance categories widen a search: a category's name, its
   * synonyms and the partner services mapped to it all match one another
   * (so "Cardiology" finds a clinic's "Heart Scan"), and a mapped service
   * also matches the exact provider that offers it.
   */
  private async taxonomyMatchers(text: string): Promise<QueryFilter<ProviderDocument>[]> {
    if (text.trim().length < MIN_EXPANSION_LENGTH) return [];
    const re = wordStart(text);
    const categories = await this.taxonomyModel
      .find({
        isActive: true,
        $or: [{ name: re }, { synonyms: re }, { 'mappedServices.serviceText': re }],
      })
      .select('name synonyms mappedServices')
      .lean()
      .exec();

    const terms = new Set<string>();
    const providerIds: Types.ObjectId[] = [];
    for (const category of categories) {
      terms.add(category.name);
      for (const synonym of category.synonyms ?? []) terms.add(synonym);
      for (const service of category.mappedServices ?? []) {
        terms.add(service.serviceText);
        if (service.entityId) providerIds.push(service.entityId);
      }
    }

    const patterns = [...terms].map(wordStart);
    const matchers: QueryFilter<ProviderDocument>[] = [];
    if (patterns.length) {
      matchers.push({ specialty: { $in: patterns } }, { departments: { $in: patterns } });
    }
    if (providerIds.length) matchers.push({ _id: { $in: providerIds } });
    return matchers;
  }

  async findOne(id: string, userId: string, insurer?: string): Promise<ProviderResponseDto> {
    const provider = await this.getActiveProviderOrThrow(id);
    return this.toResponse(provider, userId, insurer);
  }

  async toggleSave(id: string, userId: string): Promise<{ saved: boolean }> {
    const provider = await this.getActiveProviderOrThrow(id);
    const alreadySaved = provider.savedByUserIds.some(
      (u) => u.toString() === userId,
    );

    await this.providerModel.updateOne(
      { _id: id },
      alreadySaved
        ? { $pull: { savedByUserIds: new Types.ObjectId(userId) } }
        : { $addToSet: { savedByUserIds: new Types.ObjectId(userId) } },
    );

    return { saved: !alreadySaved };
  }

  async getSlots(
    providerId: string,
    date: string,
  ): Promise<AppointmentSlotResponseDto[]> {
    await this.getActiveProviderOrThrow(providerId);
    if (!ISO_DATE_PATTERN.test(date)) {
      throw new BadRequestException(
        'date must be an ISO date string (YYYY-MM-DD)',
      );
    }

    const dayStart = new Date(`${date}T00:00:00.000Z`);
    const dayEnd = new Date(`${date}T23:59:59.999Z`);
    if (Number.isNaN(dayStart.getTime())) {
      throw new BadRequestException('date must be a valid calendar date');
    }

    const slots = await this.slotModel
      .find({
        providerId: new Types.ObjectId(providerId),
        date: { $gte: dayStart, $lte: dayEnd },
      })
      .sort({ time: 1 })
      .exec();

    // Times that have already gone today can't be booked, so they aren't offered.
    return slots.filter((s) => !isSlotInPast(dayStart, s.time)).map((s) => ({
      id: s.id,
      date,
      time: s.time,
      period: this.periodOf(s.time),
      durationMin: s.durationMin,
      status: s.status,
    }));
  }

  /**
   * Providers with an open slot today, tomorrow or in the next 7 days, by
   * calendar day in the slots' time zone (slots are stored per calendar day).
   */
  private async providersWithOpenSlots(
    window: 'today' | 'tomorrow' | 'this_week',
  ): Promise<Types.ObjectId[]> {
    const zone = process.env.SLOT_TIMEZONE || 'Asia/Kolkata';
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date());
    const day = (offset: number) =>
      new Date(Date.parse(`${today}T00:00:00.000Z`) + offset * 86_400_000);
    const [from, to] =
      window === 'today' ? [day(0), day(1)] : window === 'tomorrow' ? [day(1), day(2)] : [day(0), day(7)];
    const nowTime = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date());
    const ids = await this.slotModel
      .distinct('providerId', {
        status: AppointmentSlotStatus.OPEN,
        date: { $gte: from, $lt: to },
        // An open slot earlier today has gone: it doesn't make a provider available.
        $nor: [{ date: day(0), time: { $lt: nowTime } }],
      })
      .exec();
    return ids;
  }

  private async getActiveProviderOrThrow(
    id: string,
  ): Promise<ProviderDocument> {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException('Provider not found');
    }
    // Inactive providers are excluded from every patient-facing view (FR-13.4).
    const provider = await this.providerModel.findOne({
      _id: id,
      status: ProviderStatus.ACTIVE,
    });
    if (!provider) {
      throw new NotFoundException('Provider not found');
    }
    return provider;
  }

  private periodOf(time: string): 'morning' | 'afternoon' {
    const hour = parseInt(time.split(':')[0] ?? '0', 10);
    return hour < 12 ? 'morning' : 'afternoon';
  }

  private toResponse(
    provider: ProviderDocument,
    userId: string,
    insurer?: string,
  ): ProviderResponseDto {
    return {
      id: provider.id,
      name: provider.name,
      type: provider.type,
      specialty: provider.specialty,
      locations: provider.locations,
      languages: provider.languages,
      rating: provider.rating,
      avgWaitMinutes: provider.avgWaitMinutes,
      consultationFee: provider.consultationFee,
      ...(provider.videoConsultEnabled && {
        videoConsult: true,
        videoConsultFee: provider.videoConsultFee ?? provider.consultationFee,
      }),
      saved: provider.savedByUserIds.some((u) => u.toString() === userId),
      acceptedInsurers: (provider.insurancePanel ?? []).map((p) => p.insurer),
      ...(insurer && {
        insuranceEstimate: estimateFee(provider.consultationFee, insurer, provider.insurancePanel ?? []),
      }),
    };
  }
}
