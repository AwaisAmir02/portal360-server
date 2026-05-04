import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CrmCustomFieldResourceType, CrmLeadStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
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

  // --- Lead Identification & Source ---
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  referredBy?: string;

  @ApiPropertyOptional()
  @IsOptional()
  referralFeeApplicable?: boolean;

  // --- Contact & Entity Details ---
  @ApiPropertyOptional({ description: 'Provisional entity type(s) interested in' })
  @IsOptional()
  @IsObject()
  provisionalEntityTypes?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  estimatedAnnualRevenue?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  numberOfEmployees?: number;

  // --- Current Accounting Situation ---
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  currentAccountant?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reasonForLeaving?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  currentSoftware?: string;

  @ApiPropertyOptional()
  @IsOptional()
  outstandingLodgements?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  outstandingDebt?: boolean;

  // --- Services Interested In ---
  @ApiPropertyOptional({ description: 'Services requested from catalogue' })
  @IsOptional()
  @IsObject()
  servicesRequested?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  engagementFrequency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  priorityService?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  urgency?: string;

  // --- Financial Qualification ---
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  estimatedFee?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  feeSensitivity?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  complexityRating?: string;

  // --- Due Diligence ---
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  ddStatus?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  idVerificationStatus?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  amlCheckStatus?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  conflictCheckStatus?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  professionalClearanceStatus?: string;

  // --- Conversion Data ---
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expectedCloseDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  winProbability?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  pipelineValue?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  lostReason?: string;
}
