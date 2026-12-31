import { Types } from 'mongoose';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import { PartnerDeskService } from '../clinical/partner-desk.service';
import {
  PartnerSafetyService,
  statedAllergies,
} from '../clinical/partner-safety.service';
import { PartnerErService } from './partner-er.service';
import {
  PartnerWardsService,
  assertDischargeAfterAdmission,
} from './partner-wards.service';

const actor = {
  userId: new Types.ObjectId().toString(),
  provider: { _id: new Types.ObjectId(), id: 'p1', name: 'Orange Hospital' },
  member: {
    _id: new Types.ObjectId(),
    userId: new Types.ObjectId(),
    fullName: 'Asha Rao',
  },
  permissions: [],
} as unknown as PartnerActor;

/** A Mongoose query that resolves to `value` whichever way it's narrowed. */
const query = (value: unknown) => {
  const q = {
    select: () => q,
    sort: () => q,
    lean: () => q,
    exec: () => Promise.resolve(value),
    then: (ok: (v: unknown) => unknown) => Promise.resolve(value).then(ok),
  };
  return q;
};

/** A service with only the collaborators a test touches. */
const make = <T>(service: { prototype: object }, deps: object): T =>
  Object.assign(Object.create(service.prototype) as object, deps) as T;

describe('PartnerDeskService.ensureRecord', () => {
  const setup = (known: { _id: Types.ObjectId; fullName: string }[]) => {
    const userModel = {
      find: () => query(known),
      create: jest.fn((doc: { _id: Types.ObjectId }) =>
        Promise.resolve({ ...doc, id: doc._id.toString() }),
      ),
    };
    const profileModel = { create: jest.fn() };
    const intakeModel = {
      find: () => query(known.map((k) => ({ patientId: k._id }))),
      create: jest.fn(),
    };
    const desk = make<PartnerDeskService>(PartnerDeskService, {
      userModel,
      profileModel,
      intakeModel,
      audit: { record: jest.fn() },
      nextHospitalNo: () => Promise.resolve('OH-000001'),
    });
    return { desk, userModel, profileModel, intakeModel };
  };

  it('reuses the record with the same name and phone', async () => {
    const _id = new Types.ObjectId();
    const t = setup([{ _id, fullName: 'Sharath Kumar' }]);
    expect(
      await t.desk.ensureRecord(actor, {
        fullName: ' sharath  kumar ',
        phone: '+919876543210',
      }),
    ).toEqual({ patientId: _id, created: false });
    expect(t.userModel.create).not.toHaveBeenCalled();
  });

  it('keeps relatives who share a phone apart', async () => {
    const t = setup([{ _id: new Types.ObjectId(), fullName: 'Sharath Kumar' }]);
    const r = await t.desk.ensureRecord(actor, {
      fullName: 'Meena Kumar',
      phone: '+919876543210',
    });
    expect(r.created).toBe(true);
    expect(t.intakeModel.create).toHaveBeenCalledTimes(1);
  });

  it('writes no profile until both age and sex are known', async () => {
    const t = setup([]);
    await t.desk.ensureRecord(actor, { fullName: 'Ravi', age: 40 });
    expect(t.profileModel.create).not.toHaveBeenCalled();
    await t.desk.ensureRecord(actor, {
      fullName: 'Ravi',
      age: 40,
      gender: 'male',
    });
    expect(t.profileModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ age: 40, gender: 'male' }),
    );
  });
});

describe('allergies told at the desk', () => {
  it.each([
    ['Penicillin, sulfa; Penicillin', ['Penicillin', 'sulfa']],
    ['NKDA', []],
    ['none', []],
    ['No known drug allergies', []],
    ['', []],
  ])('%p gives %p', (text, stated) => {
    expect(statedAllergies(text)).toEqual(stated);
  });

  it('adds only the ones not on the list yet', async () => {
    const safety = make<PartnerSafetyService>(PartnerSafetyService, {
      allergyModel: { find: () => query([{ substance: 'penicillin' }]) },
    });
    const add = jest
      .spyOn(safety, 'addAllergy')
      .mockResolvedValue(undefined as never);
    const patientId = new Types.ObjectId();
    await safety.recordStatedAllergies(actor, patientId, 'Penicillin, Sulfa');
    expect(add.mock.calls).toEqual([
      [actor, patientId.toString(), { substance: 'Sulfa' }],
    ]);
  });
});

describe('expected discharge', () => {
  // 10:00 on 13 November in India.
  const admitted = new Date('2026-11-13T04:30:00Z');
  it('takes the admission day and later, by the hospital calendar', () => {
    for (const day of ['2026-11-13', '2026-11-14'])
      expect(() =>
        assertDischargeAfterAdmission(new Date(day), admitted),
      ).not.toThrow();
  });
  it('refuses a day before the admission', () => {
    expect(() =>
      assertDischargeAfterAdmission(new Date('2026-11-12'), admitted),
    ).toThrow("Expected discharge can't be before the admission date");
  });
});

describe('admitting a walk-in', () => {
  const setup = (over: object = {}) => {
    const patientId = new Types.ObjectId();
    const bedId = new Types.ObjectId();
    const ward = {
      _id: new Types.ObjectId(),
      name: 'General',
      beds: [{ _id: bedId, label: 'G-1' }],
    };
    const stop = new Error('stop after the record is written');
    const create = jest.fn().mockRejectedValue(stop);
    const deps = {
      desk: {
        ensureRecord: jest.fn().mockResolvedValue({ patientId, created: true }),
      },
      safety: { recordStatedAllergies: jest.fn() },
      er: { forAdmission: jest.fn() },
      admissionModel: { exists: jest.fn().mockResolvedValue(null), create },
      loadWard: () => Promise.resolve(ward),
      assertWardAdmits: () => undefined,
      claimBed: () => Promise.resolve(ward),
      releaseBed: jest.fn(),
      newNumber: () => Promise.resolve('IPD-1'),
      stayBed: () => ({}),
      ...over,
    };
    const wards = make<PartnerWardsService>(PartnerWardsService, deps);
    const admit = (dto: object) =>
      wards.admit(actor, {
        wardId: ward._id.toString(),
        bedId: bedId.toString(),
        patientName: 'Sharath',
        ...dto,
      });
    return { ...deps, admit, create, patientId, stop };
  };

  it('links the stay to a patient record and carries the allergies over', async () => {
    const t = setup();
    await expect(t.admit({ allergies: 'Penicillin' })).rejects.toBe(t.stop);
    expect(t.safety.recordStatedAllergies).toHaveBeenCalledWith(
      actor,
      t.patientId,
      'Penicillin',
    );
    expect(t.create).toHaveBeenCalledWith(
      expect.objectContaining({ patientId: t.patientId }),
    );
    expect(t.releaseBed).toHaveBeenCalled();
  });

  it("doesn't admit a known patient twice, and frees the bed", async () => {
    const t = setup({
      desk: {
        ensureRecord: () =>
          Promise.resolve({ patientId: new Types.ObjectId(), created: false }),
      },
      admissionModel: { exists: () => Promise.resolve({ _id: 1 }) },
    });
    await expect(t.admit({})).rejects.toThrow('already admitted');
    expect(t.releaseBed).toHaveBeenCalled();
  });

  it('waits for a name before giving an unknown emergency patient a record', async () => {
    const t = setup({
      er: { forAdmission: () => Promise.resolve({ unidentified: true }) },
    });
    await expect(t.admit({ erVisitId: 'x' })).rejects.toBe(t.stop);
    expect(t.desk.ensureRecord).not.toHaveBeenCalled();
  });
});

describe('identifying an emergency patient', () => {
  it('gives them a record, on the visit and on the stay they were admitted to', async () => {
    const patientId = new Types.ObjectId();
    const visit = {
      unidentified: true,
      patientName: 'Unknown male',
      age: 40,
      ageApprox: true,
      gender: 'male',
      patientId: undefined,
      disposition: { admissionId: new Types.ObjectId() },
      set(k: string, v: unknown) {
        Object.assign(this, { [k]: v });
      },
      save: jest.fn(),
    };
    const stay = {
      patientName: 'Unknown male',
      patientId: undefined,
      allergies: 'Penicillin',
      save: jest.fn(),
    };
    const ensureRecord = jest.fn().mockResolvedValue({ patientId });
    const recordStatedAllergies = jest.fn();
    const er = make<PartnerErService>(PartnerErService, {
      desk: { ensureRecord },
      safety: { recordStatedAllergies },
      admissionModel: { findOne: () => query(stay) },
      load: () => Promise.resolve(visit),
      record: jest.fn(),
      toResponse: () => null,
    });
    await er.updatePatient(actor, 'v1', { patientName: 'Ravi Shah' });
    // The guessed age stays off the record.
    expect(ensureRecord).toHaveBeenCalledWith(actor, {
      fullName: 'Ravi Shah',
      phone: undefined,
      age: undefined,
      gender: 'male',
    });
    expect(visit).toMatchObject({ patientId, unidentified: false });
    expect(stay).toMatchObject({ patientId, patientName: 'Ravi Shah' });
    expect(recordStatedAllergies).toHaveBeenCalledWith(
      actor,
      patientId,
      'Penicillin',
    );
  });
});
