import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CrmCustomFieldResourceType, CrmLeadStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsEmail,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

class CreateCrmLeadCustomFieldValueDto {
  @ApiProperty({ example: 'fld_industry_segment' })
  @IsString()
  @MaxLength(120)
  fieldId!: string;

  @ApiPropertyOptional({
    description:
      'String value when field type is TEXT or DROPDOWN (stores option key).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(8000)
  valueString?: string;

  @ApiPropertyOptional({
    description: 'Numeric value when field type is NUMBER.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  valueNumber?: number;

  @ApiPropertyOptional({
    description: 'Boolean value when field type is BOOLEAN.',
  })
  @IsOptional()
  valueBoolean?: boolean;
}

export class CreateCrmLeadDto {
  @ApiProperty({ example: 'Enterprise rollout' })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  title!: string;

  @ApiPropertyOptional({
    enum: CrmLeadStatus,
    example: CrmLeadStatus.QUALIFIED,
  })
  @IsOptional()
  @IsEnum(CrmLeadStatus)
  status?: CrmLeadStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  firstName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  lastName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  @MaxLength(320)
  email?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  phone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  companyName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  source?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(8000)
  notes?: string;

  @ApiPropertyOptional({ description: 'Assign to team user (same client)' })
  @IsOptional()
  @IsString()
  assignedToUserId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  industry?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  leadScore?: number;

  @ApiPropertyOptional({ type: [String], example: ['warm', 'enterprise'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @ApiPropertyOptional({
    description:
      'Structured client/entity profile (wizard): business numbers, addresses, bank, custom fields, etc.',
  })
  @IsOptional()
  @IsObject()
  extendedProfile?: Record<string, unknown>;

  @ApiPropertyOptional({
    description:
      'When true, lead is treated as a draft in multi-step flows (e.g. Add Client wizard).',
  })
  @IsOptional()
  isDraft?: boolean;

  @ApiPropertyOptional({
    description:
      'Optional parent lead id for hierarchy (e.g. child entity under a group). Must belong to same client.',
  })
  @IsOptional()
  @IsString()
  parentLeadId?: string;

  @ApiPropertyOptional({
    type: [CreateCrmLeadCustomFieldValueDto],
    description:
      'Custom field values attached to this lead (TEXT/NUMBER/BOOLEAN/DROPDOWN).',
  })
  @IsOptional()
  @IsArray()
  customFieldValues?: CreateCrmLeadCustomFieldValueDto[];
}
