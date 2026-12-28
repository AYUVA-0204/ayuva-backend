import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AppointmentStatus } from '../schemas/appointment.schema';

export class AppointmentResponseDto {
  @ApiProperty({ example: '64f0c8e2b1a2c3d4e5f6a7b8' })
  id: string;

  @ApiProperty({ example: '64f0c8e2b1a2c3d4e5f6a7b9' })
  providerId: string;

  @ApiProperty({ example: 'Dr. Priya Menon' })
  providerName: string;

  @ApiProperty({ example: 'Cardiologist · Heart & Vascular' })
  specialty: string;

  @ApiProperty({ example: '2026-08-14' })
  date: string;

  @ApiProperty({ example: '10:30' })
  time: string;

  @ApiProperty({ enum: AppointmentStatus })
  status: AppointmentStatus;

  @ApiProperty({ example: false, description: 'FR-7.6 "Set reminder" state' })
  reminderEnabled: boolean;

  @ApiPropertyOptional({
    description:
      'When the clinic checked the patient in on the day ("Arrived")',
  })
  arrivedAt?: string | null;

  @ApiPropertyOptional()
  itemTitle?: string;

  @ApiPropertyOptional()
  visitType?: string;

  @ApiPropertyOptional()
  address?: string;

  @ApiPropertyOptional()
  preparation?: string;

  @ApiPropertyOptional()
  patientName?: string;

  @ApiPropertyOptional()
  passId?: string;

  @ApiPropertyOptional()
  price?: number;

  @ApiPropertyOptional()
  cashback?: number;

  @ApiProperty({
    enum: ['in_person', 'video'],
    description: 'In person, or a video consultation',
  })
  consultMode: 'in_person' | 'video';

  @ApiProperty({ enum: ['pending', 'paid', 'failed', 'refunded'] })
  paymentStatus: string;

  @ApiProperty({
    nullable: true,
    type: Number,
    description:
      'Rupees the patient can still pay online for this visit; null when there is nothing to pay online',
  })
  onlineFee: number | null;
}
