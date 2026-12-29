import { model } from 'mongoose';
import { PartnerOtService } from './partner-ot.service';
import { OtCaseSchema } from './schemas/ot.schema';

/** A real case document behind the service, so subdocuments behave as they do live. */
function theatre() {
  const c = new (model('OtFluidsSpecCase', OtCaseSchema))({ caseNo: 'OT-1' });
  c.save = jest.fn().mockResolvedValue(c);
  const service = Object.create(PartnerOtService.prototype) as PartnerOtService;
  Object.assign(service, {
    load: () => Promise.resolve(c),
    record: () => Promise.resolve(),
    caseContext: () => Promise.resolve({}),
    toResponse: () => c.get('intraOp') as object,
  });
  const actor = { member: { fullName: 'Nurse Meera' } } as never;
  return (dto: object) => service.intraOp(actor, 'c', dto) as Promise<unknown>;
}

describe('Fluids on the theatre wall', () => {
  it('adds each amount to the one before', async () => {
    const log = theatre();
    await log({ eblDeltaMl: 250 });
    await log({ eblDeltaMl: 100 });
    expect(await log({ eblDeltaMl: -50 })).toMatchObject({ eblMl: 300 });
  });

  it('keeps the other totals and the surgical count', async () => {
    const log = theatre();
    await log({ eblDeltaMl: 250 });
    await log({ ivFluidDeltaMl: 1250 });
    await log({ surgicalCountVerified: true });
    expect(await log({ urineDeltaMl: 175 })).toMatchObject({
      eblMl: 250,
      ivFluidMl: 1250,
      urineOutputMl: 175,
      surgicalCount: { byName: 'Nurse Meera' },
    });
    expect(await log({ surgicalCountVerified: false })).toMatchObject({
      eblMl: 250,
    });
  });

  it('never goes below zero', async () => {
    const log = theatre();
    await log({ eblDeltaMl: 30 });
    expect(await log({ eblDeltaMl: -50 })).toMatchObject({ eblMl: 0 });
  });
});
