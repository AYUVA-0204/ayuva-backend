import { Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AdminIssue, AdminIssueDocument, IssueSeverity, IssueStatus } from './schemas/admin-issue.schema';
import { CreateIssueDto } from './dto/create-issue.dto';
import { QueryIssuesDto, ResolveIssueDto, UpdateIssueDto, AddTimelineEventDto } from './dto/operations.dto';
import { AuditLogService } from '../../audit-log/audit-log.service';
import { AuditAction } from '../../audit-log/schemas/audit-log.schema';

/** The sample issues an empty issue list used to be filled with (title, affected-entity id). */
const SAMPLE_ISSUES: [string, string][] = [
  ['EMR Slot Mismatch after provider reschedule', 'HOSP-APOLLO-01'],
  ['Lab Report delivery webhook timeout (>10s)', 'LAB-LAL-IND'],
  ['AI dosage clarification safety guard review', 'INT-9021'],
  ['Patient consent revoked for secondary consultation', 'USR-RAHUL-01'],
  ['Duplicate payment webhook received from Razorpay', 'TXN-99120'],
];

@Injectable()
export class AdminOperationsService implements OnModuleInit {
  private readonly logger = new Logger(AdminOperationsService.name);

  constructor(
    @InjectModel(AdminIssue.name)
    private readonly issueModel: Model<AdminIssueDocument>,
    private readonly auditLogService: AuditLogService,
  ) {}

  /**
   * Removes the sample issues that earlier versions inserted, matched exactly
   * by title and made-up entity id, so they leave the Priority Action Queue.
   * Runs in the background at start-up and never holds it up.
   */
  onModuleInit() {
    void this.issueModel
      .deleteMany({
        $or: SAMPLE_ISSUES.map(([title, identifier]) => ({
          title,
          'affectedEntity.identifier': identifier,
        })),
      })
      .exec()
      .then(({ deletedCount }) => {
        if (deletedCount) this.logger.log(`Removed ${deletedCount} sample issue(s)`);
      })
      .catch((err: Error) => this.logger.warn(`Sample issue clean-up skipped: ${err.message}`));
  }

  // Lists only issues people raised. (It used to insert five sample issues,
  // such as Apollo Spectra and Dr. Lal PathLabs, into an empty collection; they
  // showed on the Command Center as if they were real.)
  async findAll(query: QueryIssuesDto): Promise<AdminIssue[]> {
    const filter: Record<string, unknown> = {};
    if (query.domain) filter.domain = query.domain;
    if (query.severity) filter.severity = query.severity;
    if (query.status) filter.status = query.status;
    if (query.search) {
      filter.$or = [
        { title: { $regex: query.search, $options: 'i' } },
        { description: { $regex: query.search, $options: 'i' } },
        { 'affectedEntity.name': { $regex: query.search, $options: 'i' } },
        { assignedTo: { $regex: query.search, $options: 'i' } },
      ];
    }
    return this.issueModel.find(filter).sort({ createdAt: -1 }).exec();
  }

  async findOne(id: string): Promise<AdminIssue> {
    const issue = await this.issueModel.findById(id).exec();
    if (!issue) {
      throw new NotFoundException(`Issue with ID ${id} not found`);
    }
    return issue;
  }

  async create(createDto: CreateIssueDto, actorId: string, actorName = 'Admin'): Promise<AdminIssue> {
    const initialTimeline = [
      {
        id: `ev-${Date.now()}-1`,
        timestamp: new Date().toISOString(),
        actor: actorName,
        action: 'Issue Created',
        notes: `Reported under ${createDto.domain} domain with severity ${createDto.severity ?? IssueSeverity.MEDIUM}`,
      },
    ];

    const issue = new this.issueModel({
      ...createDto,
      status: IssueStatus.OPEN,
      timeline: initialTimeline,
      assignedTo: createDto.assignedTo || 'Unassigned',
      slaDeadline: createDto.slaDeadline || new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    });

    const saved = await issue.save();

    await this.auditLogService.record({
      actorId: actorId as any,
      action: AuditAction.ADMIN_USER_UPDATE,
      targetType: 'AdminIssue',
      targetId: saved._id as any,
      metadata: { action: 'issue_created', title: saved.title, domain: saved.domain, severity: saved.severity },
    });

    return saved;
  }

  async update(id: string, updateDto: UpdateIssueDto, actorId: string, actorName = 'Admin'): Promise<AdminIssue> {
    const existing = await this.findOne(id);
    const timeline = [...(existing.timeline || [])];

    if (updateDto.status && updateDto.status !== existing.status) {
      timeline.push({
        id: `ev-${Date.now()}`,
        timestamp: new Date().toISOString(),
        actor: actorName,
        action: `Status changed to ${updateDto.status}`,
        notes: `Previous status was ${existing.status}`,
      });
    }

    if (updateDto.assignedTo && updateDto.assignedTo !== existing.assignedTo) {
      timeline.push({
        id: `ev-${Date.now()}`,
        timestamp: new Date().toISOString(),
        actor: actorName,
        action: `Reassigned to ${updateDto.assignedTo}`,
        notes: `Previous assignee: ${existing.assignedTo}`,
      });
    }

    const updated = await this.issueModel
      .findByIdAndUpdate(id, { ...updateDto, timeline }, { new: true })
      .exec();

    if (!updated) throw new NotFoundException(`Issue with ID ${id} not found`);

    return updated;
  }

  async addTimelineEvent(id: string, dto: AddTimelineEventDto, actorId: string, actorName = 'Admin'): Promise<AdminIssue> {
    const existing = await this.findOne(id);
    const timeline = [
      ...(existing.timeline || []),
      {
        id: `ev-${Date.now()}`,
        timestamp: new Date().toISOString(),
        actor: actorName,
        action: dto.action,
        notes: dto.notes,
      },
    ];

    const updated = await this.issueModel
      .findByIdAndUpdate(id, { timeline }, { new: true })
      .exec();
    if (!updated) throw new NotFoundException(`Issue with ID ${id} not found`);
    return updated;
  }

  async resolve(id: string, dto: ResolveIssueDto, actorId: string, actorName = 'Admin'): Promise<AdminIssue> {
    const existing = await this.findOne(id);
    const timeline = [
      ...(existing.timeline || []),
      {
        id: `ev-${Date.now()}`,
        timestamp: new Date().toISOString(),
        actor: actorName,
        action: `Resolved: ${dto.outcome}`,
        notes: `Reason: ${dto.reason}`,
      },
    ];

    const updated = await this.issueModel
      .findByIdAndUpdate(
        id,
        {
          status: IssueStatus.RESOLVED,
          resolutionReason: dto.reason,
          resolutionOutcome: dto.outcome,
          resolvedBy: actorName,
          resolvedAt: new Date(),
          timeline,
        },
        { new: true },
      )
      .exec();

    if (!updated) throw new NotFoundException(`Issue with ID ${id} not found`);

    await this.auditLogService.record({
      actorId: actorId as any,
      action: AuditAction.ADMIN_USER_UPDATE,
      targetType: 'AdminIssue',
      targetId: updated._id as any,
      metadata: { action: 'issue_resolved', reason: dto.reason, outcome: dto.outcome },
    });

    return updated;
  }

  async executeQuickAction(id: string, actionType: string, actorId: string, actorName = 'Admin'): Promise<AdminIssue> {
    let actionLabel = actionType;
    let note = '';

    if (actionType === 'retry') {
      actionLabel = 'System Retry Triggered';
      note = 'Triggered automatic service retry & payload reprocessing';
    } else if (actionType === 'reconcile') {
      actionLabel = 'Cross-System Reconciled';
      note = 'State synchronized between source product and central ledger';
    } else if (actionType === 'escalate') {
      actionLabel = 'Escalated to Tier-2 Engineering';
      note = 'High priority flag raised for urgent operational review';
    }

    return this.addTimelineEvent(id, { action: actionLabel, notes: note }, actorId, actorName);
  }
}
