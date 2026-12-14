import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import { SaveOrderSetDto } from './dto/vault.dto';
import { OrderSet, OrderSetDocument } from './schemas/order-set.schema';

export const ORDER_SET_LIMIT = 200;

/**
 * Order sets (Rx protocols) in the Doctor's Vault. Private to the login that
 * made them, like vault notes. Applying one only fills the doctor's draft: the
 * prescription still goes through the usual coded-diagnosis, safety and
 * signing checks.
 */
@Injectable()
export class PartnerOrderSetsService {
  constructor(
    @InjectModel(OrderSet.name)
    private readonly model: Model<OrderSetDocument>,
  ) {}

  async list(actor: PartnerActor) {
    const rows = await this.model
      .find({ ownerUserId: this.owner(actor) })
      .sort({ name: 1 })
      .limit(ORDER_SET_LIMIT)
      .exec();
    return rows.map((r) => this.view(r));
  }

  async create(actor: PartnerActor, dto: SaveOrderSetDto) {
    const owner = this.owner(actor);
    const count = await this.model.countDocuments({ ownerUserId: owner });
    if (count >= ORDER_SET_LIMIT)
      throw new BadRequestException(
        `The vault holds up to ${ORDER_SET_LIMIT} order sets`,
      );
    await this.assertFreeName(owner, dto.name);
    const r = await this.model.create({
      ownerUserId: owner,
      ...this.fields(dto),
    });
    return this.view(r);
  }

  async update(actor: PartnerActor, id: string, dto: SaveOrderSetDto) {
    const r = await this.own(actor, id);
    await this.assertFreeName(r.ownerUserId, dto.name, r._id);
    r.set(this.fields(dto));
    await r.save();
    return this.view(r);
  }

  async remove(actor: PartnerActor, id: string) {
    const r = await this.own(actor, id);
    await r.deleteOne();
    return { id, removed: true };
  }

  private fields(dto: SaveOrderSetDto) {
    const investigations = [
      ...new Set(
        (dto.investigations ?? []).map((t) => t.trim()).filter(Boolean),
      ),
    ];
    const medicines = dto.medicines ?? [];
    const diagnoses = dto.diagnoses ?? [];
    const advice = dto.advice?.trim() ?? '';
    if (
      !diagnoses.length &&
      !medicines.length &&
      !investigations.length &&
      !advice
    )
      throw new BadRequestException(
        'An order set needs a diagnosis, a medicine, an investigation or advice',
      );
    return {
      name: dto.name.trim(),
      diagnoses: diagnoses.map((d) => ({
        icd11: d.icd11.trim(),
        snomed: d.snomed?.trim() ?? '',
        display: d.display.trim(),
      })),
      medicines: medicines.map((m) => ({
        medicine: m.medicine.trim(),
        form: m.form ?? '',
        strength: m.strength ?? '',
        dose: m.dose ?? '',
        frequency: m.frequency,
        duration: m.duration,
        route: m.route ?? '',
        instructions: m.instructions ?? '',
        quantity: m.quantity ?? '',
        refills: m.refills ?? 0,
      })),
      investigations,
      advice,
    };
  }

  private async assertFreeName(
    owner: Types.ObjectId,
    name: string,
    except?: Types.ObjectId,
  ) {
    const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const clash = await this.model.exists({
      ownerUserId: owner,
      name: new RegExp(`^${escaped}$`, 'i'),
      ...(except && { _id: { $ne: except } }),
    });
    if (clash)
      throw new ConflictException(
        `You already have an order set called "${name.trim()}"`,
      );
  }

  private async own(actor: PartnerActor, id: string) {
    if (!Types.ObjectId.isValid(id))
      throw new NotFoundException('Order set not found');
    const r = await this.model
      .findOne({ _id: id, ownerUserId: this.owner(actor) })
      .exec();
    if (!r) throw new NotFoundException('Order set not found');
    return r;
  }

  private owner(actor: PartnerActor) {
    return new Types.ObjectId(actor.userId);
  }

  private view(r: OrderSetDocument) {
    return {
      id: r.id as string,
      name: r.name,
      diagnoses: r.diagnoses.map((d) => ({
        icd11: d.icd11,
        snomed: d.snomed,
        display: d.display,
      })),
      medicines: r.medicines.map((m) => ({
        medicine: m.medicine,
        form: m.form,
        strength: m.strength,
        dose: m.dose,
        frequency: m.frequency,
        duration: m.duration,
        route: m.route,
        instructions: m.instructions,
        quantity: m.quantity,
        refills: m.refills,
      })),
      investigations: r.investigations,
      advice: r.advice,
      updatedAt: r.updatedAt?.toISOString() ?? null,
    };
  }
}
