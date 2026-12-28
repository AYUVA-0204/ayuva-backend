import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { buildSafeRegex } from '../common/utils/regex.util';
import { TestsService } from '../core/labs/labs.service';
import {
  DiagnosticTest,
  DiagnosticTestDocument,
} from '../core/labs/schemas/diagnostic-test.schema';
import {
  Provider,
  ProviderCategory,
  ProviderDocument,
  ProviderStatus,
} from '../core/providers/schemas/provider.schema';
import { webLink, type AdTarget } from './ads-rules';
import type { AdTargetDto, AdTargetSearchDto } from './dto/ads.dto';

const RESULTS = 20;

export interface AdDestination {
  /** For admins: "Full Body Checkup at Metropolis". */
  name: string;
  /** A screen in the app or a web page. Null when patients can't open it (any more). */
  link: string | null;
}

/** What banners open: the tests, doctors, clinics, hospitals and labs patients can book, or a web page. */
@Injectable()
export class AdTargetsService {
  constructor(
    @InjectModel(DiagnosticTest.name)
    private readonly tests: Model<DiagnosticTestDocument>,
    @InjectModel(Provider.name)
    private readonly providers: Model<ProviderDocument>,
    private readonly offers: TestsService,
  ) {}

  /** By name or by ID. */
  async search({ kind, search = '' }: AdTargetSearchDto) {
    const byId = isValidObjectId(search) && { _id: new Types.ObjectId(search) };
    const words = buildSafeRegex(search);
    if (kind === 'test') {
      const rows = await this.tests
        .find({
          isActive: true,
          ...(byId || { $or: [{ testName: words }, { aliases: words }] }),
        })
        .select('testName category standardPrice')
        .sort({ testName: 1 })
        .limit(RESULTS)
        .lean()
        .exec();
      return rows.map((t) => ({
        id: t._id.toString(),
        name: t.testName,
        detail: [
          t.category,
          t.standardPrice && `₹${t.standardPrice.toLocaleString('en-IN')}`,
        ]
          .filter(Boolean)
          .join(', '),
      }));
    }
    const rows = await this.providers
      .find({ status: ProviderStatus.ACTIVE, ...(byId || { name: words }) })
      .select('name type specialty')
      .sort({ name: 1 })
      .limit(RESULTS)
      .lean()
      .exec();
    return rows.map((p) => ({
      id: p._id.toString(),
      name: p.name,
      detail: [p.type, ...(p.specialty ?? []).slice(0, 2)].join(', '),
    }));
  }

  /** The labs on AYUVA where this test can be booked, cheapest first. */
  async labsFor(testId: string) {
    const offers = await this.offers.offersForTest(testId);
    return offers.flatMap((o) =>
      o.providerId
        ? [{ id: o.providerId, name: o.labName, price: o.price }]
        : [],
    );
  }

  /** Checks what the admin picked, and keeps only what belongs to its kind. */
  async parse(dto: AdTargetDto): Promise<AdTarget> {
    if (dto.kind === 'url') {
      const url = webLink(dto.url ?? '');
      if (!url)
        throw new BadRequestException('Enter a full web address with https://');
      return { kind: 'url', url };
    }
    if (!dto.refId)
      throw new BadRequestException(
        dto.kind === 'test'
          ? 'Choose the lab test or package it opens'
          : 'Choose who it opens',
      );
    const target: AdTarget = {
      kind: dto.kind,
      refId: new Types.ObjectId(dto.refId),
      ...(dto.kind === 'test' &&
        dto.labId && { labId: new Types.ObjectId(dto.labId) }),
    };
    const { link } = (await this.describe([target]))(target);
    if (!link)
      throw new BadRequestException(
        'Patients can’t open that at the moment. Choose something that is active',
      );
    if (
      target.labId &&
      !(await this.labsFor(dto.refId)).some((l) => l.id === dto.labId)
    )
      throw new BadRequestException('That lab doesn’t offer this test');
    return target;
  }

  /** Looks up several targets at once. */
  async describe(
    targets: AdTarget[],
  ): Promise<(target: AdTarget) => AdDestination> {
    const ids = (kind: AdTarget['kind'], field: 'refId' | 'labId') =>
      targets.flatMap((t) => (t.kind === kind && t[field]) || []);
    const [tests, providers] = await Promise.all([
      this.tests
        .find({ _id: { $in: ids('test', 'refId') } })
        .select('testName isActive')
        .lean()
        .exec(),
      this.providers
        .find({
          _id: { $in: [...ids('provider', 'refId'), ...ids('test', 'labId')] },
        })
        .select('name type status')
        .lean()
        .exec(),
    ]);
    const provider = (id?: Types.ObjectId) =>
      providers.find((p) => id && p._id.equals(id));

    return (t) => {
      if (t.kind === 'url')
        return { name: new URL(t.url!).hostname, link: t.url! };
      const lab = provider(t.labId);
      const labOpen = !t.labId || lab?.status === ProviderStatus.ACTIVE;
      if (t.kind === 'test') {
        const test = tests.find((x) => x._id.equals(t.refId));
        const at = t.labId
          ? ` at ${lab?.name ?? 'a lab no longer listed'}`
          : '';
        return {
          name: (test?.testName ?? 'A test no longer listed') + at,
          link:
            test?.isActive && labOpen
              ? `/tests/${test._id.toString()}${lab ? `?lab=${lab._id.toString()}` : ''}`
              : null,
        };
      }
      const p = provider(t.refId);
      const screen =
        p?.type === ProviderCategory.DIAGNOSTIC ? 'lab' : 'provider';
      return {
        name: p?.name ?? 'No longer listed',
        link:
          p?.status === ProviderStatus.ACTIVE
            ? `/${screen}/${p._id.toString()}`
            : null,
      };
    };
  }

  /** The names tests are booked under today. */
  async testNames(targets: AdTarget[]): Promise<Map<string, string>> {
    const rows = await this.tests
      .find({
        _id: {
          $in: targets.flatMap((t) => (t.kind === 'test' && t.refId) || []),
        },
      })
      .select('testName')
      .lean()
      .exec();
    return new Map(rows.map((t) => [t._id.toString(), t.testName]));
  }
}
