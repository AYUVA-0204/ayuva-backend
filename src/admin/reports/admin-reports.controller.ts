import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminArea } from '../../common/decorators/admin-area.decorator';
import { UserRole } from '../../core/users/schemas/user.schema';
import { AdminReportsService } from './admin-reports.service';
import { QueryAdminReportsDto } from './dto/query-admin-reports.dto';
import { AdminReportResponseDto } from './dto/admin-report-response.dto';

@ApiTags('Admin - Reports')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@AdminArea('reports')
// The document itself opens through POST /admin/records/:id/view, which logs a reason.
@Controller('admin/reports')
export class AdminReportsController {
  constructor(private readonly adminReportsService: AdminReportsService) {}

  @Get()
  @ApiOperation({
    summary:
      'Report queue joining MedicalRecord + ReportInterpretation, filterable by status/type (FR-16.1)',
  })
  @ApiOkResponse({ type: [AdminReportResponseDto] })
  findAll(
    @Query() query: QueryAdminReportsDto,
  ): Promise<AdminReportResponseDto[]> {
    return this.adminReportsService.findAll(query);
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'Single report detail — MedicalRecord + its AI interpretation, if any (FR-16.2)',
  })
  @ApiOkResponse({ type: AdminReportResponseDto })
  findOne(@Param('id') id: string): Promise<AdminReportResponseDto> {
    return this.adminReportsService.findOne(id);
  }
}
