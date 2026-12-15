import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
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
import { PartnerSetupService } from './partner-setup.service';

/** The dashboard's Quick Start card for whoever sets the organisation up. */
@ApiTags('Partner - Setup')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PartnerPermGuard)
@Roles(UserRole.PARTNER)
@Controller('partner/setup-progress')
export class PartnerSetupController {
  constructor(private readonly setup: PartnerSetupService) {}

  @Get()
  @RequirePerm(Perm.ORG_SETTINGS)
  @ApiOperation({
    summary:
      'Quick Start: letterhead set up, doctors / wards / tests added, first patient booked',
  })
  progress(@PartnerCtx() a: PartnerActor) {
    return this.setup.progress(a);
  }
}
