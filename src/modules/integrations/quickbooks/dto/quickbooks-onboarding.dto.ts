import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsNumber, IsOptional, IsString } from 'class-validator';

export class UpdateQuickbooksOnboardingDto {
  @ApiPropertyOptional({ description: 'Current onboarding step index' })
  @IsOptional()
  @IsNumber()
  currentStep?: number;

  @ApiPropertyOptional({ description: 'Whether onboarding was skipped' })
  @IsOptional()
  @IsBoolean()
  isSkipped?: boolean;

  @ApiPropertyOptional({ type: [String], description: 'List of completed step keys' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  completedSteps?: string[];

  @ApiPropertyOptional({ enum: ['none', 'in_progress', 'completed', 'skipped'] })
  @IsOptional()
  @IsString()
  status?: string;
}
