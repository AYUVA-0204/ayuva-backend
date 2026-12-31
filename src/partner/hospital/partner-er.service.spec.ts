import { Types } from 'mongoose';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import { Perm } from '../rbac/partner-permissions';
import { PartnerDocumentsService } from '../documents/partner-documents.service';
import type { ErVisitDocument } from './schemas/er-visit.schema';
import { PartnerErService } from './partner-er.service';

const actorWith = (...permissions: Perm[]) =>
  ({
    userId: new Types.ObjectId().toString(),
    provider: { _id: new Types.ObjectId(), id: 'p1', name: 'Orange Hospital' },
    member: { _id: new Types.ObjectId(), fullName: 'Asha Rao' },
    permissions,
  }) as unknown as PartnerActor;
const nurse = actorWith(Perm.ER_MANAGE, Perm.ER_TRIAGE);
const desk = actorWith(Perm.ER_MANAGE);

const visitOf = (over: object = {}) =>
  ({
    id: 'v1',
    erNo: 'ER-20261231-001',
    arrivedAt: new Date('2026-12-31T04:00:00Z'),
    arrivalMode: 'police',
    patientName: 'Ravi Shah',
    unidentified: false,
    age: 40,
    ageApprox: true,
    gender: 'male',
    complaint: 'Road traffic accident',
    status: 'triaged',
    triage: [],
    mlc: { isMlc: false },
    save: jest.fn(),
    set: jest.fn(),
    ...over,
  }) as unknown as ErVisitDocument;

const setup = (visit: ErVisitDocument) => {
  const audit = { record: jest.fn() };
  const er = Object.assign(
    Object.create(PartnerErService.prototype) as object,
    {
      audit,
      live: { publish: jest.fn() },
      notifier: { emit: jest.fn() },
      documents: Object.assign(
        Object.create(PartnerDocumentsService.prototype) as object,
        { brand: () => Promise.resolve({}) },
      ),
      load: () => Promise.resolve(visit),
    },
  ) as unknown as PartnerErService;
  return { er, audit };
};

describe('medico-legal details', () => {
  const recorded = {
    isMlc: true,
    mlcNo: 'MLC-7',
    policeStation: 'Indiranagar',
    injuries: 'Laceration 4 cm, left forehead',
  };

  it('keeps what an edit leaves out, and clears only what is sent empty', async () => {
    const { er } = setup(visitOf({ mlc: recorded }));
    const v = await er.updatePatient(nurse, 'v1', {
      mlc: { isMlc: true, ddNo: '14A', mlcNo: '' },
    });
    expect(v.mlc).toMatchObject({
      policeStation: 'Indiranagar',
      injuries: 'Laceration 4 cm, left forehead',
      ddNo: '14A',
      mlcNo: null,
    });
  });

  it('lets only clinical staff write the injuries', async () => {
    const { er } = setup(visitOf({ mlc: recorded }));
    await expect(
      er.updatePatient(desk, 'v1', { mlc: { isMlc: true, injuries: 'None' } }),
    ).rejects.toThrow('A nurse or doctor records the injuries');
    // The desk can still add the police details, sending the injuries back unchanged.
    const v = await er.updatePatient(desk, 'v1', {
      mlc: {
        isMlc: true,
        constable: 'HC 2214',
        injuries: recorded.injuries,
      },
    });
    expect(v.mlc.constable).toBe('HC 2214');
  });
});

describe('Glasgow Coma Scale', () => {
  it('totals the three responses, whatever total was typed', async () => {
    const { er } = setup(visitOf());
    const v = await er.triage(nurse, 'v1', {
      level: 1,
      vitals: { gcs: 15, gcsE: 2, gcsV: 2, gcsM: 4 },
    });
    expect(v.vitals).toMatchObject({ gcs: 8 });
    expect(v.triage[0].suggestedLevel).toBe(1);
  });
});

describe('emergency print-outs', () => {
  const triage = [
    {
      at: new Date('2026-12-31T04:05:00Z'),
      level: 2,
      vitals: { hr: 118, sbp: 88, dbp: 60, gcs: 13, gcsE: 3, gcsV: 4, gcsM: 6 },
      reasons: [],
      byName: 'Asha Rao',
    },
  ];

  it('prints the police letter with the case details and records who printed it', async () => {
    const { er, audit } = setup(
      visitOf({
        triage,
        mlc: {
          isMlc: true,
          mlcNo: 'MLC-7',
          policeStation: 'Indiranagar',
          constable: 'HC 2214',
          ddNo: '14A',
          injuries: 'Laceration 4 cm',
        },
      }),
    );
    const { buffer } = await er.mlcLetter(nurse, 'v1');
    const text = buffer.toString('latin1');
    for (const words of [
      'Indiranagar',
      'MLC-7',
      'HC 2214',
      '14A',
      'Laceration 4 cm',
      'about 40 years, male',
      'E3 V4 M6',
    ])
      expect(text).toContain(words);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          change: 'mlc_letter_printed',
        }) as unknown,
      }),
    );
  });

  it('refuses the police letter for a case that is not medico-legal', async () => {
    const { er } = setup(visitOf());
    await expect(er.mlcLetter(nurse, 'v1')).rejects.toThrow(
      'not marked as a medico-legal case',
    );
  });

  it('prints a transfer summary once the patient is referred, not before', async () => {
    const open = setup(visitOf({ triage }));
    await expect(open.er.summaryPdf(nurse, 'v1')).rejects.toThrow(
      'no transfer or discharge',
    );
    const { er } = setup(
      visitOf({
        triage,
        disposition: {
          type: 'referred',
          at: new Date('2026-12-31T06:00:00Z'),
          referredTo: 'City Neuro Centre',
          note: 'IV fluids 1 L, needs CT',
        },
      }),
    );
    const text = (await er.summaryPdf(nurse, 'v1')).buffer.toString('latin1');
    expect(text).toContain('City Neuro Centre');
    expect(text).toContain('IV fluids 1 L, needs CT');
    expect(text).toContain('Pulse 118/min');
  });
});
