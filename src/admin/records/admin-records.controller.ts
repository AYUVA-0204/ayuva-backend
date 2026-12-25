import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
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
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { UserRole } from '../../core/users/schemas/user.schema';
import { AdminRecordsService } from './admin-records.service';
import { QueryAdminRecordsDto } from './dto/query-admin-records.dto';
import { ClientIp } from '../../common/request-context/client-ip.decorator';
import { AdminRecordResponseDto } from './dto/admin-record-response.dto';
import {
  ChangeRecordTypeDto,
  ReprocessRecordDto,
  ViewRecordDto,
} from './dto/admin-record-actions.dto';

@ApiTags('Admin - Medical Records')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@AdminArea('records')
@Controller('admin/records')
export class AdminRecordsController {
  constructor(private readonly adminRecordsService: AdminRecordsService) {}

  @Get()
  @ApiOperation({ summary: 'Medical records list (FR-5.7)' })
  @ApiOkResponse({ type: [AdminRecordResponseDto] })
  findAll(@Query() query: QueryAdminRecordsDto): Promise<AdminRecordResponseDto[]> {
    return this.adminRecordsService.findAll(query);
  }

  @Get('governance/consents')
  @ApiOperation({ summary: 'Patient consent grants and revocations' })
  getConsents() {
    return this.adminRecordsService.getConsents();
  }

  @Get('governance/access-logs')
  @ApiOperation({ summary: 'Provider record access audit logs' })
  getAccessLogs() {
    return this.adminRecordsService.getAccessLogs();
  }

  @Post(':id/archive')
  @ApiOperation({ summary: 'Archive a medical record' })
  archive(@Param('id') id: string) {
    return this.adminRecordsService.archive(id);
  }

  @Post(':id/reprocess')
  @ApiOperation({
    summary:
      'Read a document again (details, type, explanation) — refused (403) while the record has no consent token',
  })
  reprocess(
    @Param('id') id: string,
    @CurrentUser() user: JwtPayload,
    @Body() dto?: ReprocessRecordDto,
  ) {
    return this.adminRecordsService.reprocess(id, user.sub, dto?.reason);
  }

  // Medical Report Management opens documents through these two as well.
  @Post(':id/view')
  @HttpCode(200)
  @AdminArea('records', 'reports')
  @ApiOperation({
    summary:
      'Open a document with a reason, kept in Provider Access Logs; returns the viewId its file needs',
  })
  view(
    @Param('id') id: string,
    @Body() dto: ViewRecordDto,
    @CurrentUser() user: JwtPayload,
    @ClientIp() ip: string | undefined,
  ) {
    return this.adminRecordsService.view(id, user.sub, dto.reason, ip);
  }

  @Get(':id/file')
  @AdminArea('records', 'reports')
  @ApiOperation({
    summary: 'The document itself, for a view logged in the last 10 minutes',
  })
  async file(
    @Param('id') id: string,
    @Query('view') view: string | undefined,
    @CurrentUser() user: JwtPayload,
  ): Promise<StreamableFile> {
    const { buffer, mimeType } = await this.adminRecordsService.file(
      id,
      view,
      user.sub,
    );
    return new StreamableFile(buffer, {
      type: mimeType,
      disposition: 'inline',
    });
  }

  @Patch(':id/type')
  @ApiOperation({
    summary: 'File a wrongly tagged document under the right type',
  })
  changeType(
    @Param('id') id: string,
    @Body() dto: ChangeRecordTypeDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.adminRecordsService.changeType(id, dto.type, user.sub);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Single medical record detail (FR-5.7)' })
  @ApiOkResponse({ type: AdminRecordResponseDto })
  findOne(@Param('id') id: string): Promise<AdminRecordResponseDto> {
    return this.adminRecordsService.findOne(id);
  }
}
