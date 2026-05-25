import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateCheckoutSessionDto {
  @ApiProperty({ example: 'clxxxxxxxxxxxxxxxxxxxxxxxx' })
  @IsString()
  @MinLength(10)
  @MaxLength(40)
  planId!: string;

  @ApiProperty({ enum: ['MONTHLY', 'YEARLY'], example: 'MONTHLY' })
  @IsString()
  @IsIn(['MONTHLY', 'YEARLY'])
  billingCycle!: 'MONTHLY' | 'YEARLY';

  @ApiProperty({ example: 'http://localhost:3001/billing/success' })
  @IsString()
  successUrl!: string;

  @ApiProperty({ example: 'http://localhost:3001/billing/cancel' })
  @IsString()
  cancelUrl!: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Optional addon ids to include in checkout',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  addOnIds?: string[];

  @ApiPropertyOptional({
    description: 'Licensed user seats (plan unit price × seats). Defaults to workspace subscription.',
    example: 5,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  licensedSeats?: number;
}
