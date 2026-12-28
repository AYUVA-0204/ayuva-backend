import {
  Body,
  Controller,
  Get,
  HttpCode,
  Ip,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SupportLimit } from '../auth/auth-throttle';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { adminActor } from '../common/admin-actor';
import { AdminArea } from '../common/decorators/admin-area.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { UserRole } from '../core/users/schemas/user.schema';
import {
  PartnerCtx,
  PartnerPermGuard,
} from '../partner/rbac/partner-perm.guard';
import type { PartnerActor } from '../partner/rbac/partner-perm.guard';
import {
  AskPortalHelpDto,
  FindBillDto,
  OpenTicketDto,
  QueueQueryDto,
  ResolveTicketDto,
  SendMessageDto,
  SendReceiptDto,
  SupportRefundDto,
} from './dto/support.dto';
import { portalAnswer } from './portal-help';
import { SupportDeskService } from './support-desk.service';
import { SupportTicketsService, type Asker } from './support-tickets.service';

/**
 * Live support from the patient app. Always the signed-in person's own chat,
 * whichever family profile is on screen.
 */
@ApiTags('Support')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.PATIENT)
@SupportLimit()
@Controller('support/tickets')
export class SupportController {
  constructor(private readonly tickets: SupportTicketsService) {}

  private asker(user: JwtPayload, ip?: string): Asker {
    return { userId: user.sub, source: 'app', ip };
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Hand the chat to AYUVA’s support team, with what was said so far. An open chat is returned as it is.',
  })
  open(
    @CurrentUser() user: JwtPayload,
    @Body() dto: OpenTicketDto,
    @Ip() ip: string,
  ) {
    return this.tickets.open(this.asker(user, ip), dto);
  }

  @Get('current')
  @ApiOperation({
    summary: 'The open chat, or one closed while they were away',
  })
  current(@CurrentUser() user: JwtPayload) {
    return this.tickets.current(this.asker(user));
  }

  @Get(':id')
  get(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.tickets.get(this.asker(user), id);
  }

  @Post(':id/messages')
  @HttpCode(200)
  send(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SendMessageDto,
  ) {
    return this.tickets.send(this.asker(user), id, dto.text);
  }

  @Post(':id/seen')
  @HttpCode(200)
  seen(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.tickets.seen(this.asker(user), id);
  }

  @Post(':id/close')
  @HttpCode(200)
  close(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Ip() ip: string,
  ) {
    return this.tickets.close(this.asker(user, ip), id);
  }
}

/** The Partner Portal's help panel: a rule-based guide to the portal, then AYUVA's team. */
@ApiTags('Partner - help')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PartnerPermGuard)
@Roles(UserRole.PARTNER)
@SupportLimit()
@Controller('partner/support')
export class PartnerSupportController {
  constructor(private readonly tickets: SupportTicketsService) {}

  private asker(a: PartnerActor): Asker {
    return {
      userId: a.userId,
      source: 'portal',
      name: a.member.fullName,
      role: a.role,
      provider: a.provider,
      ip: a.ip,
    };
  }

  @Post('ask')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Where something is in the portal; `handoff` when it needs a person',
  })
  ask(@PartnerCtx() a: PartnerActor, @Body() dto: AskPortalHelpDto) {
    return portalAnswer(
      dto.text,
      { orgType: a.orgType, permissions: a.permissions },
      dto.previous,
    );
  }

  @Post('tickets')
  @HttpCode(200)
  open(@PartnerCtx() a: PartnerActor, @Body() dto: OpenTicketDto) {
    return this.tickets.open(this.asker(a), dto);
  }

  @Get('tickets/current')
  current(@PartnerCtx() a: PartnerActor) {
    return this.tickets.current(this.asker(a));
  }

  @Get('tickets/:id')
  get(@PartnerCtx() a: PartnerActor, @Param('id') id: string) {
    return this.tickets.get(this.asker(a), id);
  }

  @Post('tickets/:id/messages')
  @HttpCode(200)
  send(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: SendMessageDto,
  ) {
    return this.tickets.send(this.asker(a), id, dto.text);
  }

  @Post('tickets/:id/seen')
  @HttpCode(200)
  seen(@PartnerCtx() a: PartnerActor, @Param('id') id: string) {
    return this.tickets.seen(this.asker(a), id);
  }

  @Post('tickets/:id/close')
  @HttpCode(200)
  close(@PartnerCtx() a: PartnerActor, @Param('id') id: string) {
    return this.tickets.close(this.asker(a), id);
  }
}

/** Operations Desk: the live support inbox. */
@ApiTags('Admin - Live support')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@AdminArea('operations')
@Controller('admin/operations/support/tickets')
export class AdminSupportController {
  constructor(private readonly desk: SupportDeskService) {}

  @Get()
  @ApiOperation({ summary: 'The queue, with counts for each filter' })
  queue(@CurrentUser() user: JwtPayload, @Query() q: QueueQueryDto) {
    return this.desk.queue(adminActor(user), q);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'One chat with the bot transcript and context card',
  })
  detail(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Ip() ip: string,
  ) {
    return this.desk.detail(adminActor(user, ip), id);
  }

  @Post(':id/seen')
  @HttpCode(200)
  seen(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.desk.seen(adminActor(user), id);
  }

  @Post(':id/take-over')
  @HttpCode(200)
  takeOver(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Ip() ip: string,
  ) {
    return this.desk.takeOver(adminActor(user, ip), id);
  }

  @Post(':id/messages')
  @HttpCode(200)
  reply(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SendMessageDto,
    @Ip() ip: string,
  ) {
    return this.desk.reply(adminActor(user, ip), id, dto.text);
  }

  @Post(':id/resolve')
  @HttpCode(200)
  resolve(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: ResolveTicketDto,
    @Ip() ip: string,
  ) {
    return this.desk.resolve(adminActor(user, ip), id, dto.note);
  }

  @Get(':id/bills')
  @ApiOperation({ summary: 'Find a bill by its number, within this chat' })
  findBill(@Param('id') id: string, @Query() q: FindBillDto) {
    return this.desk.findBill(id, q.number);
  }

  @Post(':id/receipt-link')
  @HttpCode(200)
  @ApiOperation({ summary: 'A 7-day receipt link to the patient’s WhatsApp' })
  sendReceipt(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SendReceiptDto,
    @Ip() ip: string,
  ) {
    return this.desk.sendReceipt(adminActor(user, ip), id, dto);
  }

  @Post(':id/refund')
  @HttpCode(200)
  @ApiOperation({ summary: 'Record a refund (needs the Payments module too)' })
  refund(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SupportRefundDto,
    @Ip() ip: string,
  ) {
    return this.desk.refund(adminActor(user, ip), id, dto);
  }
}
