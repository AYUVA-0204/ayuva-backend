import { deflateSync } from 'node:zlib';
import { Types } from 'mongoose';
import { Perm } from '../rbac/partner-permissions';
import {
  MAX_KEY_FRAMES,
  PartnerKeyFramesService,
} from './partner-key-frames.service';

const chunk = (type: string, body: Buffer) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body, Buffer.alloc(4)]);
};
const png = () => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.from([0, 1, 2, 3]))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
};
const file = (buffer: Buffer) => ({ buffer }) as Express.Multer.File;
const exec = <T>(v: T) => ({ exec: () => Promise.resolve(v) });

function build(perms: Perm[], modifiedCount = 1) {
  const patientId = new Types.ObjectId();
  const noteModel = { updateOne: jest.fn(() => exec({ modifiedCount })) };
  const admissionModel = { updateOne: jest.fn(() => exec({ modifiedCount })) };
  const noteId = new Types.ObjectId().toString();
  const notes = {
    create: jest.fn().mockResolvedValue({ id: noteId }),
    loadReadable: jest.fn(),
  };
  const patients = {
    assertLinked: jest
      .fn()
      .mockResolvedValue({ _id: patientId, id: patientId.toString() }),
  };
  const storage = {
    upload: jest.fn().mockResolvedValue('ref-1'),
    remove: jest.fn().mockResolvedValue(undefined),
    read: jest.fn().mockResolvedValue(png()),
  };
  const service = new PartnerKeyFramesService(
    noteModel as never,
    admissionModel as never,
    notes as never,
    patients as never,
    storage as never,
    { record: jest.fn() } as never,
  );
  const actor = {
    userId: new Types.ObjectId().toString(),
    permissions: perms,
    provider: { _id: new Types.ObjectId(), id: 'p1' },
    member: { fullName: 'Dr Rao' },
  } as never;
  return {
    service,
    actor,
    patientId,
    noteId,
    noteModel,
    admissionModel,
    notes,
    patients,
    storage,
  };
}

describe('PartnerKeyFramesService', () => {
  const add = (b: ReturnType<typeof build>, over: object = {}) =>
    b.service.add(b.actor, file(png()), {
      patientId: b.patientId.toString(),
      place: 'note',
      ...over,
    });

  it('starts a draft note when none is chosen, and only writes to the author’s own draft of that patient', async () => {
    const b = build([Perm.CLINICAL_WRITE]);
    const saved = await add(b, { caption: '  Axial, image 12 ' });
    expect(b.notes.create).toHaveBeenCalledTimes(1);
    expect(saved).toMatchObject({
      place: 'note',
      id: b.noteId,
      frame: { caption: 'Axial, image 12' },
    });
    expect(JSON.stringify(saved)).not.toContain('ref-1');
    const [match] = b.noteModel.updateOne.mock.calls[0] as unknown as [
      Record<string, unknown>,
    ];
    expect(match).toMatchObject({
      patientId: b.patientId,
      status: 'draft',
      [`keyFrames.${MAX_KEY_FRAMES - 1}`]: { $exists: false },
    });
    expect(match).toHaveProperty('authorUserId');
  });

  it('removes the stored picture when the note or stay takes no more', async () => {
    const b = build([Perm.CLINICAL_WRITE], 0);
    await expect(
      add(b, { id: new Types.ObjectId().toString() }),
    ).rejects.toThrow('already holds');
    expect(b.storage.remove).toHaveBeenCalledWith('ref-1');
  });

  it('keeps notes for doctors and stays for ward staff', async () => {
    const ward = build([Perm.WARDS_MANAGE]);
    await expect(add(ward)).rejects.toThrow('role');
    const doctor = build([Perm.CLINICAL_WRITE]);
    const stay = { place: 'admission', id: new Types.ObjectId().toString() };
    await expect(add(doctor, stay)).rejects.toThrow('role');
    await add(ward, stay);
    expect(ward.admissionModel.updateOne).toHaveBeenCalledTimes(1);
  });

  it('refuses anything but a PNG, and patients of other organisations', async () => {
    const b = build([Perm.CLINICAL_WRITE]);
    await expect(
      b.service.add(b.actor, file(Buffer.from('<svg/>')), {
        patientId: b.patientId.toString(),
        place: 'note',
      }),
    ).rejects.toThrow('PNG');
    b.patients.assertLinked.mockRejectedValue(new Error('Patient not found'));
    await expect(add(b)).rejects.toThrow('Patient not found');
    expect(b.storage.upload).not.toHaveBeenCalled();
  });

  it('shows a picture only through a note the person may read', async () => {
    const b = build([Perm.PATIENTS_VIEW]);
    b.notes.loadReadable.mockRejectedValue(new Error('Note not found'));
    await expect(b.service.list(b.actor, 'note', b.noteId)).rejects.toThrow(
      'Note not found',
    );
    await expect(
      b.service.list(b.actor, 'admission', b.noteId),
    ).rejects.toThrow('role');
  });
});
