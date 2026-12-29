import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  FileFieldsInterceptor,
  FileInterceptor,
} from '@nestjs/platform-express';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { sendPdf } from './send-pdf';
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../../core/users/schemas/user.schema';
import {
  PartnerCtx,
  PartnerPermGuard,
  RequirePerm,
} from '../rbac/partner-perm.guard';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import { Perm } from '../rbac/partner-permissions';
import { PartnerOtChartsService } from './partner-ot-charts.service';
import { PartnerOtService } from './partner-ot.service';
import {
  BookOtCaseDto,
  CreateOtRoomDto,
  OtAntibioticDto,
  OtAvailabilityQueryDto,
  OtCasesQueryDto,
  OtChecklistDto,
  OtDoctorShiftDto,
  OtIntraOpDto,
  OtLogConsumableDto,
  OtPostOpDto,
  OtSiteMarkDto,
  OtStageDto,
  OtTimeDto,
  OtVitalsDto,
  SignOtConsentDto,
  SignOtPacDto,
  UpdateOtCaseDto,
  UpdateOtRoomDto,
} from './dto/ot.dto';

/** Signature images: small JPEGs from the signature pad. */
const SIGNATURES = {
  storage: memoryStorage(),
  limits: { fileSize: 300 * 1024 },
};

/** Operation Theatre Scheduler (hospitals). */
@ApiTags('Partner - Operation Theatre')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PartnerPermGuard)
@Roles(UserRole.PARTNER)
@Controller('partner/ot')
export class PartnerOtController {
  constructor(
    private readonly ot: PartnerOtService,
    private readonly charts: PartnerOtChartsService,
  ) {}

  @Get('rooms')
  @RequirePerm(Perm.OT_VIEW)
  rooms(@PartnerCtx() a: PartnerActor) {
    return this.ot.rooms(a);
  }

  @Post('rooms')
  @RequirePerm(Perm.OT_MANAGE)
  createRoom(@PartnerCtx() a: PartnerActor, @Body() dto: CreateOtRoomDto) {
    return this.ot.createRoom(a, dto);
  }

  @Patch('rooms/:id')
  @RequirePerm(Perm.OT_MANAGE)
  updateRoom(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: UpdateOtRoomDto,
  ) {
    return this.ot.updateRoom(a, id, dto);
  }

  @Get('cases')
  @RequirePerm(Perm.OT_VIEW)
  @ApiOperation({
    summary: 'Theatres and cases in a time range (day / week views)',
  })
  cases(@PartnerCtx() a: PartnerActor, @Query() q: OtCasesQueryDto) {
    return this.ot.list(a, q);
  }

  @Get('list.pdf')
  @RequirePerm(Perm.OT_VIEW)
  @ApiOperation({ summary: 'Daily OT surgical schedule PDF' })
  async listPdf(
    @PartnerCtx() a: PartnerActor,
    @Query() q: OtCasesQueryDto,
    @Res() res: Response,
  ) {
    sendPdf(res, await this.ot.listPdf(a, q));
  }

  @Get('availability')
  @RequirePerm(Perm.OT_VIEW)
  @ApiOperation({
    summary: "Doctors' duty roster and theatre bookings on a date",
  })
  availability(
    @PartnerCtx() a: PartnerActor,
    @Query() q: OtAvailabilityQueryDto,
  ) {
    return this.ot.availability(a, q);
  }

  @Post('availability/:memberId')
  @HttpCode(200)
  @RequirePerm(Perm.OT_MANAGE)
  @ApiOperation({
    summary: "Set a doctor's shift availability (Morning, Afternoon, On-Call) on a date",
  })
  setDoctorShift(
    @PartnerCtx() a: PartnerActor,
    @Param('memberId') memberId: string,
    @Body() dto: OtDoctorShiftDto,
  ) {
    return this.ot.setDoctorShift(a, memberId, dto);
  }

  @Get('cases/:id')
  @RequirePerm(Perm.OT_VIEW)
  get(@PartnerCtx() a: PartnerActor, @Param('id') id: string) {
    return this.ot.get(a, id);
  }

  @Post('cases')
  @RequirePerm(Perm.OT_MANAGE)
  @ApiOperation({
    summary: 'Book a case (theatre, surgeon and anaesthetist must be free)',
  })
  book(@PartnerCtx() a: PartnerActor, @Body() dto: BookOtCaseDto) {
    return this.ot.book(a, dto);
  }

  @Patch('cases/:id')
  @RequirePerm(Perm.OT_MANAGE)
  @ApiOperation({ summary: 'Reschedule or edit a case that has not started' })
  update(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: UpdateOtCaseDto,
  ) {
    return this.ot.update(a, id, dto);
  }

  @Post('cases/:id/stage')
  @HttpCode(200)
  @RequirePerm(Perm.OT_MANAGE)
  @ApiOperation({
    summary:
      'Move the case: pre-op → in theatre → recovery → completed (or cancel / postpone)',
  })
  stage(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: OtStageDto,
  ) {
    return this.ot.stage(a, id, dto);
  }

  @Post('cases/:id/checklist')
  @HttpCode(200)
  @RequirePerm(Perm.OT_MANAGE)
  @ApiOperation({
    summary: 'Pre-op readiness and the WHO Sign In / Time Out / Sign Out',
  })
  checklist(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: OtChecklistDto,
  ) {
    return this.ot.checklist(a, id, dto);
  }

  @Get('cases/:id/consent')
  @RequirePerm(Perm.OT_MANAGE)
  @ApiOperation({
    summary: "This operation's consent sheet: the wording and its usual risks",
  })
  consentSheet(@PartnerCtx() a: PartnerActor, @Param('id') id: string) {
    return this.charts.consentSheet(a, id);
  }

  @Post('cases/:id/consent')
  @HttpCode(200)
  @RequirePerm(Perm.OT_MANAGE)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      'Sign the surgical consent (patient or next of kin, and surgeon): saves the PDF and ticks the checklist',
  })
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'signature', maxCount: 1 },
        { name: 'surgeonSignature', maxCount: 1 },
      ],
      SIGNATURES,
    ),
  )
  signConsent(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: SignOtConsentDto,
    @UploadedFiles()
    files?: Partial<
      Record<'signature' | 'surgeonSignature', Express.Multer.File[]>
    >,
  ) {
    return this.charts.signConsent(
      a,
      id,
      dto,
      files?.signature?.[0],
      files?.surgeonSignature?.[0],
    );
  }

  @Post('cases/:id/consent/withdraw')
  @HttpCode(200)
  @RequirePerm(Perm.OT_MANAGE)
  @ApiOperation({ summary: 'Withdraw the signed surgical consent' })
  withdrawConsent(@PartnerCtx() a: PartnerActor, @Param('id') id: string) {
    return this.charts.withdrawConsent(a, id);
  }

  @Post('cases/:id/site-mark')
  @HttpCode(200)
  @RequirePerm(Perm.OT_MANAGE)
  @ApiOperation({
    summary: 'Mark the operative site on the body outline, on the booked side',
  })
  markSite(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: OtSiteMarkDto,
  ) {
    return this.charts.markSite(a, id, dto);
  }

  @Post('cases/:id/pac')
  @HttpCode(200)
  @RequirePerm(Perm.OT_MANAGE)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'The pre-anaesthesia check, signed by the anaesthetist',
  })
  @UseInterceptors(FileInterceptor('signature', SIGNATURES))
  signPac(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: SignOtPacDto,
    @UploadedFile() signature?: Express.Multer.File,
  ) {
    return this.charts.signPac(a, id, dto, signature);
  }

  @Get('cases/:id/pre-op.pdf')
  @RequirePerm(Perm.OT_MANAGE)
  @ApiOperation({
    summary: 'The marked site and the pre-anaesthesia check as a PDF',
  })
  async preOpPdf(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    sendPdf(res, await this.charts.preOpPdf(a, id));
  }

  @Post('cases/:id/antibiotics')
  @HttpCode(200)
  @RequirePerm(Perm.OT_MANAGE)
  @ApiOperation({
    summary:
      'Log a dose of the prophylactic antibiotic and when it is due again (checked against the allergies)',
  })
  logAntibiotic(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: OtAntibioticDto,
  ) {
    return this.charts.logAntibiotic(a, id, dto);
  }

  @Delete('cases/:id/antibiotics/:doseId')
  @RequirePerm(Perm.OT_MANAGE)
  @ApiOperation({ summary: 'Remove a dose logged by mistake' })
  removeAntibiotic(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Param('doseId') doseId: string,
  ) {
    return this.charts.removeAntibiotic(a, id, doseId);
  }

  @Post('cases/:id/vitals')
  @HttpCode(200)
  @RequirePerm(Perm.OT_MANAGE, Perm.TELEMETRY_RECORD)
  @ApiOperation({
    summary:
      "Vital signs typed on the wall screen; an inpatient's ward chart gets them too",
  })
  logVitals(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: OtVitalsDto,
  ) {
    return this.charts.logVitals(a, id, dto);
  }

  @Post('cases/:id/times')
  @HttpCode(200)
  @RequirePerm(Perm.OT_MANAGE)
  @ApiOperation({
    summary:
      'Record a theatre / recovery time (anaesthesia start, incision, closure…)',
  })
  time(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: OtTimeDto,
  ) {
    return this.ot.time(a, id, dto);
  }

  @Post('cases/:id/intra-op')
  @HttpCode(200)
  @RequirePerm(Perm.OT_MANAGE)
  @ApiOperation({
    summary:
      'Update intraoperative blood loss (EBL), fluid balance, urine output, or surgical count verification',
  })
  intraOp(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: OtIntraOpDto,
  ) {
    return this.ot.intraOp(a, id, dto);
  }

  @Post('cases/:id/post-op')
  @HttpCode(200)
  @RequirePerm(Perm.OT_MANAGE)
  @ApiOperation({ summary: 'Operation note' })
  postOp(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: OtPostOpDto,
  ) {
    return this.ot.postOp(a, id, dto);
  }

  @Post('cases/:id/consumables')
  @HttpCode(200)
  @RequirePerm(Perm.OT_MANAGE)
  @ApiOperation({
    summary: 'Log implants or consumables used from Central Supply onto the case and running bill',
  })
  logConsumable(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: OtLogConsumableDto,
  ) {
    return this.ot.logConsumable(a, id, dto);
  }

  @Post('cases/:id/notify-pacu')
  @HttpCode(200)
  @RequirePerm(Perm.OT_MANAGE)
  @ApiOperation({ summary: 'Notify PACU / Recovery bay team that the patient is ready' })
  notifyPacu(@PartnerCtx() a: PartnerActor, @Param('id') id: string) {
    return this.ot.notifyPacu(a, id);
  }
}
