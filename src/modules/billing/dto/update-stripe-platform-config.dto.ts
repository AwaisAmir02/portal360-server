import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdateStripePlatformConfigDto {
  @ApiPropertyOptional({ example: 'sk_test_...' })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  secretKey?: string;

  @ApiPropertyOptional({ example: 'pk_test_...' })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  publishableKey?: string;

  @ApiPropertyOptional({ example: 'whsec_...' })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  webhookSecret?: string;

  @ApiPropertyOptional({ enum: ['test', 'live'] })
  @IsOptional()
  @IsIn(['test', 'live'])
  mode?: 'test' | 'live';
}
