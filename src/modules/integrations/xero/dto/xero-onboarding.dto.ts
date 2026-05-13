import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsNumber, IsOptional, IsString } from 'class-validator';

export class UpdateXeroOnboardingDto {
  @ApiPropertyOptional({ description: 'Current onboarding step index' })
  @IsOptional()
  @IsNumber()
  currentStep?: number;

  @ApiPropertyOptional({ description: 'Whether the user has skipped onboarding' })
  @IsOptional()
  @IsBoolean()
  isSkipped?: boolean;

  @ApiPropertyOptional({ description: 'List of completed step identifiers', type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  completedSteps?: string[];

  @ApiPropertyOptional({ description: 'Onboarding status: none | in_progress | completed | skipped' })
  @IsOptional()
  @IsString()
  status?: string;
}
