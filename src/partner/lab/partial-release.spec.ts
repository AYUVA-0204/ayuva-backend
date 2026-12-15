import { BadRequestException } from '@nestjs/common';
import { Types } from 'mongoose';
import { PartnerLabResultsService } from './partner-lab-results.service';
import { LabOrderStatus } from './schemas/lab-order.schema';

const test = (name: string, ...values: string[]) => ({
  name,
  values: values.map((value, i) => ({ name: `${name} ${i}`, value })),
});

function setup(tests: ReturnType<typeof test>[], imaging = false) {
  const order = {
    _id: new Types.ObjectId(),
    patientId: new Types.ObjectId(),
    orderNo: 'LAB-1',
    status: LabOrderStatus.PROCESSING,
    items: [],
    statusHistory: [] as { note?: string }[],
    save: jest.fn().mockResolvedValue(undefined),
  };
  const result = {
    status: 'draft',
    tests,
    checks: [],
    partialReleases: [] as unknown[],
    imagingReport: imaging
      ? { findings: 'Normal study', impression: '' }
      : undefined,
    toObject() {
      return { tests, partialReleases: this.partialReleases };
    },
    save: jest.fn().mockResolvedValue(undefined),
  };
  const documents = {
    labReportPdf: jest.fn().mockReturnValue(Buffer.from('%PDF-')),
    brand: jest.fn().mockResolvedValue(undefined),
    deliverToVault: jest.fn().mockResolvedValue({ _id: new Types.ObjectId() }),
  };
  const nil = null as never;
  const service = new PartnerLabResultsService(
    { findOne: () => Promise.resolve(result) } as never,
    nil,
    nil,
    { load: () => Promise.resolve(order) } as never,
    nil,
    nil,
    documents as never,
    nil,
    nil,
    { record: jest.fn().mockResolvedValue(undefined) } as never,
    nil,
    { publish: jest.fn() } as never,
    nil,
    nil,
    nil,
  );
  jest
    .spyOn(service as unknown as { qcHold: () => Promise<null> }, 'qcHold')
    .mockResolvedValue(null);
  const actor = {
    userId: '64b000000000000000000001',
    provider: { _id: new Types.ObjectId(), id: 'p', name: 'City Diagnostics' },
    member: { fullName: 'Dr Path', rxPad: {} },
  } as never;
  return { service, actor, order, result, documents };
}

describe('Release Partial Report', () => {
  it('sends only the finished tests, names the rest, and keeps the order open', async () => {
    const s = setup([test('CBC', '13.2', '7000'), test('Culture', '')]);
    await s.service.releasePartial(s.actor, 'x', {});
    const [, part, , , , , opts] = s.documents.labReportPdf.mock.calls[0] as [
      unknown,
      { tests: { name: string }[] },
      ...unknown[],
    ];
    expect(part.tests.map((t) => t.name)).toEqual(['CBC']);
    expect(opts).toEqual({ pendingTests: ['Culture'] });
    expect(s.order.status).toBe(LabOrderStatus.PROCESSING);
    expect(s.result.status).toBe('draft');
    expect(s.result.partialReleases).toHaveLength(1);
    const sent = s.documents.deliverToVault.mock.calls[0]?.[0] as {
      notification: { title: string; lockScreenText: string };
    };
    expect(sent.notification.title).toBe('Part of your test report is ready');
    expect(sent.notification.lockScreenText).toBe(
      'A new document is in your vault',
    );
  });

  it.each([
    ['nothing finished', [test('CBC', '13.2', ''), test('Culture', '')]],
    ['everything finished', [test('CBC', '13.2'), test('LFT', '40')]],
  ])('refuses when %s', async (_why, tests) => {
    const s = setup(tests);
    await expect(
      s.service.releasePartial(s.actor, 'x', {}),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(s.documents.deliverToVault).not.toHaveBeenCalled();
  });

  it('refuses a scan report', async () => {
    const s = setup([test('CBC', '13.2'), test('Culture', '')], true);
    await expect(
      s.service.releasePartial(s.actor, 'x', {}),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
