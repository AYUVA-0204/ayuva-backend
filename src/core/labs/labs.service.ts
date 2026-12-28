import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { DiagnosticTest, DiagnosticTestDocument } from './schemas/diagnostic-test.schema';
import { Lab, LabDocument, LabStatus } from './schemas/lab.schema';
import {
  Provider,
  ProviderCategory,
  ProviderDocument,
  ProviderStatus,
} from '../providers/schemas/provider.schema';
import {
  LabCatalogItem,
  LabCatalogItemDocument,
} from '../../partner/lab/schemas/lab-catalog-item.schema';
import { sameTest, testKeys } from './test-names';
import { QueryTestsDto } from './dto/query-tests.dto';
import {
  DiagnosticTestResponseDto,
  LabOfferResponseDto,
  LabProviderResponseDto,
} from './dto/lab-response.dto';
import { buildSafeRegex } from '../../common/utils/regex.util';

@Injectable()
export class TestsService {
  constructor(
    @InjectModel(DiagnosticTest.name)
    private readonly testModel: Model<DiagnosticTestDocument>,
    @InjectModel(Lab.name)
    private readonly labModel: Model<LabDocument>,
    @InjectModel(Provider.name)
    private readonly providerModel: Model<ProviderDocument>,
    @InjectModel(LabCatalogItem.name)
    private readonly catalogModel: Model<LabCatalogItemDocument>,
  ) {}

  async findAll(query: QueryTestsDto): Promise<DiagnosticTestResponseDto[]> {
    const filter: Record<string, unknown> = { isActive: true };

    if (query.query) {
      const re = buildSafeRegex(query.query);
      filter['$or'] = [{ testName: re }, { tags: re }, { aliases: re }];
    }
    if (query.category && query.category !== 'All') {
      filter['category'] = query.category;
    }
    if (query.homeCollectionOnly === 'true') {
      filter['homeCollectionAvailable'] = true;
    }
    if (query.maxPrice) {
      filter['standardPrice'] = { $lte: Number(query.maxPrice) };
    }

    const tests = await this.testModel.find(filter).sort({ testName: 1 }).exec();
    return tests.map((t) => this.toTestResponse(t));
  }

  async findOne(id: string): Promise<DiagnosticTestResponseDto> {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Test not found');
    const test = await this.testModel.findById(id);
    if (!test || !test.isActive) throw new NotFoundException('Test not found');
    return this.toTestResponse(test);
  }

  async offersForTest(testId: string): Promise<LabOfferResponseDto[]> {
    if (!Types.ObjectId.isValid(testId)) throw new NotFoundException('Test not found');
    const test = await this.testModel.findById(testId);
    if (!test) throw new NotFoundException('Test not found');

    const centres = await this.centresOffering(test);
    const names = new Set(centres.map((c) => c.labName.toLowerCase()));
    const listed = (test.providerPricing ?? [])
      .filter((pp) => pp.isActive && !names.has(pp.labName.toLowerCase()))
      .map((pp) => ({
        labId: pp.labId.toString(),
        providerId: null,
        labName: pp.labName,
        testId: test.id,
        price: pp.price,
        turnaroundHours: pp.tatHours,
        homeCollection: pp.homeCollection,
        rating: 0,
        distanceKm: 0,
      }));
    return [...centres, ...listed].sort((a, b) => a.price - b.price);
  }

  /** Diagnostic centres on Ayuva that run this test. These can be booked. */
  private async centresOffering(
    test: DiagnosticTestDocument,
  ): Promise<LabOfferResponseDto[]> {
    const centres = await this.providerModel
      .find({
        type: ProviderCategory.DIAGNOSTIC,
        status: ProviderStatus.ACTIVE,
      })
      .select('name rating')
      .lean()
      .exec();
    const items = await this.catalogModel
      .find({ providerId: { $in: centres.map((c) => c._id) }, active: true })
      .select('providerId code name price tatHours homeCollection')
      .sort({ price: 1 })
      .lean()
      .exec();
    const wanted = testKeys([test.testName, ...(test.aliases ?? [])]);
    return centres.flatMap((c) => {
      const item = items.find(
        (i) =>
          i.providerId.equals(c._id) &&
          sameTest(wanted, testKeys([i.name, i.code])),
      );
      return item
        ? [
            {
              labId: c._id.toString(),
              providerId: c._id.toString(),
              labName: c.name,
              testId: test.id as string,
              price: item.price,
              turnaroundHours: item.tatHours,
              homeCollection: item.homeCollection,
              rating: c.rating ?? 0,
              distanceKm: 0,
            },
          ]
        : [];
    });
  }

  private toTestResponse(t: DiagnosticTestDocument): DiagnosticTestResponseDto {
    return {
      id: t.id,
      name: t.testName,
      // Admin-curated aliases first; tags were the only aliases before those existed.
      aliases: [...new Set([...(t.aliases ?? []), ...(t.tags ?? [])])],
      category: t.category,
      description: t.description ?? '',
      fromPrice: t.standardPrice ?? 0,
      sampleType: t.sampleType ?? 'none',
      turnaroundHours: t.tatHours ?? 24,
      fastingRequired: t.fastingRequired ?? false,
      preparation: t.preparationInstructions ? [t.preparationInstructions] : [],
      bookedThisWeek: 0,
      homeCollectionAvailable: t.homeCollectionAvailable ?? false,
    };
  }
}

@Injectable()
export class LabsService {
  constructor(
    @InjectModel(Lab.name)
    private readonly labModel: Model<LabDocument>,
    @InjectModel(Provider.name)
    private readonly providerModel: Model<ProviderDocument>,
  ) {}

  async findAll(): Promise<LabProviderResponseDto[]> {
    const [labs, centres] = await Promise.all([
      this.labModel.find({ status: LabStatus.ACTIVE }).exec(),
      this.providerModel
        .find({
          type: ProviderCategory.DIAGNOSTIC,
          status: ProviderStatus.ACTIVE,
        })
        .exec(),
    ]);
    const names = new Set(centres.map((c) => c.name.toLowerCase()));
    return [
      ...centres.map((c) => this.centre(c)),
      ...labs
        .filter((l) => !names.has(l.name.toLowerCase()))
        .map((l) => this.toResponse(l)),
    ];
  }

  async findOne(id: string): Promise<LabProviderResponseDto> {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Lab not found');
    const lab = await this.labModel.findOne({ _id: id, status: LabStatus.ACTIVE });
    if (lab) return this.toResponse(lab);
    const centre = await this.providerModel.findOne({
      _id: id,
      type: ProviderCategory.DIAGNOSTIC,
      status: ProviderStatus.ACTIVE,
    });
    if (!centre) throw new NotFoundException('Lab not found');
    return this.centre(centre);
  }

  private centre(p: ProviderDocument): LabProviderResponseDto {
    return {
      id: p.id as string,
      providerId: p.id as string,
      name: p.name,
      accreditation: '',
      rating: p.rating ?? 0,
      reviewCount: 0,
      distanceKm: 0,
      address: p.locations?.[0]?.address ?? '',
      homeCollection: false,
      openingHours: p.schedule
        ? `${p.schedule.startTime} to ${p.schedule.endTime}`
        : '',
      cashless: false,
    };
  }

  private toResponse(l: LabDocument): LabProviderResponseDto {
    return {
      id: l.id,
      providerId: null,
      name: l.name,
      accreditation: 'NABL',
      rating: l.rating ?? 0,
      reviewCount: 0,
      distanceKm: 0,
      address: l.locations?.[0]?.address ?? '',
      homeCollection: l.reportWorkflow?.homeSampleCollection ?? false,
      openingHours: '',
      cashless: false,
    };
  }
}
