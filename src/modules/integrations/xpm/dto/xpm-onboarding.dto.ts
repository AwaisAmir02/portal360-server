import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsObject, IsOptional, Min } from 'class-validator';

export class UpdateXpmOnboardingDto {
  @ApiPropertyOptional({ description: 'Onboarding step number (1-based)', minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  step?: number;

  @ApiPropertyOptional({ description: 'Arbitrary onboarding state data' })
  @IsOptional()
  @IsObject()
  data?: Record<string, unknown>;
}
