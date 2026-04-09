import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsOptional, IsString, MaxLength } from 'class-validator';

export class AiAssistantChatDto {
  @ApiProperty({
    example: 'What is pending on this page and what should I do next?',
  })
  @IsString()
  @MaxLength(4000)
  question!: string;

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
