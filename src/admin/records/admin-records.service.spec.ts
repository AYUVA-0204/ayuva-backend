import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { AdminRecordsService } from './admin-records.service';
import { MedicalRecordType } from '../../core/records/schemas/medical-record.schema';

/** A query result usable with any chain of select/sort/limit/lean before exec(). */
function query(result: unknown) {
  const q: Record<string, jest.Mock> = {
    exec: jest.fn().mockResolvedValue(result),
  };
  for (const m of ['select', 'sort', 'limit', 'lean']) q[m] = jest.fn(() => q);
  return q;
}

const ADMIN = new Types.ObjectId().toString();
const consent = (given: boolean) => ({
  healthDataProcessingAccepted: given,
  version: '2026-01-01',
  acceptedAt: new Date(),
});

function build({ consented = true, textRead = true } = {}) {
  const record = {
    _id: new Types.ObjectId(),
    id: '',
    patientId: new Types.ObjectId(),
    type: MedicalRecordType.PRESCRIPTION,
    originalFileName: 'IMG_2201.pdf',
    fileRef: 'records/x/y.pdf',
    status: 'uploaded',
    tags: [],
    patientUploaded: true,
    save: jest.fn().mockResolvedValue(undefined),
  };
  record.id = record._id.toString();
  const recordModel = {
    findById: jest.fn((id: string) => query(id === record.id ? record : null)),
  };
  const user = { fullName: 'Priya Admin', consent: consent(consented) };
  const userModel = {
    findById: jest.fn(() => query(user)),
    find: jest.fn(() => query([])),
  };
  const accessLogModel = {
    create: jest.fn().mockResolvedValue({ id: 'view-1' }),
    exists: jest.fn().mockResolvedValue(null),
    find: jest.fn(() => query([])),
  };
  const grantModel = { find: jest.fn(() => query([])) };
  const interpretationModel = { findOne: jest.fn(() => query(null)) };
  const records = {
    download: jest.fn().mockResolvedValue({
      buffer: Buffer.from('pdf'),
      mimeType: 'application/pdf',
    }),
    reread: jest.fn().mockResolvedValue({ textRead, changed: ['type'] }),
  };
  const interpreter = {
    analyse: jest.fn().mockResolvedValue({ aiStatus: 'interpreted' }),
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new AdminRecordsService(
    recordModel as any,
    userModel as any,
    accessLogModel as any,
    grantModel as any,
    interpretationModel as any,
    records as any,
    interpreter as any,
    audit as any,
  );
  return { service, record, accessLogModel, records, interpreter, audit };
}

describe('AdminRecordsService', () => {
  describe('opening a document', () => {
    it('logs who, what and why before the document opens', async () => {
      const { service, record, accessLogModel, audit } = build();
      const opened = await service.view(record.id, ADMIN, 'Ticket SUP-12');
      expect(opened.viewId).toBe('view-1');
      expect(accessLogModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: record.patientId,
          action: 'viewed',
          viewerName: 'Priya Admin',
          purpose: 'Ticket SUP-12',
        }),
      );
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'record_view',
          targetId: record.id,
          metadata: { reason: 'Ticket SUP-12' },
        }),
      );
    });

    it('refuses a record with no consent token, and logs the attempt', async () => {
      const { service, record, accessLogModel, audit } = build({
        consented: false,
      });
      await expect(
        service.view(record.id, ADMIN, 'Ticket SUP-12'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(accessLogModel.create).not.toHaveBeenCalled();
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'record_access_blocked' }),
      );
    });

    it('gives the file only to a view this admin logged a few minutes ago', async () => {
      const { service, record, accessLogModel, records } = build();
      const viewId = new Types.ObjectId().toString();
      await expect(
        service.file(record.id, viewId, ADMIN),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        service.file(record.id, undefined, ADMIN),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(records.download).not.toHaveBeenCalled();

      accessLogModel.exists.mockResolvedValue({ _id: viewId });
      const { mimeType } = await service.file(record.id, viewId, ADMIN);
      expect(mimeType).toBe('application/pdf');
      const [filter] = accessLogModel.exists.mock.calls.at(-1)!;
      expect(filter).toMatchObject({
        _id: viewId,
        grantId: `admin:${record.id}`,
      });
      expect(String(filter.viewerUserId)).toBe(ADMIN);
      expect(Date.now() - filter.occurredAt.$gte.getTime()).toBeGreaterThan(
        9 * 60_000,
      );
    });

    it('says so when the server no longer has the file', async () => {
      const { service, record, accessLogModel, records } = build();
      accessLogModel.exists.mockResolvedValue({ _id: 'x' });
      records.download.mockRejectedValue(
        Object.assign(new Error('no such file'), { code: 'ENOENT' }),
      );
      await expect(
        service.file(record.id, new Types.ObjectId().toString(), ADMIN),
      ).rejects.toThrow(/no longer has this file/);
    });
  });

  describe('reading a document again', () => {
    it('refreshes the details and the explanation', async () => {
      const { service, record, interpreter } = build();
      const { reread } = await service.reprocess(record.id, ADMIN);
      expect(reread).toEqual({ textRead: true, changed: ['type'] });
      expect(record.status).toBe('interpreted');
      expect(record.save).toHaveBeenCalled();
      expect(interpreter.analyse).toHaveBeenCalledWith(
        record.patientId.toString(),
        { recordId: record.id },
        true,
      );
    });

    it('marks a photo for review: there is no text to read', async () => {
      const { service, record, interpreter } = build({ textRead: false });
      await service.reprocess(record.id, ADMIN);
      expect(record.status).toBe('needs_review');
      expect(interpreter.analyse).not.toHaveBeenCalled();
    });

    it('keeps the details when the explanation is on hold', async () => {
      const { service, record, interpreter, audit } = build();
      interpreter.analyse.mockRejectedValue(new Error('paused'));
      await expect(service.reprocess(record.id, ADMIN)).resolves.toBeDefined();
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: {
            reason: 'Document read again',
            textRead: true,
            changed: ['type'],
            explained: false,
          },
        }),
      );
    });
  });

  it('files a wrongly tagged document under the right type, once', async () => {
    const { service, record, audit } = build();
    await service.changeType(record.id, MedicalRecordType.BILL, ADMIN);
    await service.changeType(record.id, MedicalRecordType.BILL, ADMIN);
    expect(record.type).toBe('bill');
    expect(record.save).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledTimes(1);
  });

  it('has no document for an unknown id', async () => {
    const { service } = build();
    await expect(
      service.view(new Types.ObjectId().toString(), ADMIN, 'Ticket SUP-12'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
