import { ConflictException } from '@nestjs/common';
import { Types } from 'mongoose';
import { AdminAiService } from './admin-ai.service';

const REVIEWER = { id: new Types.ObjectId().toString(), email: 'r@ayuva.test' };

function build(source: 'mock' | 'rules') {
  const interpretation = {
    id: new Types.ObjectId().toString(),
    recordId: new Types.ObjectId(),
    releaseStatus: 'held_for_review',
    save: jest.fn().mockResolvedValue(undefined),
    set: jest.fn(),
  };
  const log = {
    id: 'log1',
    _id: 'log1',
    userId: new Types.ObjectId(),
    service: 'reportInterpreter',
    source,
    flagged: true,
    input: {},
    outcome: { interpretationId: interpretation.id },
    set: jest.fn(),
    save: jest.fn().mockResolvedValue(undefined),
  };
  const list = { exec: jest.fn().mockResolvedValue([]) };
  const query = {
    sort: () => list,
    select: () => ({ lean: () => list }),
  };
  const logModel = {
    findOne: jest.fn().mockResolvedValue(log),
    find: jest.fn(() => query),
    updateMany: jest.fn().mockResolvedValue({}),
  };
  const notifications = {
    create: jest.fn().mockResolvedValue(undefined),
    notifyAdmins: jest.fn().mockResolvedValue(undefined),
  };
  const service = new AdminAiService(
    logModel as never,
    {
      findById: () => ({ exec: () => Promise.resolve(interpretation) }),
      find: () => query,
    } as never,
    { updateOne: jest.fn().mockResolvedValue({}) } as never,
    { record: jest.fn().mockResolvedValue(undefined) } as never,
    notifications as never,
  );
  return { service, interpretation, notifications, logModel };
}

const LOG_ID = new Types.ObjectId().toString();

describe('AdminAiService: report summaries', () => {
  it('releases one worked out from the patient’s document', async () => {
    const { service, interpretation, notifications } = build('rules');
    await service.approve(LOG_ID, undefined, REVIEWER);
    expect(interpretation.releaseStatus).toBe('released');
    expect(notifications.create).toHaveBeenCalled();
  });

  it.each(['approve', 'escalate'] as const)(
    'refuses to %s a sample from before AYUVA read the file',
    async (action) => {
      const { service, interpretation, notifications } = build('mock');
      await expect(
        service[action](LOG_ID, undefined, REVIEWER),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(interpretation.save).not.toHaveBeenCalled();
      expect(notifications.create).not.toHaveBeenCalled();
    },
  );

  it('leaves samples out of the review queue', async () => {
    const { service, logModel } = build('rules');
    await service.getEscalations();
    expect(logModel.find).toHaveBeenCalledWith({
      flagged: true,
      $nor: [{ service: 'reportInterpreter', source: 'mock' }],
    });
  });
});
