import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export class CreatePlanDto {
  @ApiProperty({ example: 'starter' })
  @IsString()
  @MaxLength(40)
  code!: string;

  @ApiProperty({ example: 'Starter' })
  @IsString()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ example: 2900 })
  @IsInt()
  @Min(0)
  monthlyPrice!: number;

  @ApiProperty({ example: 29000 })
  @IsInt()
  @Min(0)
  annualPrice!: number;

  @ApiPropertyOptional({ example: { users: '1-25', contacts: 1000 } })
  @IsOptional()
  @IsObject()
  limits?: Record<string, unknown>;
}
