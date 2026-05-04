const fs = require('fs');
const path = './src/modules/crm-v2/dto/create-add-client-wizard.dto.ts';
let content = fs.readFileSync(path, 'utf8');

content = content.replace(
`export enum EntityTypeInput {
  Company = 'Company',
  Individual = 'Individual',
  Trust = 'Trust',
}`,
`export enum EntityTypeInput {
  Company = 'Company',
  Individual = 'Individual',
  SoleTrader = 'SoleTrader',
  Partnership = 'Partnership',
  Trust = 'Trust',
  SuperannuationFund = 'SuperannuationFund',
  Association = 'Association',
  GovernmentEntity = 'GovernmentEntity',
  JointVenture = 'JointVenture',
}`);

const newFields = `
  @IsOptional() @IsString() entitySubType?: string;
  @IsOptional() @IsBoolean() gstRegistered?: boolean;
  @IsOptional() @IsDateString() gstEffectiveDate?: string;
  @IsOptional() @IsString() gstAccountingMethod?: string;
  @IsOptional() @IsDateString() paygWithholdingRegDate?: string;
  @IsOptional() @IsBoolean() paygInstalmentRegistered?: boolean;
  @IsOptional() @IsNumber() paygInstalmentAmount?: number;
  @IsOptional() @IsBoolean() fbtRegistered?: boolean;
  @IsOptional() @IsString() fbtYearEnd?: string;
  @IsOptional() @IsBoolean() fuelTaxCreditsRegistered?: boolean;
  @IsOptional() @IsBoolean() exciseRegistered?: boolean;
  @IsOptional() @IsBoolean() tparIndustry?: boolean;
  @IsOptional() @IsBoolean() div7aExposure?: boolean;
  @IsOptional() @IsString() taxReturnType?: string;
  @IsOptional() @IsDateString() lodgementDueDate?: string;
  @IsOptional() @IsString() taxAgentLodgementStatus?: string;
  @IsOptional() @IsString() taxYearEnd?: string;
  @IsOptional() @IsString() priorYearReturnStatus?: string;
  @IsOptional() @IsBoolean() atoPaymentPlanActive?: boolean;
  @IsOptional() @IsNumber() atoPaymentPlanAmount?: number;
  @IsOptional() @IsString() atoPaymentPlanFrequency?: string;
  @IsOptional() @IsBoolean() atoDebtFlag?: boolean;
  @IsOptional() @IsString() trusteeType?: string;
  @IsOptional() @IsDateString() trustDeedDate?: string;
  @IsOptional() @IsBoolean() fteMade?: boolean;
  @IsOptional() @IsString() fteYearMade?: string;
  @IsOptional() @IsBoolean() interposedEntityElection?: boolean;
  @IsOptional() @IsDateString() vestingDate?: string;
  @IsOptional() @IsString() registeredOfficeAddress?: string;
  @IsOptional() @IsString() principalPlaceOfBusiness?: string;
  @IsOptional() @IsString() companySecretary?: string;
  @IsOptional() @IsBoolean() shareholderAgreementsFlag?: boolean;
  @IsOptional() @IsBoolean() corporateTrusteeFlag?: boolean;
  @IsOptional() @IsString() smsfTrusteeStructure?: string;
  @IsOptional() @IsString() auditorName?: string;
  @IsOptional() @IsString() auditorRegNumber?: string;
  @IsOptional() @IsDateString() investmentStrategyDate?: string;
  @IsOptional() @IsBoolean() pensionPhaseFlag?: boolean;
  @IsOptional() @IsBoolean() tbaCapTrackingFlag?: boolean;
  @IsOptional() @IsDateString() smsfAnnualReturnDueDate?: string;
  @IsOptional() @IsDateString() partnershipAgreementDate?: string;
  @IsOptional() @IsDateString() clientSinceDate?: string;
  @IsOptional() @IsString() responsiblePartnerId?: string;
  @IsOptional() @IsString() responsibleManagerId?: string;
  @IsOptional() @IsString() billingContactId?: string;
  @IsOptional() @IsString() feeArrangement?: string;
  @IsOptional() @IsString() riskRating?: string;
  @IsOptional() @IsDateString() sourceOfFundsDate?: string;
  @IsOptional() @IsDateString() kycVerifiedDate?: string;
  @IsOptional() @IsString() kycMethod?: string;
  @IsOptional() @IsString() countryOfTaxResidence?: string;
  @IsOptional() @IsBoolean() doubleTaxTreatyFlag?: boolean;
`;

content = content.replace(
  `  @IsOptional()
  @IsString()
  parentEntityId?: string;`,
  `  @IsOptional()
  @IsString()
  parentEntityId?: string;
${newFields}`
);

fs.writeFileSync(path, content);
console.log('DTO Updated successfully');
