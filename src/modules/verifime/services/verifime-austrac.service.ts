import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { AzureOpenAiService } from '../../../common/services/azure-openai.service';

type RiskFactor = { factor: string; level: 'low' | 'medium' | 'high'; description: string };
type MitigationFactor = { factor: string; description: string; control: string };

type ExtractedProgram = {
  riskFactors: RiskFactor[];
  mitigationFactors: MitigationFactor[];
  customerTypes: string[];
  summary: string;
};

// Hardcoded risk-factor → check-type mapping
const RISK_MAPPING: Record<string, string[]> = {
  high_value_clients: ['individual_domestic_6_00', 'ongoing_pep_sanctions', 'adverse_media'],
  international_transfers: ['individual_international', 'austrac_ifti'],
  business_clients: ['private_company', 'public_company', 'partnership'],
  pep_exposure: ['ongoing_pep_sanctions', 'adverse_media'],
  complex_structures: ['trust', 'smsf', 'complex_company'],
  cash_intensive: ['transaction_monitoring', 'individual_domestic_4_50'],
  digital_assets: ['transaction_monitoring', 'individual_domestic_6_00'],
  property_transactions: ['individual_domestic_6_00', 'trust', 'private_company'],
  remittance: ['individual_international', 'transaction_monitoring', 'austrac_ifti'],
  anonymous_clients: ['individual_domestic_4_50', 'adverse_media'],
  non_resident_customers: ['individual_international', 'adverse_media'],
  loan_products: ['individual_domestic_4_50', 'individual_domestic_6_00'],
  insurance_products: ['individual_domestic_4_50', 'ongoing_pep_sanctions'],
  superannuation: ['smsf', 'individual_domestic_4_50'],
};

@Injectable()
export class VerifimeAustracService {
  private readonly logger = new Logger(VerifimeAustracService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly openAi: AzureOpenAiService,
  ) {}

  // ─── AI extraction ────────────────────────────────────────────────────────

  async extractRiskFactorsFromDocument(
    fileBuffer: Buffer,
    mimeType: string,
  ): Promise<ExtractedProgram> {
    const text = this.extractTextFromBuffer(fileBuffer, mimeType);
    const truncated = text.slice(0, 8000);

    const systemPrompt = `You are an AML/CTF compliance analyst. Extract risk information from the AUSTRAC compliance document and respond with valid JSON only.`;
    const userPrompt = `Analyse this AUSTRAC compliance document and extract:\n1. riskFactors: array of {factor: string, level: "low"|"medium"|"high", description: string}\n2. mitigationFactors: array of {factor: string, description: string, control: string}\n3. customerTypes: string array of customer types mentioned\n4. summary: 2-3 sentence plain-English summary\n\nRespond with JSON only, no markdown. Document:\n${truncated}`;

    let extracted: ExtractedProgram = { riskFactors: [], mitigationFactors: [], customerTypes: [], summary: '' };

    try {
      const response = await this.openAi.chat({
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0.1,
        maxTokens: 2000,
      });
      const json = response.replace(/^```json\n?|```$/g, '').trim();
      extracted = JSON.parse(json) as ExtractedProgram;
    } catch (err) {
      this.logger.warn(`AI extraction failed: ${err instanceof Error ? err.message : String(err)}`);
    }

    return extracted;
  }

  private extractTextFromBuffer(buffer: Buffer, mimeType: string): string {
    if (mimeType === 'text/plain') {
      return buffer.toString('utf-8');
    }
    // Extract readable ASCII from PDF/DOCX binary (best-effort without a parsing library)
    return buffer.toString('latin1').replace(/[^\x20-\x7E\n\r\t]/g, ' ').replace(/ {3,}/g, ' ').trim();
  }

  // ─── Risk mapping ─────────────────────────────────────────────────────────

  mapRiskFactorsToVerificationChecks(
    riskFactors: RiskFactor[],
    customerTypes: string[],
  ): { mappings: object[]; recommendedChecks: string[]; otherChecks: string[] } {
    const allCheckTypes = Object.values(RISK_MAPPING).flat();
    const recommended = new Set<string>();
    const mappings: object[] = [];

    for (const rf of riskFactors) {
      const factorKey = rf.factor.toLowerCase().replace(/[^a-z0-9]+/g, '_');
      const matched = RISK_MAPPING[factorKey] ?? this.fuzzyMatchRisk(rf.factor);
      if (matched.length > 0) {
        if (rf.level === 'high') matched.forEach((c) => recommended.add(c));
        mappings.push({ riskFactor: rf.factor, verificationTypes: matched, isRecommended: rf.level === 'high', reason: rf.description });
      }
    }

    // Derive from customer types
    for (const ct of customerTypes) {
      const ctKey = ct.toLowerCase().replace(/[^a-z0-9]+/g, '_');
      const matched = RISK_MAPPING[ctKey] ?? this.fuzzyMatchRisk(ct);
      if (matched.length > 0) {
        matched.forEach((c) => recommended.add(c));
      }
    }

    const recommendedChecks = [...recommended];
    const otherChecks = [...new Set(allCheckTypes)].filter((c) => !recommended.has(c));

    return { mappings, recommendedChecks, otherChecks };
  }

  private fuzzyMatchRisk(riskLabel: string): string[] {
    const lower = riskLabel.toLowerCase();
    for (const [key, checks] of Object.entries(RISK_MAPPING)) {
      const keyWords = key.split('_');
      if (keyWords.some((w) => lower.includes(w))) return checks;
    }
    return [];
  }

  deriveRiskFactorsFromFormData(programData: Record<string, unknown>): RiskFactor[] {
    const risks: RiskFactor[] = [];
    const step3 = (programData.step3 ?? {}) as Record<string, unknown>;
    const step1 = (programData.step1 ?? {}) as Record<string, unknown>;
    const step2 = (programData.step2 ?? {}) as Record<string, unknown>;

    const highRiskJurisdictions = (step3.highRiskJurisdictions as string[]) ?? [];
    if (highRiskJurisdictions.length > 0) {
      risks.push({
        factor: 'international_transfers',
        level: 'high',
        description: `Operates in high-risk jurisdictions: ${highRiskJurisdictions.join(', ')}`,
      });
    }

    const services = (step1.designatedServices as string[]) ?? [];
    if (services.some((s) => /remittance|transfer|foreign/i.test(s))) {
      risks.push({ factor: 'remittance', level: 'medium', description: 'Remittance or foreign currency services' });
    }
    if (services.some((s) => /digital|crypto|asset/i.test(s))) {
      risks.push({ factor: 'digital_assets', level: 'high', description: 'Digital asset or cryptocurrency services' });
    }
    if (services.some((s) => /cash|atm/i.test(s))) {
      risks.push({ factor: 'cash_intensive', level: 'high', description: 'Cash-intensive services' });
    }

    const customerTypes = (step2.customerTypes as string[]) ?? [];
    if (customerTypes.some((c) => /pep|politically/i.test(c))) {
      risks.push({ factor: 'pep_exposure', level: 'high', description: 'Politically exposed persons in customer base' });
    }
    if (customerTypes.some((c) => /business|corporate|company/i.test(c))) {
      risks.push({ factor: 'business_clients', level: 'medium', description: 'Business and corporate clients' });
    }
    if (customerTypes.some((c) => /high.value|premium|wealthy/i.test(c))) {
      risks.push({ factor: 'high_value_clients', level: 'high', description: 'High-value or wealthy clients' });
    }
    if (customerTypes.some((c) => /international|non.resident|foreign/i.test(c))) {
      risks.push({ factor: 'non_resident_customers', level: 'medium', description: 'International or non-resident customers' });
    }

    const transactionTypes = (step3.transactionTypes as string[]) ?? [];
    if (transactionTypes.some((t) => /property|real.estate/i.test(t))) {
      risks.push({ factor: 'property_transactions', level: 'medium', description: 'Property or real estate transactions' });
    }

    return risks;
  }

  async saveRiskMapping(params: {
    clientId: string;
    austracProgramId: string;
    riskFactors: RiskFactor[];
    customerTypes: string[];
  }) {
    const { mappings, recommendedChecks, otherChecks } = this.mapRiskFactorsToVerificationChecks(
      params.riskFactors,
      params.customerTypes,
    );
    return this.prisma.verifimeRiskMapping.upsert({
      where: { clientId: params.clientId },
      create: {
        clientId: params.clientId,
        austracProgramId: params.austracProgramId,
        mappings: mappings as object,
        recommendedChecks,
        otherChecks,
      },
      update: {
        austracProgramId: params.austracProgramId,
        mappings: mappings as object,
        recommendedChecks,
        otherChecks,
      },
    });
  }
}
