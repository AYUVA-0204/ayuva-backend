import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { UserRole } from '../../core/users/schemas/user.schema';
import { sendPdf } from '../hospital/send-pdf';
import {
  PartnerCtx,
  PartnerPermGuard,
  RequireAnyPerm,
  RequirePerm,
} from '../rbac/partner-perm.guard';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import { Perm } from '../rbac/partner-permissions';
import { BloodDispatchService } from './blood-dispatch.service';
import { BloodRequestsService } from './blood-requests.service';
import { BloodStockService } from './blood-stock.service';
import { BloodStorageService } from './blood-storage.service';
import { BloodTransfusionService } from './blood-transfusion.service';
import {
  AcknowledgeDto,
  BagCheckDto,
  BagDto,
  BloodSettingsDto,
  CancelRequestDto,
  CreateStorageDto,
  CrossMatchDto,
  DiscardBagDto,
  DispatchDto,
  DonationsQueryDto,
  EndTransfusionDto,
  IssueBagDto,
  MoveBagDto,
  PatientQueryDto,
  PayInvoiceDto,
  ReadingsQueryDto,
  ReceiveBagDto,
  RegisterDonationDto,
  ReleaseDonationDto,
  RequestBloodDto,
  RequestsQueryDto,
  ReturnBagDto,
  ScreeningResultDto,
  SensorReadingsDto,
  StartTransfusionDto,
  SuggestionsQueryDto,
  TemperatureDto,
  TransfusionVitalsDto,
  UnitsQueryDto,
  UpdateStorageDto,
} from './dto/blood-bank.dto';

@ApiTags('Partner - Blood Bank')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PartnerPermGuard)
@Roles(UserRole.PARTNER)
@Controller('partner/blood-bank')
export class BloodBankController {
  constructor(
    private readonly stock: BloodStockService,
    private readonly storage: BloodStorageService,
    private readonly requests: BloodRequestsService,
    private readonly transfusions: BloodTransfusionService,
    private readonly dispatches: BloodDispatchService,
  ) {}

  // ── Stock and cold chain ──

  @Get('stock')
  @RequirePerm(Perm.BLOOD_VIEW)
  @ApiOperation({ summary: 'Bags in stock by blood group and component' })
  overview(@PartnerCtx() a: PartnerActor) {
    return this.stock.overview(a);
  }

  @Get('units')
  @RequirePerm(Perm.BLOOD_VIEW)
  units(@PartnerCtx() a: PartnerActor, @Query() q: UnitsQueryDto) {
    return this.stock.units(a, q);
  }

  @Post('units')
  @RequirePerm(Perm.BLOOD_MANAGE)
  @ApiOperation({
    summary: 'A bag from another blood bank, screened there: straight to stock',
  })
  receive(@PartnerCtx() a: PartnerActor, @Body() dto: ReceiveBagDto) {
    return this.stock.receiveBag(a, dto);
  }

  @Post('units/:id/move')
  @HttpCode(200)
  @RequirePerm(Perm.BLOOD_MANAGE)
  move(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: MoveBagDto,
  ) {
    return this.stock.moveBag(a, id, dto);
  }

  @Post('units/:id/discard')
  @HttpCode(200)
  @RequirePerm(Perm.BLOOD_MANAGE)
  discard(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: DiscardBagDto,
  ) {
    return this.stock.discard(a, id, dto);
  }

  @Get('storage')
  @RequirePerm(Perm.BLOOD_VIEW)
  @ApiOperation({ summary: 'Fridges, freezers and agitators: temperature now' })
  storages(@PartnerCtx() a: PartnerActor) {
    return this.storage.list(a);
  }

  @Post('storage')
  @RequirePerm(Perm.BLOOD_MANAGE, Perm.ORG_SETTINGS)
  addStorage(@PartnerCtx() a: PartnerActor, @Body() dto: CreateStorageDto) {
    return this.storage.create(a, dto);
  }

  @Patch('storage/:id')
  @RequirePerm(Perm.BLOOD_MANAGE, Perm.ORG_SETTINGS)
  updateStorage(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: UpdateStorageDto,
  ) {
    return this.storage.update(a, id, dto);
  }

  @Post('storage/:id/sensor-key')
  @HttpCode(200)
  @RequirePerm(Perm.BLOOD_MANAGE, Perm.ORG_SETTINGS)
  @ApiOperation({ summary: 'A new sensor key, shown this once' })
  sensorKey(@PartnerCtx() a: PartnerActor, @Param('id') id: string) {
    return this.storage.sensorKey(a, id);
  }

  @Get('storage/:id/readings')
  @RequirePerm(Perm.BLOOD_VIEW)
  readings(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Query() q: ReadingsQueryDto,
  ) {
    return this.storage.readings(a, id, q.hours ?? 24);
  }

  @Post('storage/:id/readings')
  @HttpCode(200)
  @RequirePerm(Perm.BLOOD_MANAGE)
  @ApiOperation({ summary: 'Write down a temperature read by hand' })
  logReading(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: TemperatureDto,
  ) {
    return this.storage.logReading(a, id, dto);
  }

  @Post('storage/:id/acknowledge')
  @HttpCode(200)
  @RequirePerm(Perm.BLOOD_MANAGE)
  acknowledge(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: AcknowledgeDto,
  ) {
    return this.storage.acknowledge(a, id, dto.note);
  }

  // ── Donors and screening: blood bank staff only ──

  @Get('donations')
  @RequirePerm(Perm.BLOOD_MANAGE)
  donations(@PartnerCtx() a: PartnerActor, @Query() q: DonationsQueryDto) {
    return this.stock.donations(a, q);
  }

  @Post('donations')
  @RequirePerm(Perm.BLOOD_MANAGE)
  @ApiOperation({ summary: 'Log a donation; its bags start in quarantine' })
  donate(@PartnerCtx() a: PartnerActor, @Body() dto: RegisterDonationDto) {
    return this.stock.registerDonation(a, dto);
  }

  @Post('donations/:id/tests')
  @HttpCode(200)
  @RequirePerm(Perm.BLOOD_MANAGE)
  test(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: ScreeningResultDto,
  ) {
    return this.stock.recordTest(a, id, dto);
  }

  @Post('donations/:id/release')
  @HttpCode(200)
  @RequirePerm(Perm.BLOOD_MANAGE)
  @ApiOperation({
    summary:
      'Quarantine → stock, whole or split into components; refused unless all five are non-reactive',
  })
  releaseDonation(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() { splitInto }: ReleaseDonationDto,
  ) {
    return splitInto
      ? this.stock.split(a, id, splitInto)
      : this.stock.release(a, id);
  }

  // ── Requests, cross-match, issue ──

  @Get('requests')
  @RequirePerm(Perm.BLOOD_VIEW)
  list(@PartnerCtx() a: PartnerActor, @Query() q: RequestsQueryDto) {
    return this.requests.list(a, q);
  }

  @Post('requests')
  @RequireAnyPerm(Perm.BLOOD_REQUEST, Perm.BLOOD_MANAGE)
  request(@PartnerCtx() a: PartnerActor, @Body() dto: RequestBloodDto) {
    return this.requests.request(a, dto);
  }

  @Get('requests/:id/bags')
  @RequirePerm(Perm.BLOOD_MANAGE)
  @ApiOperation({ summary: 'Bags that suit the patient, own group first' })
  suggestions(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Query() q: SuggestionsQueryDto,
  ) {
    return this.requests.suggestions(a, id, q.group);
  }

  @Post('requests/:id/cross-match')
  @HttpCode(200)
  @RequirePerm(Perm.BLOOD_MANAGE)
  crossMatch(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: CrossMatchDto,
  ) {
    return this.requests.crossMatch(a, id, dto);
  }

  @Post('requests/:id/issue')
  @HttpCode(200)
  @RequirePerm(Perm.BLOOD_MANAGE)
  issue(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: IssueBagDto,
  ) {
    return this.requests.issue(a, id, dto.bagNo, dto.handedTo);
  }

  @Post('requests/:id/release')
  @HttpCode(200)
  @RequirePerm(Perm.BLOOD_MANAGE)
  release(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: BagDto,
  ) {
    return this.requests.release(a, id, dto.bagNo);
  }

  @Post('requests/:id/return')
  @HttpCode(200)
  @RequirePerm(Perm.BLOOD_MANAGE)
  takeBack(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: ReturnBagDto,
  ) {
    return this.requests.takeBack(a, id, dto.bagNo, dto.coldChainKept);
  }

  @Post('requests/:id/cancel')
  @HttpCode(200)
  @RequireAnyPerm(Perm.BLOOD_REQUEST, Perm.BLOOD_MANAGE)
  cancel(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: CancelRequestDto,
  ) {
    return this.requests.cancel(a, id, dto.reason);
  }

  // ── Bedside check and transfusion ──

  @Post('check')
  @HttpCode(200)
  @RequirePerm(Perm.BLOOD_REQUEST)
  @ApiOperation({ summary: 'Is this bag for this patient?' })
  check(@PartnerCtx() a: PartnerActor, @Body() dto: BagCheckDto) {
    return this.transfusions.check(a, dto);
  }

  @Get('transfusions')
  @RequirePerm(Perm.BLOOD_VIEW)
  transfusionList(@PartnerCtx() a: PartnerActor, @Query() q: PatientQueryDto) {
    return this.transfusions.list(a, q);
  }

  @Post('transfusions')
  @RequirePerm(Perm.BLOOD_REQUEST)
  @ApiOperation({
    summary: 'Start: runs every check again, then bills the bag',
  })
  start(@PartnerCtx() a: PartnerActor, @Body() dto: StartTransfusionDto) {
    return this.transfusions.start(a, dto);
  }

  @Post('transfusions/:id/vitals')
  @HttpCode(200)
  @RequirePerm(Perm.BLOOD_REQUEST)
  vitals(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: TransfusionVitalsDto,
  ) {
    return this.transfusions.logVitals(a, id, dto);
  }

  @Post('transfusions/:id/end')
  @HttpCode(200)
  @RequirePerm(Perm.BLOOD_REQUEST)
  end(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: EndTransfusionDto,
  ) {
    return this.transfusions.end(a, id, dto);
  }

  // ── Other hospitals: dispatch and invoices ──

  @Post('requests/:id/dispatch')
  @HttpCode(200)
  @RequirePerm(Perm.BLOOD_MANAGE)
  dispatch(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: DispatchDto,
  ) {
    return this.dispatches.dispatch(a, id, dto.handedTo);
  }

  @Post('requests/:id/invoice')
  @RequirePerm(Perm.BLOOD_MANAGE)
  invoiceLater(@PartnerCtx() a: PartnerActor, @Param('id') id: string) {
    return this.dispatches.invoiceLater(a, id);
  }

  @Get('invoices')
  @RequireAnyPerm(Perm.BLOOD_MANAGE, Perm.CLAIMS_MANAGE)
  invoices(@PartnerCtx() a: PartnerActor) {
    return this.dispatches.list(a);
  }

  @Get('invoices/:id/pdf')
  @RequireAnyPerm(Perm.BLOOD_MANAGE, Perm.CLAIMS_MANAGE)
  async invoicePdf(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    sendPdf(res, await this.dispatches.pdf(a, id));
  }

  @Post('invoices/:id/pay')
  @HttpCode(200)
  @RequireAnyPerm(Perm.BLOOD_MANAGE, Perm.CLAIMS_MANAGE)
  pay(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: PayInvoiceDto,
  ) {
    return this.dispatches.pay(a, id, dto);
  }

  @Post('invoices/:id/void')
  @HttpCode(200)
  @RequireAnyPerm(Perm.BLOOD_MANAGE, Perm.CLAIMS_MANAGE)
  voidInvoice(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: CancelRequestDto,
  ) {
    return this.dispatches.void(a, id, dto.reason);
  }

  // ── Settings ──

  @Get('settings')
  @RequirePerm(Perm.BLOOD_VIEW)
  settings(@PartnerCtx() a: PartnerActor) {
    return this.stock.settingsView(a);
  }

  @Patch('settings')
  @RequirePerm(Perm.BLOOD_MANAGE, Perm.ORG_SETTINGS)
  saveSettings(@PartnerCtx() a: PartnerActor, @Body() dto: BloodSettingsDto) {
    return this.stock.saveSettings(a, dto);
  }
}

/** Where fridge and freezer sensors post their readings, each with its own key. */
@ApiTags('Blood Bank sensors')
@Controller('blood-bank')
export class BloodSensorController {
  constructor(private readonly storage: BloodStorageService) {}

  @Post('temperatures')
  @HttpCode(200)
  @ApiHeader({ name: 'x-sensor-key', required: true })
  ingest(
    @Headers('x-sensor-key') key: string | undefined,
    @Body() dto: SensorReadingsDto,
  ) {
    return this.storage.ingest(key, dto.readings);
  }
}
