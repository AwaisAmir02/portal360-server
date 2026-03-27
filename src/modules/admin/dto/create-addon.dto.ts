import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class CreateAddonDto {
  @ApiPropertyOptional({ example: 'additional_clients' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  code?: string;

  @ApiProperty({ example: 'Additional Users' })
  @IsString()
  @MaxLength(120)
  name!: string;

  @ApiProperty({ example: 500 })
  @IsInt()
  @Min(0)
  price!: number;

  @ApiProperty({ example: 'per 25 clients' })
  @IsString()
  @MaxLength(60)
  unit!: string;

  @ApiPropertyOptional({ example: '$10 per 25 additional clients' })
  @IsOptional()
  @IsString()
  @MaxLength(240)
  description?: string;

  @ApiPropertyOptional({ example: 'clxxxxxxxxxxxxxxxxxxxxxxxx' })
  @IsOptional()
  @IsString()
  planId?: string;
}
