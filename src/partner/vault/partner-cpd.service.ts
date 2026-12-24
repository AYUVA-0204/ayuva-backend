import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { PdfBuilder } from '../../common/pdf/simple-pdf';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import {
  SaveCaseLogDto,
  SaveCpdActivityDto,
  SaveCpdGoalDto,
} from './dto/cpd.dto';
import {
  CaseLogEntry,
  CaseLogEntryDocument,
  CpdActivity,
  CpdActivityDocument,
  CpdGoal,
  CpdGoalDocument,
} from './schemas/cpd.schema';

export const CPD_LIMITS = { activities: 1000, cases: 5000 };

/** The client's name for it: it must never read as accredited CME / CPD. */
export const READING_LOG = 'Personal Clinical Reading Log';
export const NOT_ACCREDITED =
  'Recorded by the doctor for their own use. It is not a CME or CPD certificate, and neither AYUVA nor a medical council (NMC, state council, GMC) has checked or accredited it.';

/**
 * Things that would identify a patient. The logbook is for the doctor's
 * portfolio, so it keeps an age band and the clinical facts only.
 */
const IDENTIFIERS: [RegExp, string][] = [
  [/[\w.+-]+@[\w-]+\.[\w.]+/, 'an email address'],
  [/(?:\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/, 'a phone number'],
  [/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/, 'an ID number'],
  [
    /\b(?:UHID|MRN|ABHA|IP\s?No|OP\s?No|Aadhaar|PAN)\b/i,
    'a hospital or ID number',
  ],
  [/\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/, 'a date (use the date field)'],
  [/\b(?:Mr|Mrs|Ms|Smt|Shri|Sri|Baby of|B\/o)\.?\s+[A-Z][a-z]+/, 'a name'],
];

/** Why a logbook text can't be saved, or null when it reads as de-identified. */
export function identifyingText(text: string): string | null {
  for (const [re, what] of IDENTIFIERS) if (re.test(text)) return what;
  return null;
}

const day = (iso: string) => {
  const d = new Date(`${iso}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()))
    throw new BadRequestException('Check the date');
  return d;
};
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const fmt = (d: Date) =>
  d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
const round = (n: number) => Math.round(n * 100) / 100;

const SETTING_LABEL: Record<string, string> = {
  opd: 'OPD',
  ipd: 'IPD',
  ot: 'OT',
  er: 'ER',
  icu: 'ICU',
  teleconsult: 'Teleconsult',
  other: 'Other',
};
const SEX_LABEL: Record<string, string> = {
  male: 'M',
  female: 'F',
  other: 'Other',
  not_stated: '—',
};

/**
 * The Personal Clinical Reading Log and the case logbook in the Doctor's Vault:
 * private to the login that made them, like the rest of the vault. The PDF
 * export is the doctor's own record to keep; it says it is not accredited.
 */
@Injectable()
export class PartnerCpdService {
  constructor(
    @InjectModel(CpdActivity.name)
    private readonly activityModel: Model<CpdActivityDocument>,
    @InjectModel(CaseLogEntry.name)
    private readonly caseModel: Model<CaseLogEntryDocument>,
    @InjectModel(CpdGoal.name)
    private readonly goalModel: Model<CpdGoalDocument>,
  ) {}

  /** Activities, the doctor's own goal and the hours recorded towards it. */
  async overview(actor: PartnerActor) {
    const owner = this.owner(actor);
    const [goal, activities, cases] = await Promise.all([
      this.goalModel.findOne({ ownerUserId: owner }).exec(),
      this.activityModel
        .find({ ownerUserId: owner })
        .sort({ date: -1 })
        .limit(CPD_LIMITS.activities)
        .exec(),
      this.caseModel.countDocuments({ ownerUserId: owner }),
    ]);
    return {
      goal: goal ? this.goalView(goal) : null,
      activities: activities.map((a) => this.activityView(a)),
      summary: this.summary(activities, goal),
      caseCount: cases,
    };
  }

  async setGoal(actor: PartnerActor, dto: SaveCpdGoalDto) {
    const cycleStart = day(dto.cycleStart);
    const cycleEnd = day(dto.cycleEnd);
    if (cycleEnd <= cycleStart)
      throw new BadRequestException('The cycle must end after it starts');
    const goal = await this.goalModel
      .findOneAndUpdate(
        { ownerUserId: this.owner(actor) },
        {
          $set: {
            targetCredits: dto.targetCredits,
            cycleStart,
            cycleEnd,
            council: dto.council?.trim() ?? '',
          },
        },
        { upsert: true, new: true },
      )
      .exec();
    return this.goalView(goal);
  }

  async addActivity(actor: PartnerActor, dto: SaveCpdActivityDto) {
    const owner = this.owner(actor);
    if (
      (await this.activityModel.countDocuments({ ownerUserId: owner })) >=
      CPD_LIMITS.activities
    )
      throw new BadRequestException(
        `The reading log holds up to ${CPD_LIMITS.activities} entries`,
      );
    const a = await this.activityModel.create({
      ownerUserId: owner,
      ...this.activityFields(dto),
    });
    return this.activityView(a);
  }

  async updateActivity(
    actor: PartnerActor,
    id: string,
    dto: SaveCpdActivityDto,
  ) {
    const a = await this.ownActivity(actor, id);
    a.set(this.activityFields(dto));
    await a.save();
    return this.activityView(a);
  }

  async removeActivity(actor: PartnerActor, id: string) {
    await (await this.ownActivity(actor, id)).deleteOne();
    return { id, removed: true };
  }

  async cases(actor: PartnerActor) {
    const rows = await this.caseModel
      .find({ ownerUserId: this.owner(actor) })
      .sort({ date: -1, createdAt: -1 })
      .limit(CPD_LIMITS.cases)
      .exec();
    return rows.map((c) => this.caseView(c));
  }

  async addCase(actor: PartnerActor, dto: SaveCaseLogDto) {
    const owner = this.owner(actor);
    if (
      (await this.caseModel.countDocuments({ ownerUserId: owner })) >=
      CPD_LIMITS.cases
    )
      throw new BadRequestException(
        `The logbook holds up to ${CPD_LIMITS.cases} cases`,
      );
    const c = await this.caseModel.create({
      ownerUserId: owner,
      ...this.caseFields(dto),
    });
    return this.caseView(c);
  }

  async updateCase(actor: PartnerActor, id: string, dto: SaveCaseLogDto) {
    const c = await this.ownCase(actor, id);
    c.set(this.caseFields(dto));
    await c.save();
    return this.caseView(c);
  }

  async removeCase(actor: PartnerActor, id: string) {
    await (await this.ownCase(actor, id)).deleteOne();
    return { id, removed: true };
  }

  /** The reading log (entries in the goal's period) and the de-identified case log, as one PDF. */
  async exportPdf(actor: PartnerActor) {
    const owner = this.owner(actor);
    const [goal, activities, cases] = await Promise.all([
      this.goalModel.findOne({ ownerUserId: owner }).exec(),
      this.activityModel.find({ ownerUserId: owner }).sort({ date: 1 }).exec(),
      this.caseModel.find({ ownerUserId: owner }).sort({ date: 1 }).exec(),
    ]);
    const inCycle = goal
      ? activities.filter(
          (a) => a.date >= goal.cycleStart && a.date <= goal.cycleEnd,
        )
      : activities;
    const summary = this.summary(activities, goal);
    const name = actor.member.fullName;
    const pdf = new PdfBuilder({ title: READING_LOG })
      .banner(
        `${READING_LOG} and case logbook`,
        name,
        goal ? `${fmt(goal.cycleStart)} – ${fmt(goal.cycleEnd)}` : undefined,
      )
      .keyValues(
        [
          ['Doctor', name],
          ['Registration no.', actor.member.registrationNumber || '—'],
          ['Note', goal?.council || '—'],
          [
            'Hours (own count)',
            goal
              ? `${summary.cycleCredits} of a goal of ${goal.targetCredits}`
              : `${summary.totalCredits} recorded`,
          ],
        ],
        2,
      )
      .text(NOT_ACCREDITED, { size: 9, gapAfter: 6 })
      .heading(
        goal ? 'Reading and learning in this period' : 'Reading and learning',
      );
    if (inCycle.length)
      pdf.table(
        [
          { header: 'Date', width: 0.16 },
          { header: 'Activity', width: 0.34 },
          { header: 'Organiser', width: 0.18 },
          { header: 'Certificate from', width: 0.2 },
          { header: 'Hours', width: 0.12, align: 'right' },
        ],
        inCycle.map((a) => [
          fmt(a.date),
          a.title,
          a.organiser || '—',
          a.accreditingBody || '—',
          a.credits ? String(round(a.credits)) : '—',
        ]),
      );
    else pdf.text('Nothing recorded yet.', { size: 10 });
    if (summary.byBody.length > 1) {
      pdf.heading('Hours by who gave the certificate (as entered)', 11);
      summary.byBody.forEach((b) =>
        pdf.text(`${b.body}: ${b.credits}`, { size: 10 }),
      );
    }
    pdf.heading('Case logbook (de-identified)');
    if (cases.length) {
      const bySetting = new Map<string, number>();
      cases.forEach((c) =>
        bySetting.set(c.setting, (bySetting.get(c.setting) ?? 0) + 1),
      );
      pdf.text(
        `${cases.length} case${cases.length === 1 ? '' : 's'}: ${[...bySetting]
          .map(([s, n]) => `${SETTING_LABEL[s] ?? s} ${n}`)
          .join(' · ')}`,
        { size: 10, gapAfter: 6 },
      );
      pdf.table(
        [
          { header: 'Date', width: 0.16 },
          { header: 'Age / sex', width: 0.11 },
          { header: 'Setting', width: 0.11 },
          { header: 'Diagnosis', width: 0.24 },
          { header: 'Procedure', width: 0.25 },
          { header: 'Role', width: 0.13 },
        ],
        cases.map((c) => [
          fmt(c.date),
          `${c.ageBand} ${SEX_LABEL[c.sex] ?? ''}`.trim(),
          SETTING_LABEL[c.setting] ?? c.setting,
          c.diagnosis,
          c.procedure || '—',
          c.role[0].toUpperCase() + c.role.slice(1),
        ]),
      );
    } else pdf.text('No cases logged.', { size: 10 });
    return {
      buffer: pdf
        .footer(
          'Self-recorded in the Ayuva Doctor’s Vault. Not a CME or CPD certificate. No patient identifiers.',
        )
        .build(),
      fileName: `${READING_LOG} and case logbook ${name}.pdf`,
    };
  }

  private summary(
    activities: CpdActivityDocument[],
    goal: CpdGoalDocument | null,
  ) {
    const inCycle = goal
      ? activities.filter(
          (a) => a.date >= goal.cycleStart && a.date <= goal.cycleEnd,
        )
      : activities;
    const byBody = new Map<string, number>();
    for (const a of inCycle) {
      if (!a.credits) continue; // Logged as read, with no time against it.
      const body = a.accreditingBody.trim() || 'No certificate';
      byBody.set(body, (byBody.get(body) ?? 0) + a.credits);
    }
    const cycleCredits = round(inCycle.reduce((s, a) => s + a.credits, 0));
    return {
      totalCredits: round(activities.reduce((s, a) => s + a.credits, 0)),
      cycleCredits,
      remaining: goal
        ? Math.max(0, round(goal.targetCredits - cycleCredits))
        : null,
      byBody: [...byBody]
        .map(([body, credits]) => ({ body, credits: round(credits) }))
        .sort((a, b) => b.credits - a.credits),
    };
  }

  private activityFields(dto: SaveCpdActivityDto) {
    return {
      title: dto.title.trim(),
      organiser: dto.organiser?.trim() ?? '',
      accreditingBody: dto.accreditingBody?.trim() ?? '',
      category: dto.category ?? 'other',
      credits: round(dto.credits),
      date: day(dto.date),
      notes: dto.notes?.trim() ?? '',
    };
  }

  private caseFields(dto: SaveCaseLogDto) {
    const text = {
      diagnosis: dto.diagnosis.trim(),
      procedure: dto.procedure?.trim() ?? '',
      outcome: dto.outcome?.trim() ?? '',
      learning: dto.learning?.trim() ?? '',
    };
    for (const [field, value] of Object.entries(text)) {
      const what = identifyingText(value);
      if (what)
        throw new BadRequestException(
          `The ${field} looks like it has ${what}. The logbook must stay de-identified: take it out.`,
        );
    }
    return {
      date: day(dto.date),
      ageBand: dto.ageBand,
      sex: dto.sex ?? 'not_stated',
      setting: dto.setting,
      role: dto.role,
      ...text,
    };
  }

  private async ownActivity(actor: PartnerActor, id: string) {
    const a = Types.ObjectId.isValid(id)
      ? await this.activityModel
          .findOne({ _id: id, ownerUserId: this.owner(actor) })
          .exec()
      : null;
    if (!a) throw new NotFoundException('Activity not found');
    return a;
  }

  private async ownCase(actor: PartnerActor, id: string) {
    const c = Types.ObjectId.isValid(id)
      ? await this.caseModel
          .findOne({ _id: id, ownerUserId: this.owner(actor) })
          .exec()
      : null;
    if (!c) throw new NotFoundException('Case not found');
    return c;
  }

  private owner(actor: PartnerActor) {
    return new Types.ObjectId(actor.userId);
  }

  private goalView(g: CpdGoalDocument) {
    return {
      targetCredits: g.targetCredits,
      cycleStart: isoDay(g.cycleStart),
      cycleEnd: isoDay(g.cycleEnd),
      council: g.council,
    };
  }

  private activityView(a: CpdActivityDocument) {
    return {
      id: a.id,
      title: a.title,
      organiser: a.organiser,
      accreditingBody: a.accreditingBody,
      category: a.category,
      credits: a.credits,
      date: isoDay(a.date),
      notes: a.notes,
    };
  }

  private caseView(c: CaseLogEntryDocument) {
    return {
      id: c.id,
      date: isoDay(c.date),
      ageBand: c.ageBand,
      sex: c.sex,
      setting: c.setting,
      diagnosis: c.diagnosis,
      procedure: c.procedure,
      role: c.role,
      outcome: c.outcome,
      learning: c.learning,
    };
  }
}
