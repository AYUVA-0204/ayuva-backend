import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, type QueryFilter, Types } from 'mongoose';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditAction } from '../audit-log/schemas/audit-log.schema';
import type { AdminActor } from '../common/admin-actor';
import { hasAdminPermission } from '../common/admin-modules';
import { buildSafeRegex, escapeRegExp } from '../common/utils/regex.util';
import type {
  BrowseVedaDto,
  CreateVedaDto,
  ListVedaDto,
  PublishVedaDto,
  SaveVedaDto,
  TakeDownVedaDto,
} from './dto/veda.dto';
import { VedaEntry, VedaEntryDocument } from './schemas/veda-entry.schema';
import {
  copyOf,
  missingFrom,
  slugOf,
  TOPIC_NAME,
  VEDA_TOPICS,
  vedaStatus,
  type VedaCopy,
  type VedaStatus,
  type VedaTopic,
} from './veda-rules';
import { VEDA_SAMPLES } from './veda-samples';

const PAGE = 50;
const CHANGED =
  'Someone else changed this entry. Open it again to see their text.';
const byTopic = <T>(value: (topic: VedaTopic) => T) =>
  Object.fromEntries(VEDA_TOPICS.map((t) => [t, value(t)])) as Record<
    VedaTopic,
    T
  >;

/** The app's Knowledge Hub: written and verified in Website Studio, read by patients. */
@Injectable()
export class VedaService {
  constructor(
    @InjectModel(VedaEntry.name)
    private readonly entries: Model<VedaEntryDocument>,
    private readonly audit: AuditLogService,
  ) {}

  // ---------------------------------------------------------------- patients

  /** Verified entries only, A to Z. */
  async browse(q: BrowseVedaDto) {
    const { rows, more } = await this.page('live', q, {
      status: { $ne: 'draft' },
    });
    const counts = await this.counts();
    return {
      items: rows.map((e) => ({
        id: e.slug,
        topic: e.topic,
        ...copyOf(e.live!),
        verifiedOn: e.verified!.at,
      })),
      more,
      // The app shows its own marked samples under a tab that has none yet.
      published: byTopic((t) => counts[t].published),
    };
  }

  // ------------------------------------------------------------- medical team

  async list(admin: AdminActor, q: ListVedaDto) {
    const [{ rows, more }, counts] = await Promise.all([
      this.page('draft', q, q.status ? { status: q.status } : {}),
      this.counts(),
    ]);
    return {
      items: rows.map((e) => this.view(e)),
      more,
      counts,
      canPublish: this.mayPublish(admin),
    };
  }

  async create(admin: AdminActor, { topic, ...copy }: CreateVedaDto) {
    await this.assertNewTitle(topic, copy.title);
    const entry = await this.add(topic, copyOf(copy), admin.id);
    await this.record(admin, AuditAction.ADMIN_CONTENT_CREATE, entry, 'added');
    return this.view(entry);
  }

  /** Saves the draft. Patients keep reading the last verified text. */
  async save(admin: AdminActor, id: string, { rev, ...copy }: SaveVedaDto) {
    const entry = await this.get(id);
    if (copy.title.toLowerCase() !== entry.draft.title.toLowerCase())
      await this.assertNewTitle(entry.topic, copy.title);
    const draft = copyOf(copy);
    const saved = await this.change(admin, entry, rev, {
      $set: { draft, status: vedaStatus(draft, entry.live) },
    });
    await this.record(admin, AuditAction.ADMIN_CONTENT_UPDATE, saved, 'edited');
    return this.view(saved);
  }

  /** Puts the draft in front of patients, under the name of who checked it. */
  async publish(admin: AdminActor, id: string, dto: PublishVedaDto) {
    this.assertMayPublish(admin);
    const entry = await this.get(id);
    const gaps = missingFrom(entry.draft);
    if (gaps.length)
      throw new BadRequestException(
        `Before publishing, add ${gaps.join(', ')}.`,
      );
    const { verifiedBy: name, registration } = dto;
    const saved = await this.change(admin, entry, dto.rev, {
      $set: {
        live: copyOf(entry.draft),
        verified: { name, registration, at: new Date() },
        status: 'published',
      },
    });
    await this.record(
      admin,
      AuditAction.ADMIN_CONTENT_PUBLISH,
      saved,
      `published, verified by ${name} (${registration})`,
    );
    return this.view(saved);
  }

  /** Out of the app at once; the text stays as a draft. */
  async takeDown(admin: AdminActor, id: string, dto: TakeDownVedaDto) {
    this.assertMayPublish(admin);
    const entry = await this.get(id);
    if (!entry.live) throw new ConflictException('It isn’t in the app');
    const saved = await this.change(admin, entry, dto.rev, {
      $set: { status: 'draft' },
      $unset: { live: 1, verified: 1 },
    });
    await this.record(
      admin,
      AuditAction.ADMIN_CONTENT_UPDATE,
      saved,
      `taken out of the app: ${dto.reason}`,
    );
    return this.view(saved);
  }

  /** Drops the edits that were never published. */
  async discard(admin: AdminActor, id: string, rev: number) {
    const entry = await this.get(id);
    if (!entry.live)
      throw new ConflictException('It has no published text to go back to');
    const saved = await this.change(admin, entry, rev, {
      $set: { draft: copyOf(entry.live), status: 'published' },
    });
    await this.record(
      admin,
      AuditAction.ADMIN_CONTENT_UPDATE,
      saved,
      'put back to the published text',
    );
    return this.view(saved);
  }

  /** Only what patients can't see. */
  async remove(admin: AdminActor, id: string, rev: number) {
    const entry = await this.get(id);
    const gone = await this.entries.findOneAndDelete({
      _id: entry._id,
      rev,
      status: 'draft',
    });
    if (!gone)
      throw new ConflictException(
        entry.live ? 'Take it out of the app before deleting it' : CHANGED,
      );
    await this.record(
      admin,
      AuditAction.ADMIN_CONTENT_UPDATE,
      entry,
      'draft deleted',
    );
    return { deleted: true };
  }

  /** The app's bundled samples, as drafts to check and complete. */
  async addSamples(admin: AdminActor) {
    const have = new Set(await this.entries.distinct('slug'));
    const samples = VEDA_SAMPLES.filter((s) => !have.has(s.slug));
    for (const { topic, slug, ...copy } of samples)
      await this.add(topic, copy, admin.id, slug);
    if (samples.length)
      await this.audit.record({
        actorId: admin.id,
        action: AuditAction.ADMIN_CONTENT_CREATE,
        targetType: 'VedaEntry',
        ipAddress: admin.ip,
        metadata: {
          reason: `AYUVA Veda: ${samples.length} sample entries added as drafts`,
        },
      });
    return { added: samples.length };
  }

  // ----------------------------------------------------------------- helpers

  private mayPublish(admin: AdminActor): boolean {
    return hasAdminPermission(admin.perms, 'content:publish');
  }

  private assertMayPublish(admin: AdminActor) {
    if (!this.mayPublish(admin))
      throw new ForbiddenException(
        'Your role can write entries but not publish them',
      );
  }

  private async page(
    text: 'draft' | 'live',
    q: BrowseVedaDto,
    filter: QueryFilter<VedaEntry>,
  ) {
    const words = q.search && buildSafeRegex(q.search);
    const rows = await this.entries
      .find({
        ...filter,
        ...(q.topic && { topic: q.topic }),
        ...(words && {
          $or: ['title', 'subtitle', 'also'].map((f) => ({
            [`${text}.${f}`]: words,
          })),
        }),
      })
      .collation({ locale: 'en' })
      .sort({ [`${text}.title`]: 1, _id: 1 })
      .skip(((q.page ?? 1) - 1) * PAGE)
      .limit(PAGE + 1)
      .exec();
    return { rows: rows.slice(0, PAGE), more: rows.length > PAGE };
  }

  private async counts() {
    const groups = await this.entries.aggregate<{
      _id: { topic: VedaTopic; status: VedaStatus };
      n: number;
    }>([
      {
        $group: { _id: { topic: '$topic', status: '$status' }, n: { $sum: 1 } },
      },
    ]);
    const n = (topic: VedaTopic, ...statuses: VedaStatus[]) =>
      groups
        .filter((g) => g._id.topic === topic && statuses.includes(g._id.status))
        .reduce((sum, g) => sum + g.n, 0);
    return byTopic((t) => ({
      total: n(t, 'draft', 'published', 'changed'),
      published: n(t, 'published', 'changed'),
      toVerify: n(t, 'draft', 'changed'),
    }));
  }

  private async get(id: string): Promise<VedaEntryDocument> {
    const entry = isValidObjectId(id) && (await this.entries.findById(id));
    if (!entry) throw new NotFoundException('This entry no longer exists');
    return entry;
  }

  private async assertNewTitle(topic: VedaTopic, title: string) {
    const taken = await this.entries.exists({
      topic,
      'draft.title': new RegExp(`^${escapeRegExp(title)}$`, 'i'),
    });
    if (taken)
      throw new ConflictException(
        `“${title}” is already in ${TOPIC_NAME[topic]}`,
      );
  }

  private async add(
    topic: VedaTopic,
    draft: VedaCopy,
    adminId: string,
    slug?: string,
  ): Promise<VedaEntryDocument> {
    const base = slugOf(draft.title);
    // The same word can be a medicine and a lab test: "iron", "iron-2".
    for (let n = 1; ; n++) {
      try {
        return await this.entries.create({
          topic,
          slug: slug ?? (n === 1 ? base : `${base}-${n}`),
          draft,
          status: 'draft',
          updatedBy: new Types.ObjectId(adminId),
        });
      } catch (err) {
        if ((err as { code?: number }).code !== 11000 || slug || n > 20)
          throw err;
      }
    }
  }

  /** Only if it is still the version they had on screen. */
  private async change(
    admin: AdminActor,
    entry: VedaEntryDocument,
    rev: number,
    update: { $set: Partial<VedaEntry>; $unset?: Record<string, 1> },
  ): Promise<VedaEntryDocument> {
    const saved =
      entry.rev === rev &&
      (await this.entries.findOneAndUpdate(
        { _id: entry._id, rev },
        {
          ...update,
          $set: { ...update.$set, updatedBy: new Types.ObjectId(admin.id) },
          $inc: { rev: 1 },
        },
        { new: true },
      ));
    if (!saved) throw new ConflictException(CHANGED);
    return saved;
  }

  private view(e: VedaEntryDocument) {
    return {
      id: e.id,
      topic: e.topic,
      status: e.status,
      rev: e.rev,
      ...copyOf(e.draft),
      verified: e.verified
        ? {
            name: e.verified.name,
            registration: e.verified.registration,
            at: e.verified.at,
          }
        : null,
      updatedAt: e.updatedAt,
    };
  }

  private record(
    admin: AdminActor,
    action: AuditAction,
    e: VedaEntryDocument,
    what: string,
  ) {
    return this.audit.record({
      actorId: admin.id,
      action,
      targetType: 'VedaEntry',
      targetId: e.id,
      ipAddress: admin.ip,
      metadata: {
        reason: `“${e.draft.title}” (${TOPIC_NAME[e.topic]}) ${what}`,
      },
    });
  }
}
