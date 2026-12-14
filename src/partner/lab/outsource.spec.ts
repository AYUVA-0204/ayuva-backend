import { BadRequestException } from '@nestjs/common';
import { Types } from 'mongoose';
import { PartnerLabOutsourceService } from './partner-lab-outsource.service';
import { LabOrderStatus } from './schemas/lab-order.schema';

const pdf = Buffer.from('%PDF-1.4\n%fake');

function setup(status = LabOrderStatus.PROCESSING) {
  const testId = new Types.ObjectId();
  const order = {
    id: 'o1',
    patientId: new Types.ObjectId(),
    orderNo: 'LAB-1',
    status,
    items: [
      {
        testId,
        code: 'VITD',
        name: 'Vitamin D',
        outsourced: undefined as unknown,
      },
      {
        testId: new Types.ObjectId(),
        code: 'CBC',
        name: 'CBC',
        outsourced: undefined,
      },
    ],
    statusHistory: [] as { note?: string }[],
    markModified: jest.fn(),
    save: jest.fn().mockResolvedValue(undefined),
  };
  const storage = {
    upload: jest.fn().mockResolvedValue('records/p/x.pdf'),
    read: jest.fn().mockResolvedValue(pdf),
  };
  const service = new PartnerLabOutsourceService(
    {
      load: () => Promise.resolve(order),
      toResponse: (o: unknown) => o,
    } as never,
    storage as never,
    { record: jest.fn().mockResolvedValue(undefined) } as never,
    { publish: jest.fn() } as never,
  );
  const actor = {
    userId: 'u',
    provider: { _id: new Types.ObjectId(), id: 'p' },
    member: { fullName: 'Tech One' },
  } as never;
  return { service, order, storage, actor, testId: testId.toString() };
}

describe('outsourced tests', () => {
  it('marks a test sent out, takes the other lab’s PDF, and hands it to the final report', async () => {
    const s = setup();
    await s.service.sendOut(s.actor, 'o1', s.testId, {
      labName: ' Metropolis ',
      reference: 'MX-77',
    });
    expect(s.order.items[0]!.outsourced).toMatchObject({
      labName: 'Metropolis',
      reference: 'MX-77',
    });
    await s.service.attachReport(s.actor, 'o1', s.testId, {
      buffer: pdf,
    } as Express.Multer.File);
    expect(s.order.items[0]!.outsourced).toMatchObject({
      fileRef: 'records/p/x.pdf',
      fileMime: 'application/pdf',
    });
    const parts = await s.service.externalParts(s.order as never);
    expect(parts).toEqual([{ buffer: pdf, mime: 'application/pdf' }]);
    // Once its report is back, it can't be "un-sent".
    await expect(
      s.service.cancelSendOut(s.actor, 'o1', s.testId),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a report before the test is sent out, a non-report file, and a closed order', async () => {
    const s = setup();
    await expect(
      s.service.attachReport(s.actor, 'o1', s.testId, { buffer: pdf } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    await s.service.sendOut(s.actor, 'o1', s.testId, { labName: 'Metropolis' });
    await expect(
      s.service.attachReport(s.actor, 'o1', s.testId, {
        buffer: Buffer.from('MZ binary'),
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    const closed = setup(LabOrderStatus.DELIVERED);
    await expect(
      closed.service.sendOut(closed.actor, 'o1', closed.testId, {
        labName: 'X Lab',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
