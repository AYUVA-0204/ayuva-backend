import { BadRequestException, ConflictException } from '@nestjs/common';
import { AuditLogService } from '../../audit-log/audit-log.service';
import { ProviderDocument } from '../../core/providers/schemas/provider.schema';
import { PartnerActor } from '../rbac/partner-perm.guard';
import { OrgType } from '../rbac/partner-permissions';
import {
  PartnerDepartmentsService,
  departmentGroups,
  staffDepartment,
} from './partner-departments.service';

type Row = { department?: string };

/** One collection: the few Mongoose calls the service makes, on an array. */
function collection(...departments: (string | undefined)[]) {
  const rows: Row[] = departments.map((department) => ({ department }));
  return {
    rows,
    distinct: jest.fn(() => ({
      exec: () =>
        Promise.resolve([
          ...new Set(rows.map((r) => r.department).filter(Boolean)),
        ]),
    })),
    aggregate: jest.fn(() =>
      Promise.resolve(
        [...new Set(rows.map((r) => r.department))].map((_id) => ({
          _id: _id ?? null,
          people: rows.filter((r) => r.department === _id).length,
        })),
      ),
    ),
    countDocuments: jest.fn((f: Row) =>
      Promise.resolve(rows.filter((r) => r.department === f.department).length),
    ),
    updateMany: jest.fn(
      (
        f: { department: { $in: string[] } },
        u: { $set: { department: string } },
      ) => {
        const hit = rows.filter((r) =>
          f.department.$in.includes(r.department ?? ''),
        );
        for (const r of hit) r.department = u.$set.department;
        return Promise.resolve({ modifiedCount: hit.length });
      },
    ),
  };
}

function setup(
  own: string[],
  staff: (string | undefined)[] = [],
  wards: string[] = [],
  visits: string[] = [],
) {
  const members = collection(...staff);
  const ward = collection(...wards);
  const appointments = collection(...visits);
  const audit = { record: jest.fn() };
  const provider = {
    _id: 'p1',
    id: 'p1',
    departments: own,
    save: jest.fn(() => Promise.resolve()),
  };
  const args = [
    members,
    ward,
    appointments,
    ...Array.from({ length: 5 }, () => collection()),
    audit as unknown as AuditLogService,
  ];
  const service = new PartnerDepartmentsService(
    ...(args as unknown as ConstructorParameters<
      typeof PartnerDepartmentsService
    >),
  );
  const actor = { userId: 'u1', provider } as unknown as PartnerActor;
  const labels = () =>
    audit.record.mock.calls.map(
      ([entry]: [{ metadata: { label: string } }]) => entry.metadata.label,
    );
  return { service, actor, provider, members, ward, appointments, labels };
}

describe('PartnerDepartmentsService', () => {
  it('lists every name on the list or in use, and points out the old ones', async () => {
    const { service, actor } = setup(
      ['Cardiology', 'Emergency'],
      ['Cardiology', 'cardiologist', 'cardiologist', 'hr', undefined],
      [],
      ['day care'],
    );
    expect(await service.list(actor)).toEqual([
      {
        name: 'cardiologist',
        listed: false,
        people: 2,
        suggestion: 'Cardiology',
        untidy: true,
      },
      {
        name: 'Cardiology',
        listed: true,
        people: 1,
        suggestion: null,
        untidy: false,
      },
      {
        name: 'day care',
        listed: false,
        people: 0,
        suggestion: 'Day Care',
        untidy: true,
      },
      // Their own choice: a match is offered, nothing is asked of them.
      {
        name: 'Emergency',
        listed: true,
        people: 0,
        suggestion: 'Emergency & Trauma Medicine (Casualty / A&E)',
        untidy: false,
      },
      {
        name: 'hr',
        listed: false,
        people: 1,
        suggestion: 'Human Resources, Security & Support Services',
        untidy: true,
      },
    ]);
  });

  it('adds a custom name in title case, once', async () => {
    const { service, actor, provider, labels } = setup([]);
    expect(
      await service.add(actor, { name: ' pain &  palliative care ' }),
    ).toEqual({ name: 'Pain & Palliative Care', status: 'added' });
    expect(
      await service.add(actor, { name: 'PAIN AND PALLIATIVE CARE' }),
    ).toEqual({ name: 'Pain & Palliative Care', status: 'existing' });
    expect(provider.departments).toEqual(['Pain & Palliative Care']);
    expect(labels()).toEqual(['Department added: Pain & Palliative Care']);
  });

  it('picks the standard name instead of adding a second spelling', async () => {
    const { service, actor, provider } = setup([]);
    expect(await service.add(actor, { name: 'pediatrics' })).toEqual({
      name: 'Paediatrics',
      status: 'existing',
    });
    expect(provider.departments).toEqual(['Paediatrics']);
  });

  it('asks before adding a name that means a standard department', async () => {
    const { service, actor, provider } = setup([]);
    expect(await service.add(actor, { name: 'nicu' })).toEqual({
      name: 'Neonatology & NICU',
      status: 'similar',
    });
    expect(provider.departments).toEqual([]);
    expect(await service.add(actor, { name: 'nicu', separate: true })).toEqual({
      name: 'NICU',
      status: 'added',
    });
    expect(provider.departments).toEqual(['NICU']);
  });

  it('merges an old name everywhere, in every spelling', async () => {
    const t = setup(
      ['cardiologist', 'Neurology'],
      ['cardiologist', 'Cardiologist ', 'Neurology'],
      ['CARDIOLOGIST'],
      ['cardiologist', 'Cardiology'],
    );
    const left = await t.service.merge(t.actor, 'cardiologist', 'cardiology');
    expect(t.members.rows.map((r) => r.department)).toEqual([
      'Cardiology',
      'Cardiology',
      'Neurology',
    ]);
    expect(t.ward.rows[0].department).toBe('Cardiology');
    expect(t.appointments.rows.map((r) => r.department)).toEqual([
      'Cardiology',
      'Cardiology',
    ]);
    expect(t.provider.departments).toEqual(['Cardiology', 'Neurology']);
    expect(left.some((d) => d.untidy)).toBe(false);
    expect(t.labels()).toEqual([
      'Department renamed: cardiologist → Cardiology',
    ]);
    // A visit's "last changed" stays the visit's own.
    expect(t.appointments.updateMany.mock.calls[0]).toContainEqual({
      timestamps: false,
    });
  });

  it('corrects the capitals of a name without losing it', async () => {
    const t = setup(['day care'], ['day care']);
    await t.service.merge(t.actor, 'day care', 'Day Care');
    expect(t.members.rows[0].department).toBe('Day Care');
    expect(t.provider.departments).toEqual(['Day Care']);
  });

  it('says so when there is nothing to merge', async () => {
    const t = setup(['Cardiology']);
    await expect(
      t.service.merge(t.actor, 'gone', 'Cardiology'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(t.provider.save).not.toHaveBeenCalled();
  });

  it('keeps a department people work in, and removes an empty one', async () => {
    const t = setup(['Cardiology', 'ENT'], ['Cardiology'], ['Cardiology']);
    await expect(t.service.remove(t.actor, 'Cardiology')).rejects.toThrow(
      new ConflictException(
        'Cardiology still has 1 staff and 1 ward. Merge it into another department instead.',
      ),
    );
    await t.service.remove(t.actor, 'ENT');
    expect(t.provider.departments).toEqual(['Cardiology']);
  });
});

describe('staffDepartment', () => {
  const provider = (departments: string[]) => {
    const p = { departments, save: jest.fn(() => Promise.resolve()) };
    return { p, doc: p as unknown as ProviderDocument };
  };

  it('puts a standard department on the list when someone joins it', async () => {
    const { p, doc } = provider(['Pain Clinic']);
    expect(await staffDepartment(doc, 'cardiology')).toBe('Cardiology');
    expect(p.departments).toEqual(['Pain Clinic', 'Cardiology']);
    expect(p.save).toHaveBeenCalledTimes(1);
  });

  it("uses the organisation's own departments as they are", async () => {
    const { p, doc } = provider(['Pain Clinic']);
    expect(await staffDepartment(doc, 'pain clinic')).toBe('Pain Clinic');
    expect(p.save).not.toHaveBeenCalled();
  });

  it("keeps an earlier standard name on an organisation's list, and moves others to the new one", async () => {
    const has = provider(['ENT']);
    expect(await staffDepartment(has.doc, 'ent')).toBe('ENT');
    const hasNot = provider([]);
    expect(await staffDepartment(hasNot.doc, 'ENT')).toBe(
      'ENT (Otorhinolaryngology & Head-Neck Surgery)',
    );
  });

  it('refuses a name that was never added', async () => {
    const { p, doc } = provider([]);
    await expect(staffDepartment(doc, 'heart wing')).rejects.toThrow(
      "Heart Wing isn't one of your departments",
    );
    expect(p.departments).toEqual([]);
  });
});

it("offers a diagnostic centre only what it has of a hospital's departments", () => {
  const lab = departmentGroups(OrgType.DIAGNOSTIC).flatMap((g) => g.names);
  const hospital = departmentGroups(OrgType.HOSPITAL).flatMap((g) => g.names);
  expect(hospital).toHaveLength(105);
  expect(hospital).toEqual(expect.arrayContaining(lab));
  expect(lab).not.toContain('Cardiology');
});
