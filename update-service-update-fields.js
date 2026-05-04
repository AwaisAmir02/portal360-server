const fs = require('fs');
const path = './src/modules/crm-v2/crm-v2.service.ts';
let content = fs.readFileSync(path, 'utf8');

const newFieldsUpdate = `
    if (dto.entitySubType !== undefined) data.entitySubType = dto.entitySubType?.trim() || null;
    if (dto.gstRegistered !== undefined) data.gstRegistered = dto.gstRegistered;
    if (dto.gstEffectiveDate !== undefined) data.gstEffectiveDate = dto.gstEffectiveDate ? new Date(dto.gstEffectiveDate) : null;
    if (dto.gstAccountingMethod !== undefined) data.gstAccountingMethod = dto.gstAccountingMethod?.trim() || null;
    if (dto.paygWithholdingRegDate !== undefined) data.paygWithholdingRegDate = dto.paygWithholdingRegDate ? new Date(dto.paygWithholdingRegDate) : null;
    if (dto.paygInstalmentRegistered !== undefined) data.paygInstalmentRegistered = dto.paygInstalmentRegistered;
    if (dto.paygInstalmentAmount !== undefined) data.paygInstalmentAmount = dto.paygInstalmentAmount != null ? new Prisma.Decimal(dto.paygInstalmentAmount) : null;
    if (dto.fbtRegistered !== undefined) data.fbtRegistered = dto.fbtRegistered;
    if (dto.fbtYearEnd !== undefined) data.fbtYearEnd = dto.fbtYearEnd?.trim() || null;
    if (dto.fuelTaxCreditsRegistered !== undefined) data.fuelTaxCreditsRegistered = dto.fuelTaxCreditsRegistered;
    if (dto.exciseRegistered !== undefined) data.exciseRegistered = dto.exciseRegistered;
    if (dto.tparIndustry !== undefined) data.tparIndustry = dto.tparIndustry;
    if (dto.div7aExposure !== undefined) data.div7aExposure = dto.div7aExposure;
    if (dto.taxReturnType !== undefined) data.taxReturnType = dto.taxReturnType?.trim() || null;
    if (dto.lodgementDueDate !== undefined) data.lodgementDueDate = dto.lodgementDueDate ? new Date(dto.lodgementDueDate) : null;
    if (dto.taxAgentLodgementStatus !== undefined) data.taxAgentLodgementStatus = dto.taxAgentLodgementStatus?.trim() || null;
    if (dto.taxYearEnd !== undefined) data.taxYearEnd = dto.taxYearEnd?.trim() || null;
    if (dto.priorYearReturnStatus !== undefined) data.priorYearReturnStatus = dto.priorYearReturnStatus?.trim() || null;
    if (dto.atoPaymentPlanActive !== undefined) data.atoPaymentPlanActive = dto.atoPaymentPlanActive;
    if (dto.atoPaymentPlanAmount !== undefined) data.atoPaymentPlanAmount = dto.atoPaymentPlanAmount != null ? new Prisma.Decimal(dto.atoPaymentPlanAmount) : null;
    if (dto.atoPaymentPlanFrequency !== undefined) data.atoPaymentPlanFrequency = dto.atoPaymentPlanFrequency?.trim() || null;
    if (dto.atoDebtFlag !== undefined) data.atoDebtFlag = dto.atoDebtFlag;
    if (dto.trusteeType !== undefined) data.trusteeType = dto.trusteeType?.trim() || null;
    if (dto.trustDeedDate !== undefined) data.trustDeedDate = dto.trustDeedDate ? new Date(dto.trustDeedDate) : null;
    if (dto.fteMade !== undefined) data.fteMade = dto.fteMade;
    if (dto.fteYearMade !== undefined) data.fteYearMade = dto.fteYearMade?.trim() || null;
    if (dto.interposedEntityElection !== undefined) data.interposedEntityElection = dto.interposedEntityElection;
    if (dto.vestingDate !== undefined) data.vestingDate = dto.vestingDate ? new Date(dto.vestingDate) : null;
    if (dto.registeredOfficeAddress !== undefined) data.registeredOfficeAddress = dto.registeredOfficeAddress?.trim() || null;
    if (dto.principalPlaceOfBusiness !== undefined) data.principalPlaceOfBusiness = dto.principalPlaceOfBusiness?.trim() || null;
    if (dto.companySecretary !== undefined) data.companySecretary = dto.companySecretary?.trim() || null;
    if (dto.shareholderAgreementsFlag !== undefined) data.shareholderAgreementsFlag = dto.shareholderAgreementsFlag;
    if (dto.corporateTrusteeFlag !== undefined) data.corporateTrusteeFlag = dto.corporateTrusteeFlag;
    if (dto.smsfTrusteeStructure !== undefined) data.smsfTrusteeStructure = dto.smsfTrusteeStructure?.trim() || null;
    if (dto.auditorName !== undefined) data.auditorName = dto.auditorName?.trim() || null;
    if (dto.auditorRegNumber !== undefined) data.auditorRegNumber = dto.auditorRegNumber?.trim() || null;
    if (dto.investmentStrategyDate !== undefined) data.investmentStrategyDate = dto.investmentStrategyDate ? new Date(dto.investmentStrategyDate) : null;
    if (dto.pensionPhaseFlag !== undefined) data.pensionPhaseFlag = dto.pensionPhaseFlag;
    if (dto.tbaCapTrackingFlag !== undefined) data.tbaCapTrackingFlag = dto.tbaCapTrackingFlag;
    if (dto.smsfAnnualReturnDueDate !== undefined) data.smsfAnnualReturnDueDate = dto.smsfAnnualReturnDueDate ? new Date(dto.smsfAnnualReturnDueDate) : null;
    if (dto.partnershipAgreementDate !== undefined) data.partnershipAgreementDate = dto.partnershipAgreementDate ? new Date(dto.partnershipAgreementDate) : null;
    if (dto.clientSinceDate !== undefined) data.clientSinceDate = dto.clientSinceDate ? new Date(dto.clientSinceDate) : null;
    if (dto.responsiblePartnerId !== undefined) data.responsiblePartnerId = dto.responsiblePartnerId?.trim() || null;
    if (dto.responsibleManagerId !== undefined) data.responsibleManagerId = dto.responsibleManagerId?.trim() || null;
    if (dto.billingContactId !== undefined) data.billingContactId = dto.billingContactId?.trim() || null;
    if (dto.feeArrangement !== undefined) data.feeArrangement = dto.feeArrangement?.trim() || null;
    if (dto.riskRating !== undefined) data.riskRating = dto.riskRating?.trim() || null;
    if (dto.sourceOfFundsDate !== undefined) data.sourceOfFundsDate = dto.sourceOfFundsDate ? new Date(dto.sourceOfFundsDate) : null;
    if (dto.kycVerifiedDate !== undefined) data.kycVerifiedDate = dto.kycVerifiedDate ? new Date(dto.kycVerifiedDate) : null;
    if (dto.kycMethod !== undefined) data.kycMethod = dto.kycMethod?.trim() || null;
    if (dto.countryOfTaxResidence !== undefined) data.countryOfTaxResidence = dto.countryOfTaxResidence?.trim() || null;
    if (dto.doubleTaxTreatyFlag !== undefined) data.doubleTaxTreatyFlag = dto.doubleTaxTreatyFlag;
`;

content = content.replace(
  `    if (dto.parentEntityId !== undefined) data.parentEntityId = dto.parentEntityId;`,
  `    if (dto.parentEntityId !== undefined) data.parentEntityId = dto.parentEntityId;
${newFieldsUpdate}`
);

fs.writeFileSync(path, content);
console.log('Service Update mapping Updated successfully');
