import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { Types, model } from 'mongoose';
import { SignOtConsentDto, SignOtPacDto } from './dto/ot.dto';
import { PartnerOtChartsService } from './partner-ot-charts.service';
import { OtCase, OtCaseSchema } from './schemas/ot.schema';

const CaseModel = model('OtChartsSpecCase', OtCaseSchema);
const id = () => new Types.ObjectId();
const T = { at: new Date(), byName: 'Nurse' };
/** The smallest file that reads as a 1 × 1 JPEG. */
const JPEG = {
  buffer: Buffer.from([
    0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01,
    0x01, 0x11, 0x00, 0xff, 0xd9,
  ]),
  size: 17,
} as never;
const PAC = {
  asa: 2,
  mallampati: 1,
  npoVerified: true,
  noKnownAllergies: true,
  fitness: 'fit',
  anaesthetistName: 'Dr Iyer',
};

/** A real case document, never saved, behind stubs that remember what they were asked. */
function theatre(
  o: Partial<OtCase> = {},
  { allergies = [] as string[], admitted = true } = {},
) {
  const c = new CaseModel({
    providerId: id(),
    caseNo: 'OT-1',
    roomId: id(),
    roomName: 'OT 1',
    start: new Date(),
    end: new Date(),
    patientName: 'Manoj Tiwari',
    procedure: 'Total knee replacement',
    side: 'left',
    surgeon: { name: 'Dr Rao' },
    status: 'pre_op',
    ...o,
  });
  const save = jest.fn().mockResolvedValue(c);
  c.save = save;
  const audit: Record<string, unknown>[] = [];
  const ward = jest.fn().mockResolvedValue(undefined);
  const service = new PartnerOtChartsService(
    { exists: () => Promise.resolve(admitted ? {} : null) } as never,
    {
      load: () => Promise.resolve(c),
      view: () => Promise.resolve({ allergies }),
      record: (...a: unknown[]) => audit.push(a[4] as never),
    } as never,
    {
      signForCase: () => Promise.resolve({ _id: id(), decidedAt: new Date() }),
    } as never,
    {} as never,
    { upload: () => Promise.resolve('records/x.jpg') } as never,
    { recordVitals: ward } as never,
  );
  const actor = { member: { fullName: 'Nurse Meera' } } as never;
  return { c, save, audit, ward, service, actor };
}

describe('pre-anaesthesia check', () => {
  it('ticks the check and the fasting it verified', async () => {
    const t = theatre();
    await t.service.signPac(t.actor, 'c', PAC, JPEG);
    expect(t.c.preOp.anaesthesiaCheck?.byName).toBe('Nurse Meera');
    expect(t.c.preOp.fasting).toBeTruthy();
    expect(t.c.pacs[0]).toMatchObject({ asa: 2, allergies: [] });
  });

  it('leaves fasting open when it wasn’t verified yet', async () => {
    const t = theatre();
    await t.service.signPac(t.actor, 'c', { ...PAC, npoVerified: false }, JPEG);
    expect(t.c.preOp.anaesthesiaCheck).toBeTruthy();
    expect(t.c.preOp.fasting).toBeFalsy();
  });

  it('takes the tick away from someone found unfit, and keeps the earlier check', async () => {
    const t = theatre({ preOp: { anaesthesiaCheck: T, fasting: T } });
    await t.service.signPac(t.actor, 'c', PAC, JPEG);
    await t.service.signPac(t.actor, 'c', { ...PAC, fitness: 'not_fit' }, JPEG);
    expect(t.c.preOp.anaesthesiaCheck).toBeFalsy();
    expect(t.c.pacs.map((p) => p.fitness)).toEqual(['fit', 'not_fit']);
  });

  it.each([
    [{ noKnownAllergies: false }, 'List the allergies'],
    [{ allergies: ['Latex'] }, 'List the allergies'],
    [{ allergies: ['none'], noKnownAllergies: false }, 'List the allergies'],
  ])('needs a clear answer about allergies: %j', async (patch, message) => {
    const t = theatre();
    await expect(
      t.service.signPac(t.actor, 'c', { ...PAC, ...patch }, JPEG),
    ).rejects.toThrow(message);
    expect(t.save).not.toHaveBeenCalled();
  });

  it('needs the signature', async () => {
    const t = theatre();
    await expect(
      t.service.signPac(t.actor, 'c', PAC, undefined),
    ).rejects.toThrow("Add the anaesthetist's signature");
  });
});

describe('site marking', () => {
  const mark = (marks: number[], side = 'left') => ({
    template: 'body-front',
    marks,
    side,
    markedByName: 'Dr Rao',
  });

  it('refuses a mark on the other side, and ticks the right one', async () => {
    const t = theatre();
    await expect(
      t.service.markSite(t.actor, 'c', mark([150, 350])),
    ).rejects.toThrow('booked for the left, but the marks are on the right');
    expect(t.c.preOp.siteMarked).toBeFalsy();
    await t.service.markSite(t.actor, 'c', mark([250, 350]));
    expect(t.c.preOp.siteMarked).toBeTruthy();
    expect(t.c.siteMark).toMatchObject({ side: 'left', marks: [250, 350] });
  });

  it('refuses when the booked side changed while the form was open', async () => {
    const t = theatre();
    await expect(
      t.service.markSite(t.actor, 'c', mark([150, 350], 'right')),
    ).rejects.toThrow('was changed while the form was open');
  });
});

describe('surgical consent', () => {
  const form = {
    procedure: 'Total knee replacement',
    side: 'left',
    risks: ['Bleeding'],
    signerName: 'Manoj Tiwari',
    relationship: 'self',
    surgeonName: 'Dr Rao',
  };

  it('ticks the checklist, once', async () => {
    const t = theatre();
    await t.service.signConsent(t.actor, 'c', form, JPEG, JPEG);
    expect(t.c.preOp.consent).toBeTruthy();
    expect(t.c.consentForm).toMatchObject({ surgeonName: 'Dr Rao' });
    await expect(
      t.service.signConsent(t.actor, 'c', form, JPEG, JPEG),
    ).rejects.toThrow('already has a signed consent form');
  });

  it('refuses a sheet for another operation than the one booked now', async () => {
    const t = theatre();
    await expect(
      t.service.signConsent(
        t.actor,
        'c',
        { ...form, side: 'right' },
        JPEG,
        JPEG,
      ),
    ).rejects.toThrow('was changed while the form was open');
  });

  it('is closed once the patient is in theatre', async () => {
    const t = theatre({ status: 'in_theatre' as never });
    await expect(
      t.service.signConsent(t.actor, 'c', form, JPEG, JPEG),
    ).rejects.toThrow('closed once the patient is in theatre');
  });
});

describe('antibiotic log', () => {
  const hoursAgo = (h: number) =>
    new Date(Date.now() - h * 3_600_000).toISOString();

  it('ticks the checklist with the first dose, also in theatre', async () => {
    const t = theatre({ status: 'in_theatre' as never });
    await t.service.logAntibiotic(t.actor, 'c', {
      name: 'Cefazolin',
      redoseHours: 4,
    });
    const early = hoursAgo(1);
    await t.service.logAntibiotic(t.actor, 'c', {
      name: 'Metronidazole',
      at: early,
    });
    expect(t.c.antibiotics.map((d) => d.name)).toEqual([
      'Metronidazole',
      'Cefazolin',
    ]);
    expect(t.c.preOp.antibiotic?.at.toISOString()).toBe(early);
  });

  it('stops at a recorded allergy until someone confirms it, on record', async () => {
    const t = theatre({}, { allergies: ['Penicillin'] });
    const dose = { name: 'Co-amoxiclav' };
    await expect(t.service.logAntibiotic(t.actor, 'c', dose)).rejects.toThrow(
      /^ALLERGY: .*allergic to Penicillin/,
    );
    expect(t.c.antibiotics).toHaveLength(0);
    await t.service.logAntibiotic(t.actor, 'c', {
      ...dose,
      allergyConfirmed: true,
    });
    expect(t.c.antibiotics).toHaveLength(1);
    expect(t.audit[0]).toMatchObject({
      allergyConfirmed: expect.stringContaining('Penicillin') as string,
    });
  });

  it('unticks when the only dose was a mistake', async () => {
    const t = theatre();
    await t.service.logAntibiotic(t.actor, 'c', { name: 'Cefazolin' });
    await t.service.removeAntibiotic(
      t.actor,
      'c',
      t.c.antibiotics[0]._id.toString(),
    );
    expect(t.c.antibiotics).toHaveLength(0);
    expect(t.c.preOp.antibiotic).toBeFalsy();
    expect(t.audit.at(-1)).toMatchObject({
      change: 'antibiotic_removed',
      name: 'Cefazolin',
    });
  });

  it.each([-1, 30])('refuses a time %s hours ago', async (h) => {
    const t = theatre();
    await expect(
      t.service.logAntibiotic(t.actor, 'c', {
        name: 'Cefazolin',
        at: hoursAgo(h),
      }),
    ).rejects.toThrow();
  });
});

describe('vitals on the wall', () => {
  it('goes on the case, and on the ward chart of an inpatient', async () => {
    const t = theatre({ admissionId: id(), status: 'in_theatre' as never });
    const readings = { hr: 72, systolic: 110, diastolic: 70 };
    await t.service.logVitals(t.actor, 'c', readings);
    expect(t.c.vitals[0]).toMatchObject({ ...readings, byName: 'Nurse Meera' });
    expect(t.ward).toHaveBeenCalledWith(
      t.actor,
      t.c.admissionId!.toString(),
      readings,
    );
  });

  it('leaves the ward chart of a discharged patient alone', async () => {
    const t = theatre({ admissionId: id() }, { admitted: false });
    await t.service.logVitals(t.actor, 'c', { hr: 72 });
    expect(t.ward).not.toHaveBeenCalled();
    expect(t.c.vitals).toHaveLength(1);
  });

  it.each([
    [{}, 'at least one reading'],
    [{ systolic: 120 }, 'both blood pressure numbers'],
    [{ systolic: 70, diastolic: 110 }, 'must be higher'],
  ])('refuses %j', async (readings, message) => {
    const t = theatre();
    await expect(t.service.logVitals(t.actor, 'c', readings)).rejects.toThrow(
      message,
    );
  });
});

describe('forms sent with a signature', () => {
  it('reads one risk, or several, as a list', () => {
    const base = {
      procedure: 'TKR',
      side: 'left',
      signerName: 'Manoj',
      relationship: 'self',
      surgeonName: 'Dr Rao',
    };
    const one = plainToInstance(SignOtConsentDto, {
      ...base,
      risks: 'Bleeding',
    });
    expect(one.risks).toEqual(['Bleeding']);
    expect(validateSync(one)).toEqual([]);
    expect(
      validateSync(plainToInstance(SignOtConsentDto, base)).map(
        (e) => e.property,
      ),
    ).toEqual(['risks']);
  });

  it('reads "false" as no', () => {
    const dto = plainToInstance(SignOtPacDto, {
      asa: '3',
      mallampati: '2',
      npoVerified: 'false',
      allergies: 'Latex',
      fitness: 'precautions',
      anaesthetistName: 'Dr Iyer',
    });
    expect(validateSync(dto)).toEqual([]);
    expect(dto).toMatchObject({
      asa: 3,
      npoVerified: false,
      allergies: ['Latex'],
    });
  });
});
