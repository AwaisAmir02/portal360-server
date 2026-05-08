import { IsArray, IsIn, IsNotEmpty, IsOptional, IsString, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export const CRM_CLIENT_TYPES = [
  'Individual / Couple',
  'Family Group',
  'Business Group',
  'SMSF Only',
  'Corporate Group',
] as const;

export const CRM_CLIENT_STATUSES = [
  'Active',
  'Inactive',
  'On Hold',
  'Ceased',
  'Archived',
] as const;

export const CRM_CLIENT_TIERS = ['Standard', 'Premium', 'Strategic', 'Key'] as const;

export const CRM_PREFERRED_CHANNELS = ['Email', 'Phone', 'Post', 'Portal'] as const;

export const CRM_KYC_STATUSES = [
  'Not Started',
  'In Progress',
  'Verified',
  'Needs Review',
  'Failed',
] as const;

export const CRM_AML_RISK_RATINGS = ['Low', 'Medium', 'High'] as const;

export class ClientRecordIdentityDto {
  @IsOptional()
  @IsString()
  clientNumber?: string;

  @IsString()
  @IsNotEmpty()
  clientName!: string;

  @IsString()
  @IsIn(CRM_CLIENT_TYPES as unknown as string[])
  clientType!: (typeof CRM_CLIENT_TYPES)[number];

  @IsOptional()
  @IsString()
  @IsIn(CRM_CLIENT_STATUSES as unknown as string[])
  clientStatus?: (typeof CRM_CLIENT_STATUSES)[number];

  @IsOptional()
  @IsString()
  clientSinceDate?: string;

  @IsOptional()
  @IsString()
  @IsIn(CRM_CLIENT_TIERS as unknown as string[])
  clientTier?: (typeof CRM_CLIENT_TIERS)[number];

  @IsOptional()
  @IsString()
  industry?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];
}

export class ClientRecordRelationshipsDto {
  @IsOptional()
  @IsString()
  primaryContactId?: string;

  @IsOptional()
  @IsString()
  secondaryContactId?: string;

  @IsOptional()
  @IsString()
  primaryEntityId?: string;
}

export class ClientRecordCommsDto {
  @IsOptional()
  @IsString()
  @IsIn(CRM_PREFERRED_CHANNELS as unknown as string[])
  preferredChannel?: (typeof CRM_PREFERRED_CHANNELS)[number];

  @IsOptional()
  @IsString()
  correspondenceName?: string;

  @IsOptional()
  @IsString()
  correspondenceAddress?: string;

  @IsOptional()
  @IsString()
  languagePreference?: string;

  @IsOptional()
  @IsString()
  specialCommunicationNotes?: string;

  @IsOptional()
  newsletterOptIn?: boolean;

  @IsOptional()
  doNotMarket?: boolean;
}

export class ClientRecordAmlDto {
  @IsOptional()
  @IsString()
  @IsIn(CRM_KYC_STATUSES as unknown as string[])
  kycStatus?: (typeof CRM_KYC_STATUSES)[number];

  @IsOptional()
  @IsString()
  kycLastVerifiedDate?: string;

  @IsOptional()
  @IsString()
  kycNextReviewDue?: string;

  @IsOptional()
  @IsString()
  @IsIn(CRM_AML_RISK_RATINGS as unknown as string[])
  amlRiskRating?: (typeof CRM_AML_RISK_RATINGS)[number];

  @IsOptional()
  @IsString()
  amlRiskRatingDate?: string;

  @IsOptional()
  @IsString()
  amlNotes?: string;
}

export class ClientRecordInternalNotesDto {
  @IsOptional()
  @IsString()
  clientRiskRating?: string;

  @IsOptional()
  @IsString()
  riskNotes?: string;

  @IsOptional()
  sensitiveClientFlag?: boolean;

  @IsOptional()
  @IsString()
  sensitivityReason?: string;

  @IsOptional()
  partnerSignOffRequired?: boolean;

  @IsOptional()
  @IsString()
  internalNotes?: string;
}

export class CreateCrmClientRecordDto {
  @ValidateNested()
  @Type(() => ClientRecordIdentityDto)
  identity!: ClientRecordIdentityDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => ClientRecordRelationshipsDto)
  relationships?: ClientRecordRelationshipsDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => ClientRecordCommsDto)
  comms?: ClientRecordCommsDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => ClientRecordAmlDto)
  aml?: ClientRecordAmlDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => ClientRecordInternalNotesDto)
  internal?: ClientRecordInternalNotesDto;
}

