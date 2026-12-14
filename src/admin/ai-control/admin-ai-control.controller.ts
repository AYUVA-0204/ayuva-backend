import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminArea } from '../../common/decorators/admin-area.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { UserRole } from '../../core/users/schemas/user.schema';
import { AdminAiControlService, AvailableModel } from './admin-ai-control.service';
import {
  PauseSurfaceDto,
  ResumeSurfaceDto,
  RollbackSurfaceDto,
  TestSurfaceToneDto,
  UpdateSurfaceDto,
} from './dto/surface.dto';

@Controller('admin/ai-control')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@AdminArea('ai-control')
export class AdminAiControlController {
  constructor(private readonly aiControlService: AdminAiControlService) {}

  @Get('models')
  async getAvailableModels(): Promise<AvailableModel[]> {
    return this.aiControlService.getAvailableModels();
  }

  @Get('tone-presets')
  getTonePresets() {
    return this.aiControlService.getTonePresets();
  }

  @Get('surfaces')
  async getSurfaces() {
    return this.aiControlService.getSurfaces();
  }

  @Post('surfaces/:surfaceKey/test-tone')
  @HttpCode(200)
  async testSurfaceTone(
    @Param('surfaceKey') surfaceKey: string,
    @Body() dto: TestSurfaceToneDto,
  ) {
    return this.aiControlService.testSurfaceTone(surfaceKey, dto);
  }

  @Put('surfaces/:surfaceKey')
  async updateSurface(
    @Param('surfaceKey') surfaceKey: string,
    @Body() dto: UpdateSurfaceDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.aiControlService.updateSurface(surfaceKey, dto, { id: user.sub, email: user.email });
  }

  @Get('surfaces/:surfaceKey/rollback-target')
  async getRollbackTarget(@Param('surfaceKey') surfaceKey: string) {
    return this.aiControlService.getRollbackTarget(surfaceKey);
  }

  @Post('surfaces/:surfaceKey/rollback')
  @HttpCode(200)
  async rollbackSurface(
    @Param('surfaceKey') surfaceKey: string,
    @Body() dto: RollbackSurfaceDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.aiControlService.rollbackSurface(surfaceKey, dto.reason, { id: user.sub, email: user.email });
  }

  @Post('surfaces/:surfaceKey/pause')
  @HttpCode(200)
  async pauseSurface(
    @Param('surfaceKey') surfaceKey: string,
    @Body() dto: PauseSurfaceDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.aiControlService.pauseSurface(surfaceKey, dto, { id: user.sub, email: user.email });
  }

  @Post('surfaces/:surfaceKey/resume')
  @HttpCode(200)
  async resumeSurface(
    @Param('surfaceKey') surfaceKey: string,
    @Body() dto: ResumeSurfaceDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.aiControlService.resumeSurface(surfaceKey, dto.recordType, { id: user.sub, email: user.email });
  }

  @Get('tools')
  async getTools() {
    return this.aiControlService.getTools();
  }

  @Patch('tools/:toolName')
  async updateToolPermission(
    @Param('toolName') toolName: string,
    @Body() body: { permissionState: 'allowed' | 'confirmation_required' | 'restricted' | 'disabled' },
    @Req() req: any,
  ) {
    const actorId = req.user?.sub ?? req.user?._id ?? '000000000000000000000000';
    return this.aiControlService.updateToolPermission(toolName, body.permissionState, actorId);
  }

  @Get('releases')
  async getReleases() {
    return this.aiControlService.getReleases();
  }

  @Post('releases')
  async createRelease(@Body() body: any, @Req() req: any) {
    const actorId = req.user?.sub ?? req.user?._id ?? '000000000000000000000000';
    const author = req.user?.fullName ?? 'AI Operations';
    return this.aiControlService.createRelease({ ...body, author }, actorId);
  }

  @Post('releases/:id/rollback')
  async rollbackToRelease(@Param('id') id: string, @Req() req: any) {
    const actorId = req.user?.sub ?? req.user?._id ?? '000000000000000000000000';
    return this.aiControlService.rollbackToRelease(id, actorId);
  }

  @Get('knowledge-sources')
  async getKnowledgeSources() {
    return this.aiControlService.getKnowledgeSources();
  }

  @Post('knowledge-sources')
  async addKnowledgeSource(@Body() body: any, @Req() req: any) {
    const actorId = req.user?.sub ?? req.user?._id ?? '000000000000000000000000';
    return this.aiControlService.addKnowledgeSource(body, actorId);
  }

  @Put('knowledge-sources/:id')
  async updateKnowledgeSource(@Param('id') id: string, @Body() body: any, @Req() req: any) {
    const actorId = req.user?.sub ?? req.user?._id ?? '000000000000000000000000';
    return this.aiControlService.updateKnowledgeSource(id, body, actorId);
  }

  @Delete('knowledge-sources/:id')
  async deleteKnowledgeSource(@Param('id') id: string, @Req() req: any) {
    const actorId = req.user?.sub ?? req.user?._id ?? '000000000000000000000000';
    return this.aiControlService.deleteKnowledgeSource(id, actorId);
  }

  @Post('knowledge-sources/:id/sync')
  async syncKnowledgeSource(@Param('id') id: string, @Req() req: any) {
    const actorId = req.user?.sub ?? req.user?._id ?? '000000000000000000000000';
    return this.aiControlService.syncKnowledgeSource(id, actorId);
  }

  @Post('knowledge-sources/:id/reindex')
  async reindexKnowledgeSource(@Param('id') id: string, @Req() req: any) {
    const actorId = req.user?.sub ?? req.user?._id ?? '000000000000000000000000';
    return this.aiControlService.reindexKnowledgeSource(id, actorId);
  }
}