import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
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

export class SubtaskTemplateDto {
  @ApiProperty({ example: 'Review documents' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional({ enum: TaskPriority, default: TaskPriority.MEDIUM })
  @IsOptional()
  @IsEnum(TaskPriority)
  priority?: TaskPriority;

  @ApiPropertyOptional({ example: 0, description: 'Display order (0-based)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  orderIndex?: number;
}

export class CreateTaskTemplateDto {
  @ApiProperty({ example: 'Onboarding' })
  @IsString()
  @MinLength(1)
  // @MaxLength(120)
  name!: string;

  @ApiProperty({ example: 'Kickoff call' })
  @IsString()
  @MinLength(2)
  // @MaxLength(200)
  title!: string;

  @ApiPropertyOptional({ example: 'Prepare agenda and dial-in.' })
  @IsOptional()
  @IsString()
  // @MaxLength(5000)
  description?: string;

  @ApiPropertyOptional({ enum: TaskPriority, default: TaskPriority.MEDIUM })
  @IsOptional()
  @IsEnum(TaskPriority)
  priority?: TaskPriority;

  @ApiPropertyOptional({
    example: 'time',
    description: 'Billing mode: "time" | "fixed" | "non_billable"',
  })
  @IsOptional()
  @IsString()
  billingMode?: string;

  @ApiPropertyOptional({ example: 150.0, description: 'Hourly / fixed rate' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  billingRate?: number;

  @ApiPropertyOptional({
    description: 'Optional checklist template to attach when using this task template',
  })
  @IsOptional()
  @IsString()
  checklistTemplateId?: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'IDs of users to pre-assign (must belong to same workspace)',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  assigneeIds?: string[];

  @ApiPropertyOptional({
    type: [SubtaskTemplateDto],
    description: 'Predefined subtasks for this template',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SubtaskTemplateDto)
  subtasks?: SubtaskTemplateDto[];
}
