import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { WorkflowAutomationStatus, WorkflowTriggerType } from '@prisma/client';
import {
  IsArray,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class CreateWorkflowDto {
  @ApiProperty({ example: 'Task created -> notify team' })
  @IsString()
  @MaxLength(160)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({
    enum: WorkflowAutomationStatus,
    default: WorkflowAutomationStatus.DRAFT,
  })
  @IsOptional()
  @IsEnum(WorkflowAutomationStatus)
  status?: WorkflowAutomationStatus;

  @ApiProperty({ enum: WorkflowTriggerType })
  @IsEnum(WorkflowTriggerType)
  triggerType!: WorkflowTriggerType;

  @ApiPropertyOptional({
    description: 'Optional JSON config for the trigger',
    type: Object,
  })
  @IsOptional()
  @IsObject()
  triggerConfig?: Record<string, unknown>;

  @ApiPropertyOptional({
    description: 'Original AI prompt that generated this',
  })
  @IsOptional()
  @IsString()
  @MaxLength(6000)
  sourcePrompt?: string;

  @ApiProperty({
    description: 'n8n-style nodes stored as JSON',
    type: [Object],
  })
  @IsArray()
  nodes!: Record<string, unknown>[];

  @ApiPropertyOptional({
    description: 'Optional node edges stored as JSON',
    type: [Object],
  })
  @IsOptional()
  @IsArray()
  edges?: Record<string, unknown>[];
}
