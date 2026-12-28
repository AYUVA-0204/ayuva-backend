import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Hospital, HospitalDocument, HospitalStatus, HospitalType } from '../../core/hospitals/schemas/hospital.schema';
import { QueryAdminHospitalsDto } from './dto/query-admin-hospitals.dto';
import { CreateHospitalDto } from './dto/create-hospital.dto';
import { UpdateHospitalDto } from './dto/update-hospital.dto';
import { AdminHospitalResponseDto } from './dto/admin-hospital-response.dto';
import { buildSafeRegex } from '../../common/utils/regex.util';
import { departmentNames, specialtyNames } from '../../core/providers/medical-names';
import {
  Provider,
  ProviderCategory,
  ProviderDocument,
} from '../../core/providers/schemas/provider.schema';
import { DIRECTORY_STATUS, mergeByName, partnerStatusesFor } from '../partner-directory';

@Injectable()
export class AdminHospitalsService {
  constructor(
    @InjectModel(Hospital.name)
    private readonly hospitalModel: Model<HospitalDocument>,
    @InjectModel(Provider.name)
    private readonly providerModel: Model<ProviderDocument>,
  ) {}

  async findAll(query: QueryAdminHospitalsDto): Promise<AdminHospitalResponseDto[]> {
    const and: any[] = [];

    if (query.search) {
      const re = buildSafeRegex(query.search);
      and.push({ $or: [{ name: re }, { specialty: re }] });
    }
    if (query.type) and.push({ type: query.type });
    if (query.status) and.push({ status: query.status });

    const filter = and.length > 0 ? { $and: and } : {};

    // Hospitals that joined through the Partner Portal are listed too.
    const partnerFilter: Record<string, unknown> = { type: ProviderCategory.HOSPITAL };
    if (query.search) {
      const re = buildSafeRegex(query.search);
      partnerFilter.$or = [{ name: re }, { specialty: re }];
    }
    if (query.status) partnerFilter.status = { $in: partnerStatusesFor(query.status) };

    const [hospitals, partners] = await Promise.all([
      this.hospitalModel.find(filter).sort({ name: 1 }).exec(),
      query.type && query.type !== HospitalType.HOSPITAL
        ? Promise.resolve([])
        : this.providerModel.find(partnerFilter).exec(),
    ]);

    return mergeByName(
      hospitals.map((h) => this.toResponse(h)),
      partners.map((p) => this.partnerRow(p)),
    );
  }

  private partnerRow(p: ProviderDocument): AdminHospitalResponseDto {
    return {
      id: p.id,
      name: p.name,
      type: HospitalType.HOSPITAL,
      specialty: p.specialty ?? [],
      locations: (p.locations ?? []).map((l) => ({
        label: l.label,
        address: l.address,
        lat: l.lat,
        lng: l.lng,
      })),
      languages: p.languages ?? [],
      rating: p.rating ?? 0,
      avgWaitMinutes: p.avgWaitMinutes ?? 0,
      status: (DIRECTORY_STATUS[p.status] ?? 'PENDING') as HospitalStatus,
      profileImageUrl: p.profileImageUrl,
      departments: [],
      facilities: [],
      source: 'partner',
    };
  }

  async findOne(id: string): Promise<AdminHospitalResponseDto> {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException('Hospital not found');
    }
    const hospital = await this.hospitalModel.findById(id).exec();
    if (!hospital) {
      throw new NotFoundException('Hospital not found');
    }
    return this.toResponse(hospital);
  }

  async create(dto: CreateHospitalDto): Promise<AdminHospitalResponseDto> {
    const hospital = await this.hospitalModel.create({
      name: dto.name,
      type: dto.type,
      specialty: specialtyNames(dto.specialty),
      departments: departmentNames(dto.departments),
      facilities: dto.facilities,
      languages: dto.languages,
      locations: dto.locations,
      rating: dto.rating ?? 0,
      avgWaitMinutes: dto.avgWaitMinutes ?? 0,
      profileImageUrl: dto.profileImageUrl,
      status: HospitalStatus.PENDING,
    });
    return this.toResponse(hospital);
  }

  async update(id: string, dto: UpdateHospitalDto): Promise<AdminHospitalResponseDto> {
    const hospital = await this.getHospitalOrThrow(id);

    if (dto.name !== undefined) hospital.name = dto.name;
    if (dto.type !== undefined) hospital.type = dto.type;
    if (dto.specialty !== undefined) hospital.specialty = specialtyNames(dto.specialty);
    if (dto.departments !== undefined) hospital.departments = departmentNames(dto.departments);
    if (dto.facilities !== undefined) hospital.facilities = dto.facilities;
    if (dto.languages !== undefined) hospital.languages = dto.languages;
    if (dto.locations !== undefined) hospital.locations = dto.locations;
    if (dto.rating !== undefined) hospital.rating = dto.rating;
    if (dto.avgWaitMinutes !== undefined) hospital.avgWaitMinutes = dto.avgWaitMinutes;
    if (dto.profileImageUrl !== undefined) hospital.profileImageUrl = dto.profileImageUrl;
    if (dto.status !== undefined) hospital.status = dto.status;

    await hospital.save();
    return this.toResponse(hospital);
  }

  async verify(id: string): Promise<AdminHospitalResponseDto> {
    const hospital = await this.getHospitalOrThrow(id);
    hospital.status = HospitalStatus.VERIFIED;
    await hospital.save();
    return this.toResponse(hospital);
  }

  async reject(id: string): Promise<AdminHospitalResponseDto> {
    const hospital = await this.getHospitalOrThrow(id);
    hospital.status = HospitalStatus.REJECTED;
    await hospital.save();
    return this.toResponse(hospital);
  }

  async suspend(id: string): Promise<AdminHospitalResponseDto> {
    const hospital = await this.getHospitalOrThrow(id);
    hospital.status = HospitalStatus.SUSPENDED;
    await hospital.save();
    return this.toResponse(hospital);
  }

  async activate(id: string): Promise<AdminHospitalResponseDto> {
    const hospital = await this.getHospitalOrThrow(id);
    hospital.status = HospitalStatus.ACTIVE;
    await hospital.save();
    return this.toResponse(hospital);
  }

  private async getHospitalOrThrow(id: string): Promise<HospitalDocument> {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException('Hospital not found');
    }
    const hospital = await this.hospitalModel.findById(id).exec();
    if (!hospital) {
      throw new NotFoundException('Hospital not found');
    }
    return hospital;
  }

  private toResponse(hospital: HospitalDocument): AdminHospitalResponseDto {
    return {
      id: hospital.id,
      name: hospital.name,
      type: hospital.type,
      specialty: hospital.specialty,
      locations: hospital.locations.map((l) => ({
        label: l.label,
        address: l.address,
        lat: l.lat,
        lng: l.lng,
      })),
      languages: hospital.languages,
      rating: hospital.rating,
      avgWaitMinutes: hospital.avgWaitMinutes,
      status: hospital.status,
      profileImageUrl: hospital.profileImageUrl,
      departments: hospital.departments,
      facilities: hospital.facilities,
      source: 'directory',
    };
  }
}
