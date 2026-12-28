import { Types } from 'mongoose';
import { AppointmentStatus } from '../../core/appointments/schemas/appointment.schema';
import { PartnerDocumentsService } from '../documents/partner-documents.service';
import {
  OrgType,
  StaffRole,
  permissionsFor,
} from '../rbac/partner-permissions';
import { PartnerVisitsService } from './partner-visits.service';

const id = () => new Types.ObjectId();
const exec = (value: unknown) => ({ exec: () => Promise.resolve(value) });

/** One checked-in patient at a hospital, and the member at the nurse's station. */
function station(role: StaffRole) {
  const appointment = {
    id: 'a1',
    _id: id(),
    patientId: id(),
    status: AppointmentStatus.CONFIRMED,
    arrivedAt: new Date('2026-12-24T09:55:00Z'),
    assignedMemberId: id(),
    assignedName: 'Dr Rao',
    tokenNo: 5,
    save: () => Promise.resolve(),
  } as Record<string, unknown>;
  const told: { title: string; message: string }[] = [];
  const allergies: string[] = [];
  let saved: unknown = null;
  const alerts = jest.fn(() =>
    Promise.resolve({
      recorded: allergies.map((substance) => ({ substance })),
      patientReported: [],
      noKnownAllergies: null,
    }),
  );
  const service = new PartnerVisitsService(
    {} as never,
    {} as never,
    { findById: () => exec({ userId: id() }) } as never,
    {
      findOne: () => exec(saved),
      findOneAndReplace: (_: unknown, v: unknown) => exec((saved = v)),
    } as never,
    {} as never,
    { findOne: () => ({ sort: () => exec(null) }) } as never,
    {
      load: () => Promise.resolve({ appointment }),
      one: () => Promise.resolve({}),
    } as never,
    {
      assertLinked: () => Promise.resolve({ fullName: 'Asha Verma' }),
    } as never,
    { details: () => Promise.resolve({ age: 34, gender: 'female' }) } as never,
    {
      alerts,
      addAllergy: (_: unknown, __: unknown, a: { substance: string }) =>
        Promise.resolve(allergies.push(a.substance)),
      confirmNoKnownAllergies: () => Promise.resolve(),
    } as never,
    {} as never,
    new PartnerDocumentsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    ),
    {
      create: (_: string, n: { title: string; message: string }) =>
        Promise.resolve(told.push(n)),
    } as never,
    {} as never,
  );
  const actor = {
    userId: 'u1',
    member: { fullName: 'Meera Iyer' },
    provider: { _id: id(), name: 'City Hospital', locations: [] },
    permissions: permissionsFor(OrgType.HOSPITAL, role),
  } as never;
  return {
    appointment,
    told,
    allergies,
    alerts,
    save: (dto: object) => service.saveVitals(actor, 'a1', dto),
    read: () => service.vitals(actor, 'a1'),
    form: async () =>
      (await service.intakeFormPdf(actor, 'a1')).buffer.toString('latin1'),
  };
}

const READINGS = { weightKg: 62, heightCm: 160, systolic: 128, diastolic: 82 };

describe('Pre-consultation vitals', () => {
  it('sends an urgent patient to the doctor as urgent', async () => {
    const s = station(StaffRole.NURSE);
    const r = await s.save({
      ...READINGS,
      complaint: 'Chest pain since morning',
      priority: 'urgent',
    });
    expect(r).toMatchObject({
      priority: 'urgent',
      vitals: { bmi: 24.2, complaint: 'Chest pain since morning' },
    });
    expect(s.appointment).toMatchObject({ triagePriority: 'urgent' });
    expect(s.appointment.vitalsAt).toBeInstanceOf(Date);
    expect(s.told).toEqual([
      expect.objectContaining({ title: 'Urgent patient ready' }),
    ]);
  });

  it('tells the doctor once, and again only if the patient becomes urgent', async () => {
    const s = station(StaffRole.NURSE);
    await s.save({ ...READINGS, priority: 'normal' });
    await s.save({ ...READINGS, pulse: 88, priority: 'normal' });
    expect(s.told.map((t) => t.title)).toEqual(['Patient ready']);
    await s.save({ ...READINGS, priority: 'urgent' });
    await s.save({ ...READINGS, spo2: 97, priority: 'urgent' });
    expect(s.told.map((t) => t.title)).toEqual([
      'Patient ready',
      'Urgent patient ready',
    ]);
  });

  it('keeps the priority when a correction doesn’t mention it', async () => {
    const s = station(StaffRole.NURSE);
    await s.save({ ...READINGS, priority: 'urgent' });
    await s.save(READINGS);
    expect((await s.read()).priority).toBe('urgent');
  });

  it('lets the administrator chart vitals but not allergies', async () => {
    const s = station(StaffRole.ADMIN);
    await expect(
      s.save({ ...READINGS, newAllergies: ['Penicillin'] }),
    ).rejects.toThrow('Allergies are recorded by clinical staff');
    await expect(
      s.save({ ...READINGS, noKnownAllergies: true }),
    ).rejects.toThrow('Allergies are recorded by clinical staff');
    expect(s.appointment.vitalsAt).toBeUndefined();
    await s.save(READINGS);
    expect((await s.read()).vitals).toMatchObject({ weightKg: 62 });
  });

  it('prints the filled form, without allergies for the administrator', async () => {
    const nurse = station(StaffRole.NURSE);
    await nurse.save({
      ...READINGS,
      tempC: 38.2,
      complaint: 'Fever',
      priority: 'urgent',
      newAllergies: ['Penicillin'],
    });
    const form = await nurse.form();
    for (const text of [
      '(128/82 mmHg)',
      '(24.2 kg/m',
      '38.2 ',
      '100.8 ',
      '(Fever)',
      '(URGENT)',
      '(Penicillin)',
      '(Meera Iyer)',
    ])
      expect(form).toContain(text);

    const admin = station(StaffRole.ADMIN);
    admin.allergies.push('Penicillin');
    await admin.save(READINGS);
    const restricted = await admin.form();
    expect(restricted).toContain('(Restricted to clinical staff)');
    expect(restricted).not.toContain('Penicillin');
    expect(admin.alerts).not.toHaveBeenCalled();
  });

  it('prints a form to fill in by hand before vitals are taken', async () => {
    const form = await station(StaffRole.NURSE).form();
    expect(form).toContain('(____________ mmHg)');
    expect(form).toContain('Urgent)');
    expect(form).not.toContain('(Meera Iyer)');
  });
});
