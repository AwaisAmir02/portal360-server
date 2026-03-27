import { ApiProperty } from '@nestjs/swagger';
import { IsObject, IsString } from 'class-validator';

export class StripeWebhookDto {
  @ApiProperty()
  @IsString()
  eventId!: string;

  @ApiProperty()
  @IsString()
  type!: string;

  @ApiProperty({ type: Object })
  @IsObject()
  data!: Record<string, unknown>;
}
