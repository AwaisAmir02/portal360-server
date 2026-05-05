const fs = require('fs');
const path = './src/modules/crm-v2/crm-v2.service.ts';
let content = fs.readFileSync(path, 'utf8');

const newFieldsMapping = `
          entitySubType: dto.entity.entitySubType?.trim(),
          gstRegistered: dto.entity.gstRegistered ?? false,
          gstEffectiveDate: dto.entity.gstEffectiveDate ? new Date(dto.entity.gstEffectiveDate) : undefined,
          gstAccountingMethod: dto.entity.gstAccountingMethod?.trim(),
          paygWithholdingRegDate: dto.entity.paygWithholdingRegDate ? new Date(dto.entity.paygWithholdingRegDate) : undefined,
          paygInstalmentRegistered: dto.entity.paygInstalmentRegistered ?? false,
          paygInstalmentAmount: dto.entity.paygInstalmentAmount != null ? new Prisma.Decimal(dto.entity.paygInstalmentAmount) : undefined,
          fbtRegistered: dto.entity.fbtRegistered ?? false,
          fbtYearEnd: dto.entity.fbtYearEnd?.trim(),
          fuelTaxCreditsRegistered: dto.entity.fuelTaxCreditsRegistered ?? false,
          exciseRegistered: dto.entity.exciseRegistered ?? false,
          tparIndustry: dto.entity.tparIndustry ?? false,
          div7aExposure: dto.entity.div7aExposure ?? false,
          taxReturnType: dto.entity.taxReturnType?.trim(),
          lodgementDueDate: dto.entity.lodgementDueDate ? new Date(dto.entity.lodgementDueDate) : undefined,
          taxAgentLodgementStatus: dto.entity.taxAgentLodgementStatus?.trim(),
          taxYearEnd: dto.entity.taxYearEnd?.trim(),
          priorYearReturnStatus: dto.entity.priorYearReturnStatus?.trim(),
          atoPaymentPlanActive: dto.entity.atoPaymentPlanActive ?? false,
          atoPaymentPlanAmount: dto.entity.atoPaymentPlanAmount != null ? new Prisma.Decimal(dto.entity.atoPaymentPlanAmount) : undefined,
          atoPaymentPlanFrequency: dto.entity.atoPaymentPlanFrequency?.trim(),
          atoDebtFlag: dto.entity.atoDebtFlag ?? false,
          trusteeType: dto.entity.trusteeType?.trim(),
          trustDeedDate: dto.entity.trustDeedDate ? new Date(dto.entity.trustDeedDate) : undefined,
          fteMade: dto.entity.fteMade ?? false,
          fteYearMade: dto.entity.fteYearMade?.trim(),
          interposedEntityElection: dto.entity.interposedEntityElection ?? false,
          vestingDate: dto.entity.vestingDate ? new Date(dto.entity.vestingDate) : undefined,
          registeredOfficeAddress: dto.entity.registeredOfficeAddress?.trim(),
          principalPlaceOfBusiness: dto.entity.principalPlaceOfBusiness?.trim(),
          companySecretary: dto.entity.companySecretary?.trim(),
          shareholderAgreementsFlag: dto.entity.shareholderAgreementsFlag ?? false,
          corporateTrusteeFlag: dto.entity.corporateTrusteeFlag ?? false,
          smsfTrusteeStructure: dto.entity.smsfTrusteeStructure?.trim(),
          auditorName: dto.entity.auditorName?.trim(),
          auditorRegNumber: dto.entity.auditorRegNumber?.trim(),
          investmentStrategyDate: dto.entity.investmentStrategyDate ? new Date(dto.entity.investmentStrategyDate) : undefined,
          pensionPhaseFlag: dto.entity.pensionPhaseFlag ?? false,
          tbaCapTrackingFlag: dto.entity.tbaCapTrackingFlag ?? false,
          smsfAnnualReturnDueDate: dto.entity.smsfAnnualReturnDueDate ? new Date(dto.entity.smsfAnnualReturnDueDate) : undefined,
          partnershipAgreementDate: dto.entity.partnershipAgreementDate ? new Date(dto.entity.partnershipAgreementDate) : undefined,
          clientSinceDate: dto.entity.clientSinceDate ? new Date(dto.entity.clientSinceDate) : undefined,
          responsiblePartnerId: dto.entity.responsiblePartnerId?.trim(),
          responsibleManagerId: dto.entity.responsibleManagerId?.trim(),
          billingContactId: dto.entity.billingContactId?.trim(),
          feeArrangement: dto.entity.feeArrangement?.trim(),
          riskRating: dto.entity.riskRating?.trim(),
          sourceOfFundsDate: dto.entity.sourceOfFundsDate ? new Date(dto.entity.sourceOfFundsDate) : undefined,
          kycVerifiedDate: dto.entity.kycVerifiedDate ? new Date(dto.entity.kycVerifiedDate) : undefined,
          kycMethod: dto.entity.kycMethod?.trim(),
          countryOfTaxResidence: dto.entity.countryOfTaxResidence?.trim(),
          doubleTaxTreatyFlag: dto.entity.doubleTaxTreatyFlag ?? false,
`;

content = content.replace(
  `          parentEntityId: dto.entity.parentEntityId,
        },`,
  `          parentEntityId: dto.entity.parentEntityId,
${newFieldsMapping}
        },`
);

fs.writeFileSync(path, content);
console.log('Service mapping Updated successfully');
