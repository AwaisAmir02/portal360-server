import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class CreateCrmLeadMeetingDto {
  @ApiProperty({ example: 'Discovery call' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @ApiProperty({ example: '2026-04-02T09:30:00.000Z' })
  @IsString()
  scheduledAt!: string;

  @ApiPropertyOptional({ example: 'Discuss scope and implementation timeline.' })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string;
}
