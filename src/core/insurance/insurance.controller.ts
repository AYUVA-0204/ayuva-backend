import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Post,
  Put,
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
import { ConsentGuard } from '../../auth/guards/consent.guard';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SaveInsuranceDto } from './insurance.dto';
import { InsuranceService } from './insurance.service';

/** The patient's own insurance details. */
@ApiTags('Insurance')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, ConsentGuard)
@Controller('insurance')
export class InsuranceController {
  constructor(private readonly insurance: InsuranceService) {}

  @Get()
  async get(@CurrentUser() user: JwtPayload) {
    return { insurance: await this.insurance.get(user.sub) };
  }

  @Put()
  async save(@CurrentUser() user: JwtPayload, @Body() dto: SaveInsuranceDto) {
    return { insurance: await this.insurance.save(user.sub, dto) };
  }

  @Delete()
  remove(@CurrentUser() user: JwtPayload) {
    return this.insurance.remove(user.sub);
  }

  @Post('card')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Photo of the e-card (JPG or PNG)' })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  async saveCard(
    @CurrentUser() user: JwtPayload,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return { insurance: await this.insurance.saveCard(user.sub, file) };
  }

  @Get('card')
  async card(@CurrentUser() user: JwtPayload, @Res() res: Response) {
    const card = await this.insurance.card(user.sub);
    if (!card) throw new NotFoundException('No card saved');
    res.setHeader('Content-Type', card.mime);
    res.setHeader('Cache-Control', 'no-store');
    res.send(card.buffer);
  }
}
