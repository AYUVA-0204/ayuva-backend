import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  HealthProfile,
  HealthProfileDocument,
} from '../health-profile/schemas/health-profile.schema';
import {
  EmergencyContact,
  EmergencyContactDocument,
} from '../health-profile/schemas/emergency-contact.schema';
import {
  Medication,
  MedicationDocument,
} from '../medications/schemas/medication.schema';
import { CreateHealthProfileDto } from '../health-profile/dto/create-health-profile.dto';
import { ageFromDateOfBirth } from '../../common/utils/age.util';
import { CreateEmergencyContactDto } from '../health-profile/dto/create-emergency-contact.dto';
import { CreateMedicationDto } from '../medications/dto/create-medication.dto';
import { UpdateAccountDto } from './dto/update-account.dto';
import { User, UserDocument } from '../users/schemas/user.schema';
import { ReminderQueueService } from '../../notifications/queue/reminder-queue.service';
import { INTAKE_TTL_MS, sealIntake, validZone } from './intake-qr';
import { intakeSecret } from './intake-secret';
import { sealCard } from './emergency-card';

/**
 * Onboarding writes (TRD §4.1). Data captured here must be immediately
 * readable by other modules (PRD FR-2.7, DC-1) — every write here is a
 * plain synchronous upsert/insert, no queued/eventual-consistency step.
 */
@Injectable()
export class ProfileService {
  constructor(
    @InjectModel(HealthProfile.name)
    private readonly healthProfileModel: Model<HealthProfileDocument>,
    @InjectModel(EmergencyContact.name)
    private readonly emergencyContactModel: Model<EmergencyContactDocument>,
    @InjectModel(Medication.name)
    private readonly medicationModel: Model<MedicationDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    private readonly reminderQueueService: ReminderQueueService,
  ) {}

  /**
   * The registration QR for the profile screen: name, time zone and emergency
   * contact, sealed so only the Partner Portal can read it, valid 10 minutes.
   */
  async intakeQr(userId: string, deviceZone?: string) {
    const [user, contact] = await Promise.all([
      this.userModel.findById(userId).select('fullName timezone').lean().exec(),
      this.getEmergencyContact(userId),
    ]);
    if (!user) throw new NotFoundException('User not found');
    const exp = Date.now() + INTAKE_TTL_MS;
    const code = sealIntake(
      {
        uid: userId,
        name: user.fullName,
        tz: validZone(user.timezone) ?? validZone(deviceZone),
        ec: contact?.phone
          ? { name: contact.name ?? '', phone: contact.phone }
          : null,
        exp,
      },
      intakeSecret(),
    );
    return { code, expiresAt: new Date(exp).toISOString() };
  }

  /** The QR on the Emergency Card; `renew` makes a new one and ends the old. */
  async emergencyCard(userId: string, renew = false) {
    const profile = await this.healthProfileModel
      .findOne({ userId: new Types.ObjectId(userId) })
      .exec();
    let v = profile?.emergencyCard ?? 1;
    if (renew && profile) {
      v += 1;
      profile.emergencyCard = v;
      await profile.save();
    }
    return { code: sealCard({ uid: userId, v }, intakeSecret()) };
  }

  /**
   * The patient's own account record. Every screen that greets the user by
   * name reads it from the login response, so an edit that only lived in the
   * app's local cache was lost on the next sign-in.
   */
  async getAccount(userId: string): Promise<UserDocument> {
    const user = await this.userModel.findById(userId).exec();
    if (!user) throw new NotFoundException('Account not found');
    return user;
  }

  async updateAccount(
    userId: string,
    dto: UpdateAccountDto,
  ): Promise<UserDocument> {
    const user = await this.userModel
      .findByIdAndUpdate(
        userId,
        { fullName: dto.fullName.trim() },
        { new: true },
      )
      .exec();
    if (!user) throw new NotFoundException('Account not found');
    return user;
  }

  /** FR-2.6: onboarding is skippable, so this is informational only. */
  async hasHealthProfile(userId: string): Promise<boolean> {
    const count = await this.healthProfileModel
      .countDocuments({ userId: new Types.ObjectId(userId) })
      .limit(1);
    return count > 0;
  }

  async getHealthProfile(
    userId: string,
  ): Promise<HealthProfileDocument | null> {
    return this.healthProfileModel
      .findOne({ userId: new Types.ObjectId(userId) })
      .exec();
  }

  async getEmergencyContact(
    userId: string,
  ): Promise<EmergencyContactDocument | null> {
    return this.emergencyContactModel
      .findOne({ userId: new Types.ObjectId(userId) })
      .exec();
  }

  async upsertHealthProfile(
    userId: string,
    dto: CreateHealthProfileDto,
  ): Promise<HealthProfileDocument> {
    // A date of birth wins; a bare age only comes from older app builds.
    const dateOfBirth = dto.dateOfBirth
      ? new Date(`${dto.dateOfBirth}T00:00:00.000Z`)
      : undefined;
    return this.healthProfileModel.findOneAndUpdate(
      { userId: new Types.ObjectId(userId) },
      {
        $set: {
          age: dateOfBirth ? ageFromDateOfBirth(dateOfBirth) : dto.age,
          ...(dateOfBirth && { dateOfBirth }),
          gender: dto.gender,
          conditions: dto.conditions,
          allergies: dto.allergies,
          ...(dto.bloodGroup !== undefined && { bloodGroup: dto.bloodGroup }),
        },
      },
      { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true },
    );
  }

  async upsertEmergencyContact(
    userId: string,
    dto: CreateEmergencyContactDto,
  ): Promise<EmergencyContactDocument> {
    return this.emergencyContactModel.findOneAndUpdate(
      { userId: new Types.ObjectId(userId) },
      { $set: { name: dto.name, phone: dto.phone } },
      { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true },
    );
  }

  async addMedication(
    userId: string,
    dto: CreateMedicationDto,
  ): Promise<MedicationDocument> {
    const medication = await this.medicationModel.create({
      userId,
      name: dto.name,
      dosage: dto.dosage,
      frequency: dto.frequency,
      scheduleTimes: dto.scheduleTimes,
      refillThresholdDays: dto.refillThresholdDays,
      active: dto.active ?? true,
    });

    // FR-10.3: a recurring reminder job per scheduled dose time, from creation onward.
    if (medication.active && medication.scheduleTimes.length > 0) {
      await this.reminderQueueService.scheduleMedicationReminders({
        id: medication.id,
        userId,
        name: medication.name,
        dosage: medication.dosage,
        scheduleTimes: medication.scheduleTimes,
      });
    }

    return medication;
  }
}
