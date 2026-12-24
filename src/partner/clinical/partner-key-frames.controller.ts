import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseEnumPipe,
  Post,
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
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import {
  IsIn,
  IsMongoId,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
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
  KEY_FRAME_PLACES,
  type KeyFramePlace,
  PartnerKeyFramesService,
} from './partner-key-frames.service';

class KeyFramePlacesQuery {
  @ApiProperty()
  @IsMongoId()
  patientId: string;
}

class AddKeyFrameDto {
  @ApiProperty()
  @IsMongoId()
  patientId: string;

  @ApiProperty({ enum: KEY_FRAME_PLACES })
  @IsIn(KEY_FRAME_PLACES)
  place: KeyFramePlace;

  @ApiPropertyOptional({ description: 'Left out: a new draft note' })
  @IsOptional()
  @IsMongoId()
  id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  caption?: string;
}

const Place = () =>
  Param(
    'place',
    new ParseEnumPipe(Object.fromEntries(KEY_FRAME_PLACES.map((p) => [p, p]))),
  );

/** Pictures saved from the imaging viewer into a note or a stay. */
@ApiTags('Partner - key frames')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PartnerPermGuard)
@Roles(UserRole.PARTNER)
@Controller('partner/key-frames')
export class PartnerKeyFramesController {
  constructor(private readonly frames: PartnerKeyFramesService) {}

  @Get('places')
  @RequirePerm(Perm.IMAGING_VIEW)
  @ApiOperation({ summary: 'Where a picture of this patient can be saved' })
  places(@PartnerCtx() a: PartnerActor, @Query() q: KeyFramePlacesQuery) {
    return this.frames.places(a, q.patientId);
  }

  @Post()
  @RequirePerm(Perm.IMAGING_VIEW)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 8 * 1024 * 1024 },
    }),
  )
  add(
    @PartnerCtx() a: PartnerActor,
    @UploadedFile() file: Express.Multer.File,
    @Body() dto: AddKeyFrameDto,
  ) {
    return this.frames.add(a, file, dto);
  }

  @Get(':place/:id')
  list(
    @PartnerCtx() a: PartnerActor,
    @Place() place: KeyFramePlace,
    @Param('id') id: string,
  ) {
    return this.frames.list(a, place, id);
  }

  @Get(':place/:id/:frameId')
  async image(
    @PartnerCtx() a: PartnerActor,
    @Place() place: KeyFramePlace,
    @Param('id') id: string,
    @Param('frameId') frameId: string,
    @Res() res: Response,
  ) {
    const buffer = await this.frames.image(a, place, id, frameId);
    res
      .type('image/png')
      .set('Cache-Control', 'private, no-store')
      .send(buffer);
  }

  @Delete(':place/:id/:frameId')
  remove(
    @PartnerCtx() a: PartnerActor,
    @Place() place: KeyFramePlace,
    @Param('id') id: string,
    @Param('frameId') frameId: string,
  ) {
    return this.frames.remove(a, place, id, frameId);
  }
}
