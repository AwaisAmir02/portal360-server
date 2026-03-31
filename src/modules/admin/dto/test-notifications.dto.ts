import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class TestNotificationsDto {
  @ApiPropertyOptional({
    description: 'Notifications per user (5–15)',
    default: 8,
    minimum: 5,
    maximum: 15,
  })
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(15)
  countPerUser?: number;
}
