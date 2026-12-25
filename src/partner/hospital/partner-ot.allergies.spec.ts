import { Types } from 'mongoose';
import { listed } from '../clinical/partner-safety.service';
import { PartnerOtService } from './partner-ot.service';

const ACTOR = { userId: 'u1', provider: { _id: new Types.ObjectId() } };
const CONFIRMED = { id: 'n1', recordedByName: 'Nurse Meera', at: null };

const found = (value: unknown) => {
  const q = {
    select: () => q,
    sort: () => q,
    lean: () => q,
    exec: () => Promise.resolve(value),
  };
  return { findOne: () => q };
};

/** What the theatre wall is told about a patient's allergies. */
async function theatreView(opts: {
  /** Typed at admission for someone without an Ayuva account. */
  desk?: string;
  patientReported?: string[];
  recorded?: string[];
  confirmed?: boolean;
}) {
  const linked = opts.desk === undefined;
  const now = new Date();
  const otCase = {
    id: 'c1',
    roomId: new Types.ObjectId(),
    start: now,
    end: now,
    surgeon: { name: 'Dr Rao' },
    assistants: [],
    stageLog: [],
    _id: new Types.ObjectId(),
    admissionId: new Types.ObjectId(),
    ...(linked && { patientId: new Types.ObjectId() }),
  };
  const service = new PartnerOtService(
    {} as never,
    found(otCase) as never,
    {} as never,
    found({ allergies: opts.desk }) as never,
    {} as never,
    {} as never,
    found(null) as never,
    found({ bloodGroup: '' }) as never,
    {
      alertsFor: () =>
        Promise.resolve({
          patientReported: opts.patientReported ?? [],
          recorded: (opts.recorded ?? []).map((substance) => ({ substance })),
          noKnownAllergies: opts.confirmed ? CONFIRMED : null,
        }),
    } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { forCases: () => Promise.resolve(new Map()) } as never,
  );
  const { allergies, noKnownAllergies, bloodGroup } = await service.get(
    ACTOR as never,
    new Types.ObjectId().toString(),
  );
  return { allergies, noKnownAllergies, bloodGroup };
}

describe('Allergies on the theatre wall', () => {
  it('doesn’t claim there are none when nobody has asked', async () => {
    expect(await theatreView({})).toEqual({
      allergies: [],
      noKnownAllergies: null,
      bloodGroup: null,
    });
  });

  it('says there are none once a clinician has confirmed it, and who did', async () => {
    expect(await theatreView({ confirmed: true })).toMatchObject({
      allergies: [],
      noKnownAllergies: { recordedByName: 'Nurse Meera' },
    });
  });

  it('puts a listed allergy above an earlier "none"', async () => {
    expect(
      await theatreView({
        patientReported: ['Latex'],
        recorded: ['Penicillin', 'Latex'],
        confirmed: true,
      }),
    ).toMatchObject({
      allergies: ['Latex', 'Penicillin'],
      noKnownAllergies: null,
    });
  });

  it.each([
    ['Penicillin, latex; None', ['Penicillin', 'latex']],
    ['NKDA', []],
    ['No known allergies', []],
  ])('reads the desk’s "%s"', async (desk, allergies) => {
    expect(await theatreView({ desk })).toMatchObject({
      allergies,
      noKnownAllergies: null,
    });
  });
});

describe('listed', () => {
  it.each([
    'None',
    'none known',
    'nil',
    'NKA',
    'N/A',
    '-',
    'No allergies.',
    'No known drug allergies',
    ' ',
  ])('leaves out "%s"', (text) => expect(listed([text])).toEqual([]));

  // Anything that could name a substance stays.
  it.each(['Nonoxynol', 'Nickel', 'No penicillin', 'None except nuts'])(
    'keeps "%s"',
    (text) => expect(listed([text])).toEqual([text]),
  );
});
