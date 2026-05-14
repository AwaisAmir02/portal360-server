import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class SyncCheckoutSessionDto {
  @ApiProperty({
    description: 'Stripe Checkout Session id (cs_...) from the success redirect.',
    example: 'cs_test_a1b2c3',
  })
  @IsString()
  @MinLength(10)
  @MaxLength(120)
  sessionId!: string;
}
