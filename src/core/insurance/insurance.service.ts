import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { StorageService } from '../../storage/storage.service';
import { SaveInsuranceDto } from './insurance.dto';
import {
  PatientInsurance,
  PatientInsuranceDocument,
} from './patient-insurance.schema';

/** "My Insurance" in the patient's app. Hospitals treating them read it at admission and for claims. */
@Injectable()
export class InsuranceService {
  constructor(
    @InjectModel(PatientInsurance.name)
    private readonly model: Model<PatientInsuranceDocument>,
    private readonly storage: StorageService,
  ) {}

  async get(userId: string | Types.ObjectId) {
    const i = await this.model
      .findOne({ userId: new Types.ObjectId(userId.toString()) })
      .exec();
    return (
      i && {
        insurer: i.insurer,
        tpa: i.tpa ?? '',
        policyNumber: i.policyNumber,
        memberId: i.memberId ?? '',
        hasCard: !!i.cardRef,
      }
    );
  }

  async save(userId: string, dto: SaveInsuranceDto) {
    await this.model
      .updateOne(
        { userId: new Types.ObjectId(userId) },
        { $set: dto },
        { upsert: true },
      )
      .exec();
    return this.get(userId);
  }

  async saveCard(userId: string, file: Express.Multer.File | undefined) {
    if (!file || !['image/jpeg', 'image/png'].includes(file.mimetype))
      throw new BadRequestException('Choose a photo of the card');
    const i = await this.model
      .findOne({ userId: new Types.ObjectId(userId) })
      .exec();
    if (!i)
      throw new BadRequestException('Save the insurer and policy number first');
    const old = i.cardRef;
    i.cardRef = await this.storage.upload(
      file.buffer,
      'insurance-card',
      userId,
    );
    i.cardMime = file.mimetype;
    await i.save();
    if (old) await this.storage.remove(old).catch(() => undefined);
    return this.get(userId);
  }

  async remove(userId: string) {
    const i = await this.model
      .findOneAndDelete({ userId: new Types.ObjectId(userId) })
      .exec();
    if (i?.cardRef) await this.storage.remove(i.cardRef).catch(() => undefined);
    return { removed: !!i };
  }

  /** The card photo, for the insurer's packet and the patient's own screen. */
  async card(userId: string | Types.ObjectId) {
    const i = await this.model
      .findOne({ userId: new Types.ObjectId(userId.toString()) })
      .exec();
    if (!i?.cardRef) return null;
    return {
      buffer: await this.storage.read(i.cardRef),
      mime: i.cardMime ?? 'image/jpeg',
    };
  }
}
