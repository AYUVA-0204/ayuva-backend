import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { AuditLogService } from '../../audit-log/audit-log.service';
import { AuditAction } from '../../audit-log/schemas/audit-log.schema';
import { LiveBus } from '../../common/live/live-bus.service';
import { StorageService } from '../../storage/storage.service';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import { sniffMime } from '../vault/partner-vault.service';
import { SendOutTestDto } from './dto/lab.dto';
import { PartnerLabOrdersService } from './partner-lab-orders.service';
import { LabOrderDocument, LabOrderStatus } from './schemas/lab-order.schema';

/** What the other lab may send back: added to the end of the final report. */
const REPORT_TYPES: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};
export const MAX_OUTSOURCED_REPORT_BYTES = 15 * 1024 * 1024;

/**
 * Outsourced tests: a test on an order is marked as sent to another lab, and
 * the report that comes back is attached. Releasing the order's report adds
 * those reports after this lab's own pages.
 */
@Injectable()
export class PartnerLabOutsourceService {
  constructor(
    private readonly orders: PartnerLabOrdersService,
    private readonly storage: StorageService,
    private readonly audit: AuditLogService,
    private readonly live: LiveBus,
  ) {}

  async sendOut(
    actor: PartnerActor,
    orderId: string,
    testId: string,
    dto: SendOutTestDto,
  ) {
    const { order, item } = await this.item(actor, orderId, testId);
    if (item.outsourced?.receivedAt)
      throw new BadRequestException(
        'The report for this test has already come back',
      );
    const labName = dto.labName.trim();
    item.outsourced = {
      labName,
      reference: dto.reference?.trim() || undefined,
      sentAt: new Date(),
      sentByName: actor.member.fullName,
    };
    return this.save(actor, order, `${item.name} sent out to ${labName}`, {
      change: 'outsourced',
      test: item.code,
      lab: labName,
    });
  }

  /** Brings a test back in-house (before the other lab's report arrives). */
  async cancelSendOut(actor: PartnerActor, orderId: string, testId: string) {
    const { order, item } = await this.item(actor, orderId, testId);
    if (!item.outsourced) return this.orders.toResponse(order);
    if (item.outsourced.receivedAt)
      throw new BadRequestException(
        'The report for this test has already come back',
      );
    const lab = item.outsourced.labName;
    item.outsourced = undefined;
    return this.save(actor, order, `${item.name} no longer sent out (${lab})`, {
      change: 'outsourced_cancelled',
      test: item.code,
    });
  }

  async attachReport(
    actor: PartnerActor,
    orderId: string,
    testId: string,
    file?: Express.Multer.File,
  ) {
    const { order, item } = await this.item(actor, orderId, testId);
    if (!item.outsourced)
      throw new BadRequestException('Mark the test as sent out first');
    if (!file?.buffer?.length)
      throw new BadRequestException("Attach the other lab's report");
    const mime = sniffMime(file.buffer, '');
    const ext = mime ? REPORT_TYPES[mime] : undefined;
    if (!mime || !ext)
      throw new BadRequestException(
        "The other lab's report must be a PDF, JPEG or PNG",
      );
    const fileRef = await this.storage.upload(
      file.buffer,
      `outsourced-${item.code}.${ext}`,
      order.patientId.toString(),
    );
    item.outsourced = {
      ...item.outsourced,
      fileRef,
      fileMime: mime,
      receivedAt: new Date(),
      receivedByName: actor.member.fullName,
    };
    return this.save(
      actor,
      order,
      `${item.name}: report received from ${item.outsourced.labName}`,
      { change: 'outsourced_report', test: item.code },
    );
  }

  async readReport(actor: PartnerActor, orderId: string, testId: string) {
    const { item } = await this.item(actor, orderId, testId, false);
    if (!item.outsourced?.fileRef)
      throw new NotFoundException('No report from the other lab yet');
    return {
      buffer: await this.storage.read(item.outsourced.fileRef),
      mime: item.outsourced.fileMime ?? 'application/pdf',
    };
  }

  /** The other labs' reports, in test order, to add after this lab's own pages. */
  async externalParts(order: LabOrderDocument) {
    const parts: { buffer: Buffer; mime: string }[] = [];
    for (const i of order.items)
      if (i.outsourced?.fileRef)
        parts.push({
          buffer: await this.storage.read(i.outsourced.fileRef),
          mime: i.outsourced.fileMime ?? 'application/pdf',
        });
    return parts;
  }

  private async item(
    actor: PartnerActor,
    orderId: string,
    testId: string,
    mustBeOpen = true,
  ) {
    const order = await this.orders.load(actor, orderId);
    if (
      mustBeOpen &&
      [LabOrderStatus.DELIVERED, LabOrderStatus.CANCELLED].includes(
        order.status,
      )
    )
      throw new BadRequestException('This order is closed');
    const item = Types.ObjectId.isValid(testId)
      ? order.items.find((i) => i.testId.equals(testId))
      : undefined;
    if (!item) throw new NotFoundException('Test not on this order');
    return { order, item };
  }

  private async save(
    actor: PartnerActor,
    order: LabOrderDocument,
    note: string,
    metadata: Record<string, unknown>,
  ) {
    order.markModified('items');
    order.statusHistory.push({
      at: new Date(),
      status: order.status,
      byName: actor.member.fullName,
      note,
    });
    await order.save();
    await this.audit.record({
      actorId: actor.userId,
      action: AuditAction.PARTNER_LAB_ORDER_UPDATE,
      targetType: 'PartnerLabOrder',
      targetId: order.id,
      metadata: {
        providerId: actor.provider.id,
        patientId: order.patientId.toString(),
        label: order.orderNo,
        ...metadata,
      },
      ipAddress: actor.ip,
    });
    this.live.publish(actor.provider._id, 'lab');
    return this.orders.toResponse(order);
  }
}
