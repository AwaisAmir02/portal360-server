import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class AiAssistantContextDto {
  @ApiPropertyOptional({
    example: '/tasks',
    description: 'Current page path (alias for pathname)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  page?: string;

  @ApiPropertyOptional({ example: 'cm_entity_123' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  entityId?: string;
}

export class AiAssistantChatDto {
  @ApiPropertyOptional({
    description: 'Primary question text (preferred). Falls back to `question`.',
    example: 'How many tasks are pending?',
  })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  message?: string;

  @ApiPropertyOptional({
    example: 'How many tasks are pending?',
    description: 'Legacy alias for `message`',
  })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  question?: string;

  @ApiPropertyOptional({
    type: AiAssistantContextDto,
    description: 'Structured context (page path, focused entity)',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => AiAssistantContextDto)
  context?: AiAssistantContextDto;

  @ApiPropertyOptional({ example: 'tasks' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  pageKey?: string;

  @ApiPropertyOptional({ example: 'Tasks' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  pageTitle?: string;

  @ApiPropertyOptional({ example: '/tasks?worksheet=Portal%20360%20/%20Ops' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  pathname?: string;

  @ApiPropertyOptional({ example: 'cm_entity_123' })
  @IsOptional()
  @IsString()
  entityId?: string;

  @ApiPropertyOptional({ example: 'cm_task_123' })
  @IsOptional()
  @IsString()
  taskId?: string;

  @ApiPropertyOptional({ example: 'cm_worksheet_123' })
  @IsOptional()
  @IsString()
  worksheetId?: string;

  @ApiPropertyOptional({ example: 'crm-entity:cm_entity_123' })
  @IsOptional()
  @IsString()
  roomKey?: string;

  @ApiPropertyOptional({ example: 'Portal 360 / Q2 Delivery Board' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  selectionLabel?: string;

  @ApiPropertyOptional({
    description: 'Small client-side hints from the current page UI',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  recentContext?: string[];
}

export class AiAssistantConfirmActionDto {
  @ApiProperty({
    description: 'Signed token from a prior assistant response (pending action)',
  })
  @IsString()
  token!: string;
}
