import { BadRequestException } from '@nestjs/common';
import { Types } from 'mongoose';
import { PartnerLabOrdersService } from './partner-lab-orders.service';
import { LabOrderStatus } from './schemas/lab-order.schema';

function setup(status: LabOrderStatus) {
  const order = {
    _id: new Types.ObjectId(),
    patientId: new Types.ObjectId(),
    status,
    statusHistory: [] as { note?: string; status: string }[],
    recollections: 0,
    sampleCollection: { type: 'lab', collectedAt: new Date() },
    toObject() {
      return { sampleCollection: this.sampleCollection };
    },
    markModified: jest.fn(),
    save: jest.fn().mockResolvedValue(undefined),
  };
  const notifications = { create: jest.fn().mockResolvedValue(undefined) };
  const live = { publish: jest.fn() };
  const nil = null as never;
  const service = new PartnerLabOrdersService(
    nil,
    nil,
    nil,
    nil,
    nil,
    nil,
    nil,
    nil,
    nil,
    notifications as never,
    nil,
    nil,
    nil,
    nil,
    live as never,
    nil,
  );
  jest.spyOn(service, 'load').mockResolvedValue(order as never);
  jest.spyOn(service, 'toResponse').mockReturnValue({} as never);
  jest
    .spyOn(service as unknown as { record: () => Promise<void> }, 'record')
    .mockResolvedValue(undefined);
  const actor = {
    provider: { _id: new Types.ObjectId(), name: 'City Diagnostics' },
    member: { fullName: 'Tech One' },
  } as never;
  return { service, order, notifications, actor };
}

describe('Schedule Re-Collection', () => {
  it('sends the order back to Ordered, keeps the reason, and tells the patient without naming the test', async () => {
    const { service, order, notifications, actor } = setup(
      LabOrderStatus.PROCESSING,
    );
    const r = await service.recollect(actor, 'x', {
      reason: 'Haemolysed sample',
      collectionType: 'home',
      notifyPatient: true,
    });
    expect(order.status).toBe(LabOrderStatus.ORDERED);
    expect(order.recollections).toBe(1);
    expect(order.sampleCollection).toMatchObject({ type: 'home' });
    expect(order.sampleCollection).not.toHaveProperty('collectedAt');
    expect(order.statusHistory[0]?.note).toContain('Haemolysed sample');
    const sent = notifications.create.mock.calls[0]?.[1] as {
      message: string;
      lockScreenText: string;
    };
    expect(sent.lockScreenText).toBe('Your lab sent you an update');
    expect(sent.message).not.toMatch(/haemolysed/i);
    expect(r.patientTold).toBe(true);
  });

  it('refuses a closed order and a time already gone', async () => {
    const closed = setup(LabOrderStatus.DELIVERED);
    await expect(
      closed.service.recollect(closed.actor, 'x', { reason: 'Clotted sample' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    const open = setup(LabOrderStatus.SAMPLE_COLLECTED);
    await expect(
      open.service.recollect(open.actor, 'x', {
        reason: 'Clotted sample',
        scheduledAt: '2020-01-01T10:00:00Z',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
