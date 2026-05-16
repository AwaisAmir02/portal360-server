import { ApiPropertyOptional } from '@nestjs/swagger';
import { TaskPriority } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { SubtaskTemplateDto } from './create-task-template.dto';

export class UpdateTaskTemplateDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ApiPropertyOptional({ enum: TaskPriority })
  @IsOptional()
  @IsEnum(TaskPriority)
  priority?: TaskPriority;

  @ApiPropertyOptional({ description: '"time" | "fixed" | "non_billable"' })
  @IsOptional()
  @IsString()
  billingMode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  billingRate?: number;

  @ApiPropertyOptional({ description: 'Set null by sending empty string to clear' })
  @IsOptional()
  @IsString()
  checklistTemplateId?: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Full replacement list of assignee user IDs',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  assigneeIds?: string[];

  @ApiPropertyOptional({
    type: [SubtaskTemplateDto],
    description: 'Full replacement list of subtask templates',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SubtaskTemplateDto)
  subtasks?: SubtaskTemplateDto[];
}
