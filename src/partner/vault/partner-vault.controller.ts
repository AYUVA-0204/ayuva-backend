import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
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
import {
  DrugCheckDto,
  ResearchQueryDto,
  SaveOrderSetDto,
  SaveVaultNoteDto,
} from './dto/vault.dto';
import { PartnerOrderSetsService } from './partner-order-sets.service';
import { PartnerCpdService } from './partner-cpd.service';
import {
  SaveCaseLogDto,
  SaveCpdActivityDto,
  SaveCpdGoalDto,
} from './dto/cpd.dto';
import { sendPdf } from '../hospital/send-pdf';
import { PartnerVaultService, VAULT_LIMITS } from './partner-vault.service';

function sendDownload(
  res: Response,
  buffer: Buffer,
  fileName: string,
  mimeType: string,
  inline = false,
) {
  res.setHeader('Content-Type', mimeType);
  res.setHeader(
    'Content-Disposition',
    `${inline ? 'inline' : 'attachment'}; filename="${fileName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'")}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
  );
  res.setHeader('Cache-Control', 'no-store');
  res.send(buffer);
}

/** The Doctor's Vault: a prescriber's own notepad, files and literature search. */
@ApiTags("Partner - Doctor's Vault")
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PartnerPermGuard)
@Roles(UserRole.PARTNER)
@RequirePerm(Perm.CLINICAL_WRITE)
@Controller('partner/vault')
export class PartnerVaultController {
  constructor(
    private readonly vault: PartnerVaultService,
    private readonly orderSets: PartnerOrderSetsService,
    private readonly cpd: PartnerCpdService,
  ) {}

  // ── Personal Clinical Reading Log and the case logbook ───────────────────
  @Get('cpd')
  @ApiOperation({
    summary:
      'My Personal Clinical Reading Log: reading and learning, hours and my own goal (self-recorded, not accredited)',
  })
  cpdOverview(@PartnerCtx() a: PartnerActor) {
    return this.cpd.overview(a);
  }

  @Put('cpd/goal')
  setCpdGoal(@PartnerCtx() a: PartnerActor, @Body() dto: SaveCpdGoalDto) {
    return this.cpd.setGoal(a, dto);
  }

  @Post('cpd/activities')
  addCpdActivity(
    @PartnerCtx() a: PartnerActor,
    @Body() dto: SaveCpdActivityDto,
  ) {
    return this.cpd.addActivity(a, dto);
  }

  @Put('cpd/activities/:id')
  updateCpdActivity(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: SaveCpdActivityDto,
  ) {
    return this.cpd.updateActivity(a, id, dto);
  }

  @Delete('cpd/activities/:id')
  removeCpdActivity(@PartnerCtx() a: PartnerActor, @Param('id') id: string) {
    return this.cpd.removeActivity(a, id);
  }

  @Get('cpd/export.pdf')
  @ApiOperation({
    summary:
      'Personal Clinical Reading Log and de-identified case logbook as a PDF',
  })
  async cpdPdf(@PartnerCtx() a: PartnerActor, @Res() res: Response) {
    sendPdf(res, await this.cpd.exportPdf(a));
  }

  @Get('cases')
  @ApiOperation({ summary: 'My de-identified case logbook' })
  listCases(@PartnerCtx() a: PartnerActor) {
    return this.cpd.cases(a);
  }

  @Post('cases')
  addCase(@PartnerCtx() a: PartnerActor, @Body() dto: SaveCaseLogDto) {
    return this.cpd.addCase(a, dto);
  }

  @Put('cases/:id')
  updateCase(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: SaveCaseLogDto,
  ) {
    return this.cpd.updateCase(a, id, dto);
  }

  @Delete('cases/:id')
  removeCase(@PartnerCtx() a: PartnerActor, @Param('id') id: string) {
    return this.cpd.removeCase(a, id);
  }

  @Get('order-sets')
  @ApiOperation({
    summary:
      'My order sets (Rx protocols): diagnosis, medicines, investigations and advice',
  })
  listOrderSets(@PartnerCtx() a: PartnerActor) {
    return this.orderSets.list(a);
  }

  @Post('order-sets')
  createOrderSet(@PartnerCtx() a: PartnerActor, @Body() dto: SaveOrderSetDto) {
    return this.orderSets.create(a, dto);
  }

  @Put('order-sets/:id')
  updateOrderSet(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: SaveOrderSetDto,
  ) {
    return this.orderSets.update(a, id, dto);
  }

  @Delete('order-sets/:id')
  deleteOrderSet(@PartnerCtx() a: PartnerActor, @Param('id') id: string) {
    return this.orderSets.remove(a, id);
  }

  @Get('notes')
  notes(
    @PartnerCtx() a: PartnerActor,
    @Query('q') q?: string,
    @Query('tag') tag?: string,
  ) {
    return this.vault.notes(a, { ...(q && { q }), ...(tag && { tag }) });
  }

  @Post('notes')
  createNote(@PartnerCtx() a: PartnerActor, @Body() dto: SaveVaultNoteDto) {
    return this.vault.createNote(a, dto);
  }

  @Put('notes/:id')
  updateNote(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: SaveVaultNoteDto,
  ) {
    return this.vault.updateNote(a, id, dto);
  }

  @Delete('notes/:id')
  deleteNote(@PartnerCtx() a: PartnerActor, @Param('id') id: string) {
    return this.vault.deleteNote(a, id);
  }

  @Get('files')
  files(@PartnerCtx() a: PartnerActor) {
    return this.vault.files(a);
  }

  @Post('files')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: VAULT_LIMITS.fileBytes },
    }),
  )
  upload(
    @PartnerCtx() a: PartnerActor,
    @UploadedFile() file: Express.Multer.File,
    @Body('tags') tags?: string,
  ) {
    return this.vault.upload(a, file, tags ? tags.split(',') : undefined);
  }

  @Get('files/:id')
  async download(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const f = await this.vault.download(a, id);
    sendDownload(res, f.buffer, f.name, f.mimeType, true);
  }

  @Delete('files/:id')
  deleteFile(@PartnerCtx() a: PartnerActor, @Param('id') id: string) {
    return this.vault.deleteFile(a, id);
  }

  @Get('research')
  @ApiOperation({
    summary:
      'Search PubMed, Europe PMC, Cochrane and guidelines (via the free Europe PMC API)',
  })
  research(@Query() q: ResearchQueryDto) {
    return this.vault.research(q);
  }

  @Get('pulse')
  @ApiOperation({
    summary:
      'Newest guideline or trial, MHRA drug safety update and a recent Cochrane review to read',
  })
  pulse() {
    return this.vault.pulse();
  }

  @Get('drug-names')
  @ApiOperation({ summary: 'Generic and brand names the drug checker knows' })
  drugNames() {
    return this.vault.drugNames();
  }

  @Post('drug-check')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Serious interactions and duplicates among medicines (no patient involved)',
  })
  drugCheck(@Body() dto: DrugCheckDto) {
    return this.vault.drugCheck(dto);
  }

  @Get('export')
  @ApiOperation({
    summary:
      'Everything in the vault as a ZIP (Markdown notes + files) to take along',
  })
  async exportZip(@PartnerCtx() a: PartnerActor, @Res() res: Response) {
    const { buffer, fileName } = await this.vault.exportZip(a);
    sendDownload(res, buffer, fileName, 'application/zip');
  }

  @Post('import')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: VAULT_LIMITS.importBytes },
    }),
  )
  importZip(
    @PartnerCtx() a: PartnerActor,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.vault.importZip(a, file);
  }
}
