import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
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
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CreateSubtaskItemDto } from './create-subtask-item.dto';

export class CreateTaskDto {
  @ApiProperty({ example: 'Prepare sprint report' })
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional({ example: 'Compile progress and blockers' })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ApiPropertyOptional({ enum: TaskStatus, example: TaskStatus.TODO })
  @IsOptional()
  @IsEnum(TaskStatus)
  status?: TaskStatus;

  @ApiPropertyOptional({ enum: TaskPriority, example: TaskPriority.MEDIUM })
  @IsOptional()
  @IsEnum(TaskPriority)
  priority?: TaskPriority;

  @ApiPropertyOptional({ example: '2026-03-31T12:00:00.000Z' })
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

  @ApiPropertyOptional({
    description:
      'Team member to assign (optional — task can stay unassigned until you assign later)',
    example: 'cmember123',
  })
  @IsOptional()
  @IsString()
  assignedTo?: string;

  @ApiPropertyOptional({
    description:
      'Multiple assignees (optional). If set, replaces single `assignedTo`. Primary assignee is the first id (mirrors `assignedTo`).',
    example: ['cmember1', 'cmember2'],
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  assignedToIds?: string[];

  @ApiProperty({ example: 'cworksheet123' })
  @IsString()
  worksheetId!: string;

  @ApiPropertyOptional({
    description:
      'After create, append checklist lines from this workspace template (staff only).',
  })
  @IsOptional()
  @IsString()
  checklistTemplateId?: string;

  @ApiPropertyOptional({
    description:
      'Apply subtasks from this task template.',
  })
  @IsOptional()
  @IsString()
  subtaskTemplateId?: string;

  @ApiPropertyOptional({
    description:
      'Apply defaults from a task template (title if yours is too short, description, linked checklist template).',
  })
  @IsOptional()
  @IsString()
  taskTemplateId?: string;

  @ApiPropertyOptional({
    description: 'Lodgement / tax workflow flag (legacy parity)',
  })
  @IsOptional()
  @IsBoolean()
  isLodgement?: boolean;

  @ApiPropertyOptional({
    description: 'Lodgement ID to link this task to',
    example: 'lodgement123',
  })
  @IsOptional()
  @IsString()
  lodgementId?: string;

  @ApiPropertyOptional({
    description:
      'When true, `recurrenceRule` drives the hourly `RecurringTasksJob` (spawn copies).',
  })
  @IsOptional()
  @IsBoolean()
  isRecurring?: boolean;

  @ApiPropertyOptional({
    description:
      'JSON: `frequency` daily|weekly|monthly|yearly, optional `remaining` count (omit for unlimited), `lastRecurredAt` set by worker. Now also supports `rrule` string and `timezone`.',
    example: { frequency: 'weekly', remaining: 12, rrule: 'FREQ=WEEKLY;INTERVAL=1', timezone: 'Australia/Sydney' },
  })
  @IsOptional()
  @IsObject()
  recurrenceRule?: Record<string, unknown>;

  @ApiPropertyOptional({
    type: [CreateSubtaskItemDto],
    description: 'Create subtasks in the same request',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateSubtaskItemDto)
  subtasks?: CreateSubtaskItemDto[];
}
