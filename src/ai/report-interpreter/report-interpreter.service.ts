import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  ExtractionMethod,
  HighlightedValueStatus,
  isFromDocument,
  ReportAiStatus,
  ReportInterpretation,
  ReportInterpretationDocument,
  ReportReleaseStatus,
} from './schemas/report-interpretation.schema';
import { explainDocument, type DocumentExplanation } from './explain-document';
import {
  MedicalRecord,
  MedicalRecordDocument,
  consentStatusOf,
} from '../../core/records/schemas/medical-record.schema';
import { RecordsService } from '../../core/records/records.service';
import { User, UserDocument } from '../../core/users/schemas/user.schema';
import {
  ALL_RECORD_TYPES,
  AiSurfaceConfig,
  AiSurfaceConfigDocument,
} from '../../admin/ai-control/schemas/ai-surface-config.schema';
import { AnalyseReportDto } from './dto/analyse-report.dto';
import { ReportInterpretationResponseDto } from './dto/report-interpretation-response.dto';
import { AiInteractionLogService } from '../ai-interaction-log/ai-interaction-log.service';
import { AiService } from '../ai-interaction-log/schemas/ai-interaction-log.schema';
import { AiSource } from '../common/ai-source.enum';
import { AI_DISCLAIMER } from '../common/ai-disclaimer.constant';

// The AI Control Center surface whose prompt version and holds apply here.
export const REPORT_SURFACE_KEY = 'report_interpreter';

// What the patient sees while a flagged or escalated summary waits for a person.
const WITHHELD_SUMMARY: Record<Exclude<ReportReleaseStatus, ReportReleaseStatus.RELEASED>, string> = {
  [ReportReleaseStatus.HELD_FOR_REVIEW]:
    'Your report summary is being checked by our clinical team. We’ll let you know when it’s ready — your document is safe in your vault.',
  [ReportReleaseStatus.ESCALATED]:
    'A doctor is reviewing this report before AYUVA shows a summary. Please speak to your provider about your results in the meantime.',
};

@Injectable()
export class ReportInterpreterService {
  private readonly logger = new Logger(ReportInterpreterService.name);

  constructor(
    @InjectModel(ReportInterpretation.name)
    private readonly reportInterpretationModel: Model<ReportInterpretationDocument>,
    @InjectModel(MedicalRecord.name)
    private readonly medicalRecordModel: Model<MedicalRecordDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    @InjectModel(AiSurfaceConfig.name)
    private readonly surfaceModel: Model<AiSurfaceConfigDocument>,
    private readonly records: RecordsService,
    private readonly aiInteractionLogService: AiInteractionLogService,
  ) {}

  /** `again` reads it afresh, unless a clinician has confirmed what is there. */
  async analyse(
    userId: string,
    dto: AnalyseReportDto,
    again = false,
  ): Promise<ReportInterpretationResponseDto> {
    const startedAt = Date.now();

    if (!Types.ObjectId.isValid(dto.recordId)) {
      throw new NotFoundException('Medical record not found');
    }
    const record = await this.medicalRecordModel.findOne({
      _id: dto.recordId,
      patientId: new Types.ObjectId(userId),
    });
    if (!record) {
      throw new NotFoundException('Medical record not found');
    }

    // Health-data consent gates AI processing of documents (consent.dto.ts).
    const patient = await this.userModel.findById(userId).select('consent').lean().exec();
    if (consentStatusOf(record, patient?.consent).status !== 'verified') {
      throw new ForbiddenException(
        'AYUVA can’t explain this document because consent to process your health data isn’t in place for it. You can change this in your privacy settings.',
      );
    }

    let interpretation = await this.reportInterpretationModel.findOne({
      recordId: record._id,
    });

    // Idempotent on repeat views (FR-9.2) — read again only if it hasn't been explained
    // from the document itself yet.
    const generate =
      (again && !interpretation?.verifiedAt) ||
      !isFromDocument(interpretation) ||
      interpretation?.aiStatus !== ReportAiStatus.INTERPRETED;
    let promptVersion = interpretation?.promptVersion;
    let flagged = false;
    if (generate) {
      const surface = await this.surfaceModel
        .findOne({ surfaceKey: REPORT_SURFACE_KEY })
        .select('version pauses')
        .lean()
        .exec();
      // A compliance hold stops new summaries for this kind of document until reviewed.
      if (surface?.pauses?.some((p) => p.recordType === ALL_RECORD_TYPES || p.recordType === record.type)) {
        throw new ServiceUnavailableException(
          'AI explanations for this kind of document are paused while our clinical team reviews them. Your document is safe in your vault.',
        );
      }
      promptVersion = surface?.version;

      const generated = await this.read(userId, record);
      flagged = generated.highlightedValues.some((v) => v.status !== HighlightedValueStatus.NORMAL);
      // Non-null: upsert:true + returnDocument:'after' always returns a document.
      interpretation = (await this.reportInterpretationModel.findOneAndUpdate(
        { recordId: record._id },
        {
          $set: {
            summaryText: generated.summaryText,
            highlightedValues: generated.highlightedValues,
            glossaryTerms: generated.glossaryTerms,
            suggestedQuestions: generated.suggestedQuestions,
            aiStatus: generated.aiStatus,
            source: AiSource.RULES,
            // Flagged output waits for a reviewer's "Approve & Send to Patient".
            releaseStatus: flagged ? ReportReleaseStatus.HELD_FOR_REVIEW : ReportReleaseStatus.RELEASED,
            extractionMethod: ExtractionMethod.AI_PARSED,
            surfaceKey: REPORT_SURFACE_KEY,
            promptVersion,
          },
          $unset: { verifiedAt: '', verifiedBy: '', reviewNotes: '' },
        },
        { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true },
      ))!;
    }
    if (!interpretation) {
      throw new NotFoundException('Report interpretation not found');
    }

    // Only a newly generated output is flagged for review — repeat views of
    // the same summary would otherwise fill the queue with duplicates.
    await this.aiInteractionLogService.record({
      userId,
      service: AiService.REPORT_INTERPRETER,
      input: { recordId: dto.recordId, recordType: record.type },
      outcome: {
        interpretationId: interpretation.id,
        highlightedCount: interpretation.highlightedValues.length,
        generated: generate,
        // What a reviewer is asked to release, so they can check it against the report.
        ...(flagged && {
          values: interpretation.highlightedValues.map(
            (v) =>
              `${v.label}: ${v.value} (${v.status}, range ${v.referenceRange})`,
          ),
        }),
      },
      latencyMs: Date.now() - startedAt,
      source: AiSource.RULES,
      flagged,
      surfaceKey: REPORT_SURFACE_KEY,
      promptVersion,
    });

    return this.toResponse(interpretation);
  }

  async findOne(
    userId: string,
    recordId: string,
  ): Promise<ReportInterpretationResponseDto> {
    if (!Types.ObjectId.isValid(recordId)) {
      throw new NotFoundException('Report interpretation not found');
    }
    const record = await this.medicalRecordModel.findOne({
      _id: recordId,
      patientId: new Types.ObjectId(userId),
    });
    if (!record) {
      throw new NotFoundException('Report interpretation not found');
    }
    const interpretation = await this.reportInterpretationModel.findOne({
      recordId: record._id,
    });
    if (!interpretation || !isFromDocument(interpretation)) {
      throw new NotFoundException('Report interpretation not found');
    }
    return this.toResponse(interpretation);
  }

  /** What the document itself says, in plain words. Nothing is stored if it can't be opened. */
  private async read(
    userId: string,
    record: MedicalRecordDocument,
  ): Promise<DocumentExplanation> {
    try {
      const guide = await this.records.plainLanguage(userId, record.id);
      return explainDocument(record.type, guide);
    } catch (err) {
      this.logger.warn(
        `Record ${record.id} could not be read: ${(err as Error).message}`,
      );
      throw new ServiceUnavailableException(
        'AYUVA couldn’t open this document just now. Please try again in a few minutes.',
      );
    }
  }

  private toResponse(
    interpretation: ReportInterpretationDocument,
  ): ReportInterpretationResponseDto {
    const source = interpretation.source ?? AiSource.MOCK;
    const releaseStatus = interpretation.releaseStatus ?? ReportReleaseStatus.RELEASED;
    if (releaseStatus !== ReportReleaseStatus.RELEASED) {
      // Nothing of the AI output reaches the patient until a reviewer releases it.
      return {
        id: interpretation.id,
        recordId: interpretation.recordId.toString(),
        summaryText: WITHHELD_SUMMARY[releaseStatus],
        highlightedValues: [],
        glossaryTerms: [],
        suggestedQuestions: [],
        aiStatus: ReportAiStatus.PROCESSING,
        source,
        disclaimer: AI_DISCLAIMER,
      };
    }
    return {
      id: interpretation.id,
      recordId: interpretation.recordId.toString(),
      summaryText: interpretation.summaryText,
      highlightedValues: interpretation.highlightedValues.map((v) => ({
        label: v.label,
        value: v.value,
        referenceRange: v.referenceRange,
        status: v.status,
      })),
      glossaryTerms: interpretation.glossaryTerms.map((g) => ({
        term: g.term,
        definition: g.definition,
      })),
      suggestedQuestions: interpretation.suggestedQuestions,
      aiStatus: interpretation.aiStatus,
      source,
      disclaimer: AI_DISCLAIMER,
    };
  }
}
