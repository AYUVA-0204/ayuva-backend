import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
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
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { ConsentGuard } from '../../auth/guards/consent.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../../core/users/schemas/user.schema';
import { PublicLinkLimit } from '../../auth/auth-throttle';
import {
  PartnerCtx,
  PartnerPermGuard,
  RequirePerm,
} from '../rbac/partner-perm.guard';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import { Perm } from '../rbac/partner-permissions';
import { CallUploadDto, StartTeleconsultDto } from './dto/teleconsult.dto';
import {
  MAX_CALL_UPLOAD_BYTES,
  PartnerTeleconsultService,
} from './partner-teleconsult.service';

/** Video consultations from Clinical Notes & E-Rx (prescribers). */
@ApiTags('Partner - Teleconsult')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PartnerPermGuard)
@Roles(UserRole.PARTNER)
@RequirePerm(Perm.CLINICAL_WRITE)
@Controller('partner/teleconsults')
export class PartnerTeleconsultController {
  constructor(private readonly calls: PartnerTeleconsultService) {}

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary:
      "Open a video room for a linked patient (records their consent); returns the doctor's join token and the patient's link",
  })
  start(@PartnerCtx() a: PartnerActor, @Body() dto: StartTeleconsultDto) {
    return this.calls.start(a, dto);
  }

  @Get(':id')
  get(@PartnerCtx() a: PartnerActor, @Param('id') id: string) {
    return this.calls.get(a, id);
  }

  @Post(':id/ring')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Send an in-app ring / push notification to the patient AYUVA App',
  })
  ring(@PartnerCtx() a: PartnerActor, @Param('id') id: string) {
    return this.calls.ring(a, id);
  }

  @Post(':id/end')
  @HttpCode(200)
  end(@PartnerCtx() a: PartnerActor, @Param('id') id: string) {
    return this.calls.end(a, id);
  }

  @Get(':id/uploads/:uploadId')
  @ApiOperation({
    summary: 'A photo or file the patient sent during this call',
  })
  async upload(
    @PartnerCtx() a: PartnerActor,
    @Param('id') id: string,
    @Param('uploadId') uploadId: string,
    @Res() res: Response,
  ) {
    const f = await this.calls.uploadFile(a, id, uploadId);
    res.setHeader('Content-Type', f.mimeType);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(f.buffer);
  }
}

/** A patient's video visit in the app: the link to join, once the doctor has opened the room. */
@ApiTags('Appointments')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, ConsentGuard, RolesGuard)
@Roles(UserRole.PATIENT)
@Controller('appointments')
export class PatientVideoCallController {
  constructor(private readonly calls: PartnerTeleconsultService) {}

  @Get(':id/video-call')
  @ApiOperation({
    summary:
      "The patient's link to join a video consultation, once the doctor has opened the room (404 until then)",
  })
  link(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.calls.patientJoinLink(user.sub, id);
  }
}

/** The patient's join page: the link itself is the credential, so it is rate limited. */
@ApiTags('Public - Teleconsult')
@PublicLinkLimit()
@Controller('public/teleconsult')
export class PublicTeleconsultController {
  constructor(private readonly calls: PartnerTeleconsultService) {}

  @Get(':token')
  info(@Param('token') token: string) {
    return this.calls.publicInfo(token);
  }

  @Post('uploads')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      'Send the doctor a photo or PDF they asked for during the call (JPEG, PNG, WebP or PDF, up to 10 MB)',
  })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_CALL_UPLOAD_BYTES, files: 1 },
    }),
  )
  sendUpload(
    @Body() dto: CallUploadDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.calls.receiveUpload(dto.token, file);
  }
}
