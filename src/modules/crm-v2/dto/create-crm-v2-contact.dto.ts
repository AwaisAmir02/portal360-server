import { IsArray, IsBoolean, IsDateString, IsEmail, IsOptional, IsString, ValidateIf, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { CustomFieldValueInputDto } from './create-add-client-wizard.dto';

export class CreateCrmV2ContactDto {
  @IsString()
  firstName!: string;

  @IsOptional() @IsString() middleName?: string;
  @IsOptional() @IsString() lastName?: string;
  @IsOptional() @IsString() preferredName?: string;
  @IsOptional() @IsString() formerName?: string;
  @IsOptional() @IsString() title?: string;
  @IsOptional() @IsString() suffix?: string;
  @IsOptional() @IsDateString() dateOfBirth?: string;
  @IsOptional() @IsString() gender?: string;
  @IsOptional() @IsString() placeOfBirth?: string;
  @IsOptional() @IsBoolean() deceasedFlag?: boolean;
  @IsOptional() @IsDateString() dateOfDeath?: string;

  // Tax & Government
  @IsOptional() @IsString() tfn?: string;
  @IsOptional() @IsString() abn?: string;
  @IsOptional() @IsString() din?: string;
  @IsOptional() @IsString() taxResidencyStatus?: string;
  @IsOptional() @IsString() countryOfTaxResidency?: string;
  @IsOptional() @IsString() foreignTaxIdNumber?: string;
  @IsOptional() @IsBoolean() medicareLevyExemption?: boolean;
  @IsOptional() @IsString() medicareLevyExemptionReason?: string;
  @IsOptional() @IsBoolean() helpHecsFlag?: boolean;
  @IsOptional() @IsBoolean() financialSupplementDebt?: boolean;

  // Contact
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsEmail() emailSecondary?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() phoneMobile?: string;
  @IsOptional() @IsString() phoneHome?: string;
  @IsOptional() @IsString() phoneWork?: string;
  @IsOptional() @IsString() preferredContactMethod?: string;
  @IsOptional() @IsString() preferredContactTime?: string;
  @IsOptional() @IsBoolean() doNotContact?: boolean;
  @IsOptional() @IsString() doNotContactReason?: string;

  // Address
  @IsOptional() @IsString() residentialStreet?: string;
  @IsOptional() @IsString() residentialSuburb?: string;
  @IsOptional() @IsString() residentialState?: string;
  @IsOptional() @IsString() residentialPostcode?: string;
  @IsOptional() @IsString() residentialCountry?: string;
  @IsOptional() @IsString() postalStreet?: string;
  @IsOptional() @IsString() postalSuburb?: string;
  @IsOptional() @IsString() postalState?: string;
  @IsOptional() @IsString() postalPostcode?: string;
  @IsOptional() @IsString() postalCountry?: string;
  @IsOptional() @IsDateString() addressValidFrom?: string;
  @IsOptional() @IsString() overseasAddress?: string;

  // Spouse / Family
  @IsOptional() @IsString() spouseContactId?: string;
  @IsOptional() @IsString() relationshipType?: string;
  @IsOptional() @IsDateString() relationshipFromDate?: string;
  @IsOptional() @IsDateString() relationshipToDate?: string;

  // Employment
  @IsOptional() @IsString() employmentStatus?: string;
  @IsOptional() @IsString() employerName?: string;
  @IsOptional() @IsString() employerAbn?: string;
  @IsOptional() @IsString() occupation?: string;
  @IsOptional() @IsString() anzscoCode?: string;
  @IsOptional() @IsString() industry?: string;
  @IsOptional() @IsBoolean() salarySacrifice?: boolean;
  @IsOptional() @IsBoolean() closelyHeldEmployee?: boolean;

  // Super
  @IsOptional() @IsBoolean() smsfMember?: boolean;
  @IsOptional() @IsString() linkedSmsfEntityId?: string;
  @IsOptional() @IsString() apraFundName?: string;
  @IsOptional() @IsString() apraFundUsi?: string;
  @IsOptional() @IsString() memberAccountNumber?: string;
  @IsOptional() @IsString() transferBalanceCapStatus?: string;
  @IsOptional() @IsBoolean() pensionPhase?: boolean;
  @IsOptional() @IsString() deathBenefitNomination?: string;

  // Residency & Visa
  @IsOptional() @IsString() citizenship?: string;
  @IsOptional() @IsString() countryOfBirth?: string;
  @IsOptional() @IsBoolean() australianResidentForTax?: boolean;
  @IsOptional() @IsString() visaType?: string;
  @IsOptional() @IsString() visaSubclass?: string;
  @IsOptional() @IsDateString() visaExpiryDate?: string;
  @IsOptional() @IsBoolean() workingHolidayMaker?: boolean;

  // KYC / AML
  @IsOptional() @IsBoolean() idVerified?: boolean;
  @IsOptional() @IsDateString() verificationDate?: string;
  @IsOptional() @IsString() verificationMethod?: string;
  @IsOptional() @IsString() idDocumentType?: string;
  @IsOptional() @IsString() idDocumentNumber?: string;
  @IsOptional() @IsDateString() idDocumentExpiry?: string;
  @IsOptional() @IsString() idIssuingCountryState?: string;
  @IsOptional() @IsBoolean() pepFlag?: boolean;
  @IsOptional() @IsBoolean() sanctionsCheck?: boolean;
  @IsOptional() @IsDateString() sanctionsCheckDate?: string;
  @IsOptional() @IsString() sourceOfWealth?: string;
  @IsOptional() @IsString() riskRating?: string;
  @IsOptional() @IsDateString() riskRatingReviewDate?: string;

  // Practice management
  @IsOptional() @IsBoolean() engagementLetterSigned?: boolean;
  @IsOptional() @IsDateString() engagementLetterDate?: string;
  @IsOptional() @IsBoolean() privacyConsentGiven?: boolean;
  @IsOptional() @IsDateString() privacyConsentDate?: string;
  @IsOptional() @IsBoolean() marketingOptIn?: boolean;
  @IsOptional() @IsString() preferredLanguage?: string;
  @IsOptional() @IsBoolean() interpreterRequired?: boolean;
  @IsOptional() @IsString() contactStatus?: string;
  @IsOptional() @IsString() contactSource?: string;
  @IsOptional() @IsString() referredBy?: string;
  @IsOptional() @IsString() assignedStaffId?: string;
  @IsOptional() @IsString() internalNotes?: string;
  @IsOptional() @IsBoolean() sensitivityFlag?: boolean;

  // Existing
  @IsOptional() @IsString() role?: string;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsString() imageUrl?: string;
  @IsOptional() @IsBoolean() isPrimaryContact?: boolean;
  @IsOptional() @IsBoolean() hasPortalAccess?: boolean;

  @ValidateIf((o: CreateCrmV2ContactDto) => o.hasPortalAccess === true)
  @IsOptional()
  @IsString()
  portalPassword?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CustomFieldValueInputDto)
  customFieldValues?: CustomFieldValueInputDto[];
}
