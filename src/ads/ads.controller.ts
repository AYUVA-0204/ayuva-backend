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
import { AppContentLimit } from '../auth/auth-throttle';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '../auth/guards/optional-jwt-auth.guard';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { adminActor } from '../common/admin-actor';
import { AdminArea } from '../common/decorators/admin-area.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { UserRole } from '../core/users/schemas/user.schema';
import { AdTargetsService } from './ad-targets.service';
import { AdminAdsService } from './admin-ads.service';
import { AdsService } from './ads.service';
import {
  ActiveAdsDto,
  AdEventsDto,
  AdPeriodDto,
  AdRevDto,
  AdTargetSearchDto,
  CreateAdDto,
  SaveAdDto,
} from './dto/ads.dto';

@ApiTags('App banners')
@AppContentLimit()
@Controller('ads')
export class AdsController {
  constructor(private readonly ads: AdsService) {}

  @Get('active')
  @UseGuards(OptionalJwtAuthGuard)
  @ApiOperation({
    summary: 'The banners running now, for this person’s region',
  })
  active(@Query() q: ActiveAdsDto, @CurrentUser() user?: JwtPayload) {
    return this.ads.active(q, user?.sub);
  }

  @Get('images/:id')
  async image(@Param('id') id: string, @Res() res: Response) {
    const { mime, data } = await this.ads.image(id);
    res
      .type(mime)
      // A changed picture gets a new address, so phones may keep this one.
      .set('Cache-Control', 'public, max-age=31536000, immutable')
      .send(data);
  }

  @Post('events')
  @HttpCode(204)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.PATIENT)
  @ApiOperation({ summary: 'Banners this person saw or tapped' })
  events(@CurrentUser() user: JwtPayload, @Body() { events }: AdEventsDto) {
    return this.ads.count(user.sub, events);
  }
}

@ApiTags('Admin - Growth Studio Ads')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@AdminArea('ads')
@Controller('admin/ads')
export class AdminAdsController {
  constructor(
    private readonly ads: AdminAdsService,
    private readonly targets: AdTargetsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'All banners with their results' })
  list(@CurrentUser() user: JwtPayload, @Query() { days }: AdPeriodDto) {
    return this.ads.list(adminActor(user), days);
  }

  @Get('targets')
  @ApiOperation({ summary: 'What a banner can open, by name or ID' })
  search(@Query() q: AdTargetSearchDto) {
    return this.targets.search(q);
  }

  @Get('targets/:testId/labs')
  @ApiOperation({ summary: 'The labs where a test can be booked' })
  labs(@Param('testId') testId: string) {
    return this.targets.labsFor(testId);
  }

  @Post('images')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 1024 * 1024 },
    }),
  )
  addImage(@UploadedFile() file?: Express.Multer.File) {
    return this.ads.addImage(file);
  }

  @Post()
  @ApiOperation({ summary: 'Add a banner, as a draft' })
  create(
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Body() dto: CreateAdDto,
  ) {
    return this.ads.create(adminActor(user, ip), dto);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Save it; a running banner changes in the app' })
  save(
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Param('id') id: string,
    @Body() dto: SaveAdDto,
  ) {
    return this.ads.save(adminActor(user, ip), id, dto);
  }

  @Post(':id/launch')
  @HttpCode(200)
  launch(
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Param('id') id: string,
    @Body() { rev }: AdRevDto,
  ) {
    return this.ads.launch(adminActor(user, ip), id, rev);
  }

  @Post(':id/pause')
  @HttpCode(200)
  pause(
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Param('id') id: string,
    @Body() { rev }: AdRevDto,
  ) {
    return this.ads.pause(adminActor(user, ip), id, rev);
  }

  @Delete(':id')
  remove(
    @CurrentUser() user: JwtPayload,
    @Ip() ip: string,
    @Param('id') id: string,
    @Query() { rev }: AdRevDto,
  ) {
    return this.ads.remove(adminActor(user, ip), id, rev);
  }

  @Get(':id/days')
  byDay(@Param('id') id: string, @Query() { days }: AdPeriodDto) {
    return this.ads.byDay(id, days);
  }

  @Get(':id/report.pdf')
  @ApiOperation({ summary: 'The results as a PDF for the sponsor' })
  async report(
    @Param('id') id: string,
    @Query() { days }: AdPeriodDto,
    @Res() res: Response,
  ) {
    const pdf = await this.ads.report(id, days);
    res
      .type('application/pdf')
      .set('Content-Disposition', 'attachment; filename="banner-report.pdf"')
      .send(pdf);
  }
}
