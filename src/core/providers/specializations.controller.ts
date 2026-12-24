import { Controller, Get, Header } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SPECIALIZATIONS } from './medical-names';

/** Open to anyone: the partner sign-up page needs the list before there's a login. */
@ApiTags('Providers')
@Controller('specializations')
export class SpecializationsController {
  @Get()
  @Header('Cache-Control', 'public, max-age=3600')
  @ApiOperation({
    summary:
      "Doctors' standard specializations, for the app's search filter and the portal's pickers",
  })
  list() {
    return SPECIALIZATIONS;
  }
}
