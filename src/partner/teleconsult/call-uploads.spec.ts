import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import {
  MAX_CALL_UPLOADS,
  PartnerTeleconsultService,
} from './partner-teleconsult.service';

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
const file = (buffer: Buffer) => ({ buffer }) as Express.Multer.File;

function setup(existing = 0, role: string | null = 'patient') {
  const call = {
    _id: new Types.ObjectId(),
    patientId: new Types.ObjectId(),
    uploads: Array.from({ length: existing }, () => ({})),
  };
  const pushed: unknown[] = [];
  const callModel = {
    findById: () => ({ select: () => ({ exec: () => Promise.resolve(call) }) }),
    updateOne: (_q: unknown, u: { $push: { uploads: unknown } }) => ({
      exec: () => {
        pushed.push(u.$push.uploads);
        return Promise.resolve({ modifiedCount: 1 });
      },
    }),
  };
  const storage = { upload: jest.fn().mockResolvedValue('records/x/y.jpg') };
  const nil = null as never;
  const service = new PartnerTeleconsultService(
    callModel as never,
    nil,
    nil,
    nil,
    nil,
    nil,
    nil,
    nil,
    nil,
    nil,
    nil,
    nil,
    storage as never,
    nil,
  );
  jest
    .spyOn(service, 'admit')
    .mockResolvedValue(
      role
        ? { callId: call._id.toString(), role: role as never, name: 'P' }
        : null,
    );
  return { service, storage, pushed };
}

describe('photos and files sent during a call', () => {
  it('takes a JPEG from the patient and stores it with the call', async () => {
    const { service, storage, pushed } = setup();
    await expect(service.receiveUpload('t', file(jpeg))).resolves.toMatchObject(
      {
        kind: 'photo',
      },
    );
    expect(storage.upload).toHaveBeenCalledTimes(1);
    expect(pushed[0]).toMatchObject({
      mimeType: 'image/jpeg',
      byRole: 'patient',
    });
  });

  it("refuses an ended call and the doctor's own token", async () => {
    await expect(
      setup(0, null).service.receiveUpload('t', file(jpeg)),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      setup(0, 'doctor').service.receiveUpload('t', file(jpeg)),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses anything that is not a photo or a PDF, whatever it is called', async () => {
    const { service, storage } = setup();
    await expect(
      service.receiveUpload('t', file(Buffer.from('MZ\x90\x00 not an image'))),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.receiveUpload('t', file(Buffer.from('hello'))),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.upload).not.toHaveBeenCalled();
  });

  it('stops at the per-call limit', async () => {
    await expect(
      setup(MAX_CALL_UPLOADS).service.receiveUpload('t', file(jpeg)),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
