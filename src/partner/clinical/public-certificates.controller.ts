import { Controller, Get, Param } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PublicLinkLimit } from '../../auth/auth-throttle';
import { PartnerCertificatesService } from './partner-certificates.service';

/** Anyone holding a printed certificate can check it here (no sign-in, no diagnosis). */
@ApiTags('Public - certificates')
@PublicLinkLimit()
@Controller('public/certificates')
export class PublicCertificatesController {
  constructor(private readonly certificates: PartnerCertificatesService) {}

  @Get(':certId')
  @ApiOperation({
    summary:
      'Is this medical certificate genuine: issuer, dates and a masked patient name',
  })
  verify(@Param('certId') certId: string) {
    return this.certificates.verify(certId);
  }
}
