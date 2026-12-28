import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  Equals,
  IsBoolean,
  IsMongoId,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

/** The join token travels in the form body, not the URL, so it stays out of logs. */
export class CallUploadDto {
  @ApiProperty() @IsString() @MaxLength(4000) token: string;
}

export class StartTeleconsultDto {
  @ApiProperty() @IsMongoId() patientId: string;

  @ApiPropertyOptional() @IsOptional() @IsMongoId() appointmentId?: string;

  @ApiProperty({
    description: 'The patient agreed to a video consultation (must be true)',
  })
  @IsBoolean()
  @Equals(true, {
    message: "Record the patient's consent to a video consultation first",
  })
  consent: boolean;
}
