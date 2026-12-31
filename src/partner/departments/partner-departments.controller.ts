import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { UserRole } from '../../core/users/schemas/user.schema';
import {
  PartnerCtx,
  PartnerPermGuard,
  RequirePerm,
} from '../rbac/partner-perm.guard';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import { Perm } from '../rbac/partner-permissions';
import {
  AddDepartmentDto,
  MergeDepartmentDto,
  RemoveDepartmentDto,
} from './department.dto';
import { PartnerDepartmentsService } from './partner-departments.service';

@ApiTags('Partner - Departments')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PartnerPermGuard)
@Roles(UserRole.PARTNER)
@RequirePerm(Perm.STAFF_MANAGE)
@Controller('partner/departments')
export class PartnerDepartmentsController {
  constructor(private readonly departments: PartnerDepartmentsService) {}

  @Get()
  @ApiOperation({
    summary: 'Departments on the list or in use, and old names to tidy up',
  })
  list(@PartnerCtx() a: PartnerActor) {
    return this.departments.list(a);
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({ summary: 'Add a standard or custom department' })
  add(@PartnerCtx() a: PartnerActor, @Body() dto: AddDepartmentDto) {
    return this.departments.add(a, dto);
  }

  @Post('merge')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rename a department everywhere it is used' })
  merge(@PartnerCtx() a: PartnerActor, @Body() dto: MergeDepartmentDto) {
    return this.departments.merge(a, dto.from, dto.into);
  }

  // The name is a query parameter because names have slashes ("Emergency & Trauma Medicine (Casualty / A&E)").
  @Delete()
  @ApiOperation({ summary: 'Take a department nobody works in off the list' })
  remove(@PartnerCtx() a: PartnerActor, @Query() q: RemoveDepartmentDto) {
    return this.departments.remove(a, q.name);
  }
}
