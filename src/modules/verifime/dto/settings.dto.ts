import { IsEnum, IsBoolean, IsArray, IsString, IsOptional } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export enum FrequencyEnum {
  ONE_TIME = 'one_time',
  YEARLY = 'yearly',
  EVERY_2_YEARS = 'every_2_years',
}

export class UpsertSettingsDto {
  @ApiPropertyOptional({ enum: FrequencyEnum })
  @IsOptional()
  @IsEnum(FrequencyEnum)
  verificationFrequency?: FrequencyEnum;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoRunChecks?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  defaultChecks?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  favoriteChecks?: string[];
}
