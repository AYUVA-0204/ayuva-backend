import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseEnumPipe,
  Post,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { IsEmail, IsOptional, MaxLength } from 'class-validator';
import type { Response } from 'express';
import { PublicLinkLimit } from '../../auth/auth-throttle';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { UserRole } from '../../core/users/schemas/user.schema';
import { PartnerCtx, PartnerPermGuard } from '../rbac/partner-perm.guard';
import type { PartnerActor } from '../rbac/partner-perm.guard';
import { BILL_KINDS, type BillKind } from './bill-link.schema';
import { PartnerBillShareService } from './partner-bill-share.service';

class EmailBillDto {
  @ApiPropertyOptional({ description: 'Only when it differs from the record' })
  @IsOptional()
  @IsEmail({}, { message: 'Enter a valid email address' })
  @MaxLength(254)
  to?: string;
}

const Kind = () =>
  Param(
    'kind',
    new ParseEnumPipe(Object.fromEntries(BILL_KINDS.map((k) => [k, k]))),
  );

/** Send a bill or receipt to the patient. Each kind needs the permission that prints it. */
@ApiTags('Partner - share bills')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, PartnerPermGuard)
@Roles(UserRole.PARTNER)
@Controller('partner/bills')
export class PartnerBillShareController {
  constructor(private readonly bills: PartnerBillShareService) {}

  @Post(':kind/:id/share')
  @HttpCode(200)
  @ApiOperation({
    summary: 'A 7-day link with its message, and where else it can go',
  })
  share(
    @PartnerCtx() a: PartnerActor,
    @Kind() kind: BillKind,
    @Param('id') id: string,
  ) {
    return this.bills.share(a, kind, id);
  }

  @Post(':kind/:id/app')
  @HttpCode(200)
  @ApiOperation({ summary: "Put the PDF in the patient's Medical Vault" })
  toApp(
    @PartnerCtx() a: PartnerActor,
    @Kind() kind: BillKind,
    @Param('id') id: string,
  ) {
    return this.bills.toApp(a, kind, id);
  }

  @Post(':kind/:id/email')
  @HttpCode(200)
  @ApiOperation({ summary: 'Email the PDF' })
  email(
    @PartnerCtx() a: PartnerActor,
    @Kind() kind: BillKind,
    @Param('id') id: string,
    @Body() dto: EmailBillDto,
  ) {
    return this.bills.byEmail(a, kind, id, dto.to?.trim());
  }
}

/** What a shared bill link opens. No sign-in: whoever holds the link may read that one bill. */
@ApiTags('Public - shared bills')
@PublicLinkLimit()
@Controller('public/bills')
export class PublicBillsController {
  constructor(private readonly bills: PartnerBillShareService) {}

  @Get(':token')
  @ApiOperation({
    summary: 'Which bill this is, and until when the link works',
  })
  open(@Param('token') token: string) {
    return this.bills.open(token);
  }

  @Get(':token/file')
  @ApiOperation({
    summary: 'The PDF, as often as needed until the link expires',
  })
  async file(
    @Param('token') token: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { buffer, fileName } = await this.bills.file(token);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${fileName.replace(/[^\x20-\x7e]|["\\]/g, '_')}"`,
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
    });
    return new StreamableFile(buffer);
  }
}
