import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { IsString, Matches, MaxLength } from 'class-validator';
import type { Request } from 'express';
import { ConsentGuard } from '../../auth/guards/consent.guard';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { OnlinePaymentsService } from './online-payments.service';

export class ConfirmPaymentDto {
  @ApiProperty({ description: 'razorpay_order_id' })
  @Matches(/^order_\w{1,40}$/)
  orderId: string;

  @ApiProperty({ description: 'razorpay_payment_id' })
  @Matches(/^pay_\w{1,40}$/)
  paymentId: string;

  @ApiProperty({ description: 'razorpay_signature' })
  @IsString()
  @MaxLength(200)
  signature: string;
}

@ApiTags('Online payments')
@Controller('payments')
export class OnlinePaymentsController {
  constructor(private readonly payments: OnlinePaymentsService) {}

  @Get('config')
  @ApiOperation({ summary: 'Whether the app should offer online payment' })
  config() {
    return this.payments.config();
  }

  @Post('appointments/:id/order')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, ConsentGuard)
  @ApiOperation({ summary: 'Start paying the consultation fee of a booking' })
  start(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.payments.start(user.sub, id);
  }

  @Get('appointments/:id')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, ConsentGuard)
  @ApiOperation({ summary: 'Whether a booking is paid or refunded' })
  status(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.payments.status(user.sub, id);
  }

  @Post('confirm')
  @HttpCode(200)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, ConsentGuard)
  @ApiOperation({ summary: 'Confirm a payment after Razorpay checkout' })
  confirm(@CurrentUser() user: JwtPayload, @Body() dto: ConfirmPaymentDto) {
    return this.payments.confirm(user.sub, dto);
  }

  /** Open to the internet: the signature is what proves Razorpay sent it. */
  @Post('razorpay/webhook')
  @HttpCode(200)
  @ApiOperation({ summary: 'Events from Razorpay' })
  async webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-razorpay-signature') signature?: string,
  ) {
    await this.payments.event(req.rawBody ?? Buffer.alloc(0), signature ?? '');
    return { received: true };
  }
}
