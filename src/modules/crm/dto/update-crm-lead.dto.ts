import { ApiPropertyOptional } from '@nestjs/swagger';
import { CrmLeadStatus } from '@prisma/client';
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

export class UpdateCrmLeadCustomFieldValueDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  fieldId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(8000)
  valueString?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  valueNumber?: number;

  @ApiPropertyOptional()
  @IsOptional()
  valueBoolean?: boolean;
}

export class UpdateCrmLeadDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  title?: string;

  @ApiPropertyOptional({ enum: CrmLeadStatus })
  @IsOptional()
  @IsEnum(CrmLeadStatus)
  status?: CrmLeadStatus;

  @ApiPropertyOptional({
    description: 'Stored in status history when status changes',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  statusChangeNote?: string;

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

  @ApiPropertyOptional()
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

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  nextFollowUpAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  lastContactedAt?: string;

  @ApiPropertyOptional({
    description: 'Kanban order within the same status column (0 = top)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  boardPosition?: number;

  @ApiPropertyOptional({
    description: 'Replace structured client/entity profile (JSON)',
  })
  @IsOptional()
  @IsObject()
  extendedProfile?: Record<string, unknown>;

  @ApiPropertyOptional({
    description:
      'Toggle draft flag when multi-step client wizard is completed.',
  })
  @IsOptional()
  isDraft?: boolean;

  @ApiPropertyOptional({
    description:
      'Update parent lead for hierarchy (null to clear). Must belong to same client.',
  })
  @IsOptional()
  @IsString()
  parentLeadId?: string;

  @ApiPropertyOptional({
    type: [UpdateCrmLeadCustomFieldValueDto],
    description:
      'Upsert custom field values for this lead. Values omitted here are left unchanged.',
  })
  @IsOptional()
  @IsArray()
  customFieldValues?: UpdateCrmLeadCustomFieldValueDto[];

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
