import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Ip,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AppContentLimit } from '../auth/auth-throttle';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { adminActor } from '../common/admin-actor';
import { AdminArea } from '../common/decorators/admin-area.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { UserRole } from '../core/users/schemas/user.schema';
import {
  BrowseVedaDto,
  CreateVedaDto,
  ListVedaDto,
  PublishVedaDto,
  SaveVedaDto,
  TakeDownVedaDto,
  VedaRevDto,
} from './dto/veda.dto';
import { VedaService } from './veda.service';

/** General health information, the same for everyone: no sign-in needed. */
@ApiTags('Knowledge Hub')
@AppContentLimit()
@Controller('veda')
export class VedaController {
  constructor(private readonly veda: VedaService) {}

  @Get()
  @ApiOperation({
    summary:
      'Entries verified by AYUVA’s medical team, A to Z, and how many each tab has',
  })
  browse(@Query() q: BrowseVedaDto) {
    return this.veda.browse(q);
  }
}

@ApiTags('Admin - AYUVA Veda')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@AdminArea('content')
@Controller('admin/veda')
export class AdminVedaController {
  constructor(private readonly veda: VedaService) {}

  @Get()
  @ApiOperation({ summary: 'All entries with their drafts, A to Z' })
  list(@CurrentUser() user: JwtPayload, @Query() q: ListVedaDto) {
    return this.veda.list(adminActor(user), q);
  }

  @Post()
  @ApiOperation({ summary: 'Add an entry, as a draft' })
  create(
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Body() dto: CreateVedaDto,
  ) {
    return this.veda.create(adminActor(user, ip), dto);
  }

  @Post('samples')
  @HttpCode(200)
  @ApiOperation({ summary: 'Add the app’s sample entries as drafts' })
  samples(@CurrentUser() user: JwtPayload, @Ip() ip: string) {
    return this.veda.addSamples(adminActor(user, ip));
  }

  @Put(':id')
  @ApiOperation({ summary: 'Save the draft; the published text stays' })
  save(
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Param('id') id: string,
    @Body() dto: SaveVedaDto,
  ) {
    return this.veda.save(adminActor(user, ip), id, dto);
  }

  @Post(':id/publish')
  @HttpCode(200)
  @ApiOperation({ summary: 'Publish the draft, with who verified it' })
  publish(
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Param('id') id: string,
    @Body() dto: PublishVedaDto,
  ) {
    return this.veda.publish(adminActor(user, ip), id, dto);
  }

  @Post(':id/take-down')
  @HttpCode(200)
  takeDown(
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Param('id') id: string,
    @Body() dto: TakeDownVedaDto,
  ) {
    return this.veda.takeDown(adminActor(user, ip), id, dto);
  }

  @Post(':id/discard')
  @HttpCode(200)
  @ApiOperation({ summary: 'Go back to the published text' })
  discard(
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Param('id') id: string,
    @Body() dto: VedaRevDto,
  ) {
    return this.veda.discard(adminActor(user, ip), id, dto.rev);
  }

  @Delete(':id')
  remove(
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Param('id') id: string,
    @Query() q: VedaRevDto,
  ) {
    return this.veda.remove(adminActor(user, ip), id, q.rev);
  }
}
