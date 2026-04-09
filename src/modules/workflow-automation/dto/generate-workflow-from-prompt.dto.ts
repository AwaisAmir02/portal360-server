import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { WorkflowTriggerType } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class GenerateWorkflowFromPromptDto {
  @ApiProperty({
    example:
      'When a task is created, post a team chat update and send an email to ops@portal360.com',
  })
  @IsString()
  @MaxLength(6000)
  prompt!: string;

  @ApiPropertyOptional({ enum: WorkflowTriggerType })
  @IsOptional()
  @IsEnum(WorkflowTriggerType)
  triggerType?: WorkflowTriggerType;

  @ApiPropertyOptional({
    description: 'Persist the generated draft immediately',
  })
  @IsOptional()
  @IsBoolean()
  saveDraft?: boolean;
}
