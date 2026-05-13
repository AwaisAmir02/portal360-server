import { VerifimePricingCategory } from '@prisma/client';

export interface VerificationPricingEntry {
  label: string;
  description: string;
  price: number | null;
  isPOA: boolean;
  category: VerifimePricingCategory;
}

export const VERIFICATION_PRICING: Record<string, VerificationPricingEntry> = {
  individual_domestic_4_50: {
    label: 'Individual (Domestic) - 1 Photo ID',
    description: 'Government source checks, 1 photo ID, Biometrics & PEP/Sanctions',
    price: 4.5,
    isPOA: false,
    category: VerifimePricingCategory.INDIVIDUAL,
  },
  individual_domestic_6_00: {
    label: 'Individual (Domestic) - 2 Photo ID',
    description: 'Government source checks, 2 photo ID, Biometrics & PEP/Sanctions',
    price: 6.0,
    isPOA: false,
    category: VerifimePricingCategory.INDIVIDUAL,
  },
  individual_international: {
    label: 'Individual (International)',
    description: 'International KYC — Legal name, address, DoB, 2 photo ID, Biometrics & PEP/Sanctions',
    price: 8.0,
    isPOA: false,
    category: VerifimePricingCategory.INDIVIDUAL,
  },
  sole_trader: {
    label: 'Sole Trader',
    description: 'Business check, Individual verification, PEP & Sanctions',
    price: 9.0,
    isPOA: false,
    category: VerifimePricingCategory.ORGANISATION,
  },
  partnership: {
    label: 'Partnership',
    description: 'Partnership agreement review, 2 identity verifications, PEP & Sanctions',
    price: 12.0,
    isPOA: false,
    category: VerifimePricingCategory.ORGANISATION,
  },
  private_company: {
    label: 'Private Company',
    description: 'Company search, Regulatory checks, Up to 2 Directors/Shareholders, PEP & Sanctions',
    price: 14.0,
    isPOA: false,
    category: VerifimePricingCategory.ORGANISATION,
  },
  public_company: {
    label: 'Public Company (Domestic)',
    description: 'Listing verification, 1 Director/Company Officer ID check, PEP & Sanctions',
    price: 16.0,
    isPOA: false,
    category: VerifimePricingCategory.ORGANISATION,
  },
  complex_company: {
    label: 'Complex Company Structure',
    description: 'Listing + additional company verification, 2 Director ID checks, PEP & Sanctions',
    price: 20.0,
    isPOA: false,
    category: VerifimePricingCategory.ORGANISATION,
  },
  smsf: {
    label: 'Self Managed Super Fund (SMSF)',
    description: 'AI + manual doc review, Trustee verification, Settlor, Up to 2 Directors/Beneficiaries, PEP & Sanctions',
    price: 14.0,
    isPOA: false,
    category: VerifimePricingCategory.ORGANISATION,
  },
  trust: {
    label: 'Trust (Regulated/Unregulated)',
    description: 'AI + manual doc review, Trustee verification, Settlor, Up to 2 Directors/Beneficiaries, PEP & Sanctions',
    price: 14.0,
    isPOA: false,
    category: VerifimePricingCategory.ORGANISATION,
  },
  ongoing_pep_sanctions: {
    label: 'Ongoing PEP & Sanctions Screening',
    description: 'Per individual, per year',
    price: 3.0,
    isPOA: false,
    category: VerifimePricingCategory.ADDITIONAL,
  },
  adverse_media: {
    label: 'Adverse Media Checks',
    description: 'Adverse media screening',
    price: 3.0,
    isPOA: false,
    category: VerifimePricingCategory.ADDITIONAL,
  },
  austrac_ifti: {
    label: 'AUSTRAC IFTI Reporting (Annual)',
    description: 'Price on application',
    price: null,
    isPOA: true,
    category: VerifimePricingCategory.ADDITIONAL,
  },
  transaction_monitoring: {
    label: 'Transaction Monitoring',
    description: 'Proprietary business intelligence tool — price on application',
    price: null,
    isPOA: true,
    category: VerifimePricingCategory.ADDITIONAL,
  },
  austrac_compliance: {
    label: 'Annual AUSTRAC Compliance Report Builder',
    description: 'Price on application',
    price: null,
    isPOA: true,
    category: VerifimePricingCategory.ADDITIONAL,
  },
};

export const VERIFIME_BASE_URL =
  process.env.VERIFIME_API_URL ?? 'https://api.stage.verifime.com';
