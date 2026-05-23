import { ApiPropertyOptional } from '@nestjs/swagger';
import { TaskStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class ListTasksQueryDto {
  @ApiPropertyOptional({ enum: TaskStatus })
  @IsOptional()
  @IsEnum(TaskStatus)
  status?: TaskStatus;

  @ApiPropertyOptional({ description: 'Filter by worksheet id' })
  @IsOptional()
  @IsString()
  worksheetId?: string;

  @ApiPropertyOptional({
    description: 'Filter by assignee (primary or multi-assignee membership)',
  })
  @IsOptional()
  @IsString()
  assignedToUserId?: string;

  @ApiPropertyOptional({
    description: 'Search in task title (case-insensitive)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({
    description:
      'Include subtasks + assignees (larger payload). Query: true / 1',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  includeSubtasks?: boolean;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Transform(({ value }) => (value != null ? Number(value) : 1))
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ description: 'Start of date range (ISO string) to filter tasks by occurrence/due date' })
  @IsOptional()
  @IsString()
  startDate?: string;

  @ApiPropertyOptional({ description: 'End of date range (ISO string) to filter tasks by occurrence/due date' })
  @IsOptional()
  @IsString()
  endDate?: string;

  @ApiPropertyOptional({
    default: 200,
    minimum: 1,
    maximum: 500,
    description: 'Page size (max 500)',
  })
  @IsOptional()
  @Transform(({ value }) => (value != null ? Number(value) : 200))
  @IsInt()
  @Min(1)
  @Max(500)
  pageSize?: number;
}
