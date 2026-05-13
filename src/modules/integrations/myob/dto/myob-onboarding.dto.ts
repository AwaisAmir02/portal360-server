import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsInt, IsOptional, Min } from 'class-validator';

export class MyobUpdateOnboardingDto {
  @ApiPropertyOptional({ description: 'Current onboarding step (1-based)', example: 2 })
  @IsInt()
  @Min(1)
  @IsOptional()
  currentStep?: number;

  @ApiPropertyOptional({ description: 'Array of completed step numbers', type: [Number], example: [1, 2] })
  @IsArray()
  @IsOptional()
  completedSteps?: number[];
}
