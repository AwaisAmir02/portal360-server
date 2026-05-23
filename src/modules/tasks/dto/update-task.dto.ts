import { ApiPropertyOptional } from '@nestjs/swagger';
import { TaskPriority, TaskStatus } from '@prisma/client';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class UpdateTaskDto {
  @ApiPropertyOptional({ example: 'Updated task title' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional({ example: 'Updated task details' })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ApiPropertyOptional({ enum: TaskStatus, example: TaskStatus.IN_PROGRESS })
  @IsOptional()
  @IsEnum(TaskStatus)
  status?: TaskStatus;

  @ApiPropertyOptional({ enum: TaskPriority, example: TaskPriority.HIGH })
  @IsOptional()
  @IsEnum(TaskPriority)
  priority?: TaskPriority;

  @ApiPropertyOptional({ example: '2026-04-05T12:00:00.000Z' })
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional({ example: '2026-03-25T09:00:00.000Z' })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({ example: '2026-03-27T18:00:00.000Z' })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional({ example: 'cuser123' })
  @IsOptional()
  @IsString()
  assignedTo?: string;

  @ApiPropertyOptional({
    description:
      'Replace all assignees. Empty array clears assignment. Ignores `assignedTo` when present.',
    example: ['cuser1', 'cuser2'],
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  assignedToIds?: string[];

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  isBlocked?: boolean;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  internalApproval?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  clientApproval?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isLodgement?: boolean;

  @ApiPropertyOptional({ example: 'lodgement123' })
  @IsOptional()
  @IsString()
  lodgementId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isRecurring?: boolean;

  @ApiPropertyOptional({ description: 'Replace recurrence metadata (JSON)' })
  @IsOptional()
  @IsObject()
  recurrenceRule?: Record<string, unknown>;

  @ApiPropertyOptional({
    enum: ['single', 'future'],
    description: 'How to apply the update for recurring tasks',
    example: 'single',
  })
  @IsOptional()
  @IsEnum(['single', 'future'])
  recurrenceUpdateMode?: 'single' | 'future';
}
