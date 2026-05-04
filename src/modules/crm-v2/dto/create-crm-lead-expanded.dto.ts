import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class CreateCrmLeadExpandedDto {
  @IsString()
  @IsNotEmpty()
  title!: string;

  @IsOptional()
  @IsString()
  firstName?: string;

  @IsOptional()
  @IsString()
  lastName?: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  companyName?: string;

  @IsOptional()
  @IsString()
  source?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  // --- Lead Identification & Source ---
  @IsOptional()
  @IsString()
  referredBy?: string;

  @IsOptional()
  @IsBoolean()
  referralFeeApplicable?: boolean;

  // --- Contact & Entity Details ---
  @IsOptional()
  provisionalEntityTypes?: any;

  @IsOptional()
  @IsNumber()
  estimatedAnnualRevenue?: number;

  @IsOptional()
  @IsNumber()
  numberOfEmployees?: number;

  // --- Current Accounting Situation ---
  @IsOptional()
  @IsString()
  currentAccountant?: string;

  @IsOptional()
  @IsString()
  reasonForLeaving?: string;

  @IsOptional()
  @IsString()
  currentSoftware?: string;

  @IsOptional()
  @IsBoolean()
  outstandingLodgements?: boolean;

  @IsOptional()
  @IsBoolean()
  outstandingDebt?: boolean;

  // --- Services Interested In ---
  @IsOptional()
  servicesRequested?: any;

  @IsOptional()
  @IsString()
  engagementFrequency?: string;

  @IsOptional()
  @IsString()
  priorityService?: string;

  @IsOptional()
  @IsString()
  urgency?: string;

  // --- Financial Qualification ---
  @IsOptional()
  @IsNumber()
  estimatedFee?: number;

  @IsOptional()
  @IsString()
  feeSensitivity?: string;

  @IsOptional()
  @IsString()
  complexityRating?: string;

  // --- Due Diligence ---
  @IsOptional()
  @IsString()
  ddStatus?: string;

  @IsOptional()
  @IsString()
  idVerificationStatus?: string;

  @IsOptional()
  @IsString()
  amlCheckStatus?: string;

  @IsOptional()
  @IsString()
  conflictCheckStatus?: string;

  @IsOptional()
  @IsString()
  professionalClearanceStatus?: string;

  // --- Conversion Data ---
  @IsOptional()
  @IsDateString()
  expectedCloseDate?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  winProbability?: number;

  @IsOptional()
  @IsNumber()
  pipelineValue?: number;

  @IsOptional()
  @IsString()
  lostReason?: string;
}
