import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import type { Response } from 'express';
import { CodeLimit, PublicLinkLimit } from '../../auth/auth-throttle';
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
import { ScanInvitesService } from './scan-invites.service';

const INVITE_HOURS = [1, 4, 24];

class CreateScanInviteDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  guestName: string;

  @Type(() => Number)
  @IsInt()
  @IsIn(INVITE_HOURS)
  hours: number;
}

class OpenScanDto {
  @IsString()
  @Matches(/^\d{6}$/, { message: 'Enter the 6-digit code' })
  code: string;
}

@ApiTags('Partner - Lab')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PartnerPermGuard)
@Roles(UserRole.PARTNER)
@RequirePerm(Perm.LAB_REPORTS_RELEASE)
@Controller('partner/lab')
export class ScanInvitesController {
  constructor(private readonly invites: ScanInvitesService) {}

  @Get('orders/:id/invites')
  list(@PartnerCtx() a: PartnerActor, @Param('id') id: string) {
    return this.invites.list(a, id);
  }

  @Post('orders/:id/invites')
  @ApiOperation({
    summary:
      'Invite a specialist outside the organisation to see this scan without the patient’s details',
  })
  create(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Body() dto: CreateScanInviteDto,
  ) {
    return this.invites.create(a, id, dto.guestName, dto.hours);
  }

  @Delete('invites/:id')
  end(@PartnerCtx() a: PartnerActor, @Param('id') id: string) {
    return this.invites.end(a, id);
  }
}

/** The invited specialist: no account, a link plus a code. */
@ApiTags('Public - shared scans')
@Controller('public/scans')
export class PublicScansController {
  constructor(private readonly invites: ScanInvitesService) {}

  @Get('images/:fileId')
  async image(
    @Headers('authorization') auth: string | undefined,
    @Param('fileId') fileId: string,
    @Query('part') part: string | undefined,
    @Res() res: Response,
  ) {
    const buffer = await this.invites.image(
      auth?.replace(/^Bearer /, ''),
      fileId,
      part === 'header',
    );
    res
      .type('application/dicom')
      .set('Cache-Control', 'private, no-store')
      .send(buffer);
  }

  @Get(':token')
  @PublicLinkLimit()
  info(@Param('token') token: string) {
    return this.invites.info(token);
  }

  @Post(':token/open')
  @HttpCode(200)
  @CodeLimit()
  open(@Param('token') token: string, @Body() dto: OpenScanDto) {
    return this.invites.open(token, dto.code);
  }
}
