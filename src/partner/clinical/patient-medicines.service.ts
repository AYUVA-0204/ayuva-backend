import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  Medication,
  MedicationDocument,
} from '../../core/medications/schemas/medication.schema';
import { User, UserDocument } from '../../core/users/schemas/user.schema';
import { ReminderQueueService } from '../../notifications/queue/reminder-queue.service';
import { doseTimes } from './dose-times';
import { durationDays } from './rx-course';

export interface PrescribedMedicine {
  name: string;
  dosage: string;
  frequency: string;
  duration: string;
}

/** Days of supply left when the app asks the patient to refill. */
const REFILL_DAYS = 5;

/**
 * Puts medicines a hospital dispensed or sent home with a patient on the
 * patient's own list in the app, with daily reminders worked out from the
 * doctor's frequency. A medicine already on the list is topped up, never
 * listed twice. Patients without the app have no list yet.
 */
@Injectable()
export class PatientMedicinesService {
  private readonly logger = new Logger(PatientMedicinesService.name);

  constructor(
    @InjectModel(Medication.name)
    private readonly medicationModel: Model<MedicationDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    private readonly reminders: ReminderQueueService,
  ) {}

  async add(
    patientId: Types.ObjectId | string,
    medicines: PrescribedMedicine[],
  ): Promise<number> {
    const user = await this.userModel
      .findById(patientId)
      .select('managedByProviderId')
      .lean()
      .exec();
    if (!user || user.managedByProviderId || !medicines.length) return 0;
    const userId = new Types.ObjectId(patientId.toString());
    const current = await this.medicationModel
      .find({ userId, active: true })
      .exec();
    let added = 0;
    for (const m of medicines) {
      const supplyDays = durationDays(m.duration) ?? 30;
      const known = current.find(
        (c) => c.name.trim().toLowerCase() === m.name.trim().toLowerCase(),
      );
      if (known) {
        known.suppliesRemainingDays = Math.max(
          known.suppliesRemainingDays,
          supplyDays,
        );
        await known.save();
        continue;
      }
      const scheduleTimes = doseTimes(m.frequency);
      const doc = await this.medicationModel.create({
        userId,
        name: m.name,
        dosage: m.dosage || 'As prescribed',
        frequency: m.frequency,
        scheduleTimes,
        refillThresholdDays: REFILL_DAYS,
        suppliesRemainingDays: supplyDays,
        active: true,
      });
      current.push(doc);
      added += 1;
      // Not awaited: with the reminder queue down the medicine is still on the list.
      if (scheduleTimes.length)
        void this.reminders
          .scheduleMedicationReminders({
            id: doc.id,
            userId: userId.toString(),
            name: doc.name,
            dosage: doc.dosage,
            scheduleTimes,
          })
          .catch((err: unknown) =>
            this.logger.warn(`Dose reminders for ${doc.id}: ${String(err)}`),
          );
    }
    return added;
  }
}
