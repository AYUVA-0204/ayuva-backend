import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Types } from 'mongoose';
import { AuditAction } from '../../audit-log/schemas/audit-log.schema';
import { OtStageDto } from './dto/ot.dto';
import { PartnerOtService } from './partner-ot.service';

const REASON = 'Ruptured ectopic, BP 70/40, no relative reachable';
const ACTOR = {
  userId: 'u1',
  provider: { _id: new Types.ObjectId(), id: 'p1' },
  member: { fullName: 'Dr Anil Rao' },
};
const T = { at: new Date() };
const READY = { consent: T, siteMarked: T, anaesthesiaCheck: T, fasting: T };

/** A case at this stage, and what moving it saved and wrote to the audit trail. */
function theatre(status: string, preOp: object = {}, safety: object = {}) {
  const audit: { action: string; metadata: Record<string, unknown> }[] = [];
  const now = new Date();
  const c = {
    id: 'c1',
    caseNo: 'OT-2612-0007',
    roomId: new Types.ObjectId(),
    patientId: new Types.ObjectId(),
    start: now,
    end: now,
    side: 'left',
    anaesthesia: 'general',
    surgeon: { name: 'Dr Rao' },
    assistants: [],
    status,
    preOp,
    safety,
    times: {} as Record<string, Date>,
    stageLog: [] as Record<string, unknown>[],
    save: jest.fn(),
    markModified: () => undefined,
  };
  const service = Object.create(PartnerOtService.prototype) as PartnerOtService;
  Object.assign(service, {
    load: () => Promise.resolve(c),
    caseContext: () => Promise.resolve(undefined),
    audit: {
      record: (entry: (typeof audit)[number]) => {
        audit.push(entry);
        return Promise.resolve();
      },
    },
  });
  return {
    c,
    audit,
    move: (dto: Partial<OtStageDto>) =>
      service.stage(ACTOR as never, 'c1', {
        to: 'in_theatre',
        ...dto,
      } as OtStageDto),
    time: (field: string, at?: string) =>
      service.time(ACTOR as never, 'c1', { field, at } as never),
  };
}

describe('Wheels In', () => {
  it('is blocked while a check is missing, and says which', async () => {
    const t = theatre('pre_op', { anaesthesiaCheck: T, fasting: T });
    await expect(t.move({})).rejects.toThrow(
      'Not yet: Consent signed; Operative site marked',
    );
    expect(t.c.save).not.toHaveBeenCalled();
    expect(t.audit).toEqual([]);
  });

  it.each(['scheduled', 'pre_op'])(
    'goes ahead from %s on an emergency override, on record',
    async (from) => {
      const t = theatre(from, { siteMarked: T, fasting: T });
      const saved = await t.move({ overrideReason: REASON });
      expect(t.c.status).toBe('in_theatre');
      expect(t.c.times.wheeledIn).toBeInstanceOf(Date);
      expect(saved.stageLog).toEqual([
        expect.objectContaining({
          from,
          to: 'in_theatre',
          byName: 'Dr Anil Rao',
          note: REASON,
          overrode: ['Consent signed', 'Pre-anaesthesia check'],
        }),
      ]);
      expect(t.audit).toHaveLength(1);
      expect(t.audit[0]).toMatchObject({
        action: AuditAction.PARTNER_OT_OVERRIDE,
        actorId: 'u1',
        metadata: {
          label: `OT-2612-0007 without: Consent signed; Pre-anaesthesia check. Reason: ${REASON}`,
          missing: ['Consent signed', 'Pre-anaesthesia check'],
          reason: REASON,
          patientId: t.c.patientId.toString(),
        },
      });
    },
  );

  it('isn’t an override when nothing was missing after all', async () => {
    const t = theatre('pre_op', READY);
    const saved = await t.move({ overrideReason: REASON });
    expect(saved.stageLog).toEqual([
      expect.objectContaining({ to: 'in_theatre', note: null, overrode: null }),
    ]);
    expect(t.audit[0].action).toBe(AuditAction.PARTNER_OT_UPDATE);
  });

  it('can’t be used to skip a stage or the WHO checklist', async () => {
    await expect(
      theatre('completed').move({ overrideReason: REASON }),
    ).rejects.toThrow(/can't go from completed/);
    const inside = theatre('in_theatre', READY);
    await expect(
      inside.move({ to: 'recovery', overrideReason: REASON }),
    ).rejects.toThrow('Only Wheels In can be done on an emergency override');
    expect(inside.c.status).toBe('in_theatre');
  });

  it.each([
    ['', false],
    ['   emergency   ', false],
    [REASON, true],
    [undefined, true],
  ])('reason "%s" accepted: %s', async (overrideReason, ok) => {
    const errors = await validate(
      plainToInstance(OtStageDto, { to: 'in_theatre', overrideReason }),
    );
    expect(errors.length === 0).toBe(ok);
  });
});

describe('Theatre times', () => {
  it('can be corrected, keeping the earlier time in the audit trail', async () => {
    const t = theatre('in_theatre');
    const first = new Date(Date.now() - 60 * 60_000);
    t.c.times = { wheeledIn: first };
    const right = new Date(Date.now() - 45 * 60_000).toISOString();
    await t.time('wheeledIn', right);
    expect(t.c.times.wheeledIn.toISOString()).toBe(right);
    expect(t.audit[0].metadata).toMatchObject({
      change: 'time_wheeledIn',
      at: right,
      was: first.toISOString(),
    });
  });

  it('stay in order', async () => {
    const t = theatre('in_theatre', READY, { signIn: T, timeOut: T });
    t.c.times = { incision: new Date(Date.now() - 10 * 60_000) };
    await expect(
      t.time('closure', new Date(Date.now() - 20 * 60_000).toISOString()),
    ).rejects.toThrow("Closure can't be before incision");
  });
});
