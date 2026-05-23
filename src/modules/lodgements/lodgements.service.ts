import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import type { UpdateLodgementStatusDto } from './dto/update-lodgement-status.dto';
import type { UpdateLodgementMetadataDto } from './dto/update-lodgement-metadata.dto';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface Lodgement {
  _id: string;
  organisationId: string;
  organisationName: string;
  entityType: string;
  isChild: boolean;
  type: string;
  frequency: string;
  financialYear: string;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  extensionDate?: string;
  hasExtension: boolean;
  status: string;
  lrn?: string | null;
  paymentAmount?: number | null;
  paymentDate?: string | null;
  paymentMethod?: string | null;
  notes?: string | null;
  taskId?: string | null;
  quarter?: number;
  month?: number;
}

export interface LodgementsListResult {
  success: true;
  count: number;
  total: number;
  page: number;
  pageSize: number;
  data: Lodgement[];
  kpi: {
    pending: number;
    overdue: number;
    lodged: number;
    compliancePct: number;
  };
}

// ─── Australian compliance matrix ────────────────────────────────────────────

type LodgementType =
  | 'BAS'
  | 'IAS'
  | 'COMPANY_TAX_RETURN'
  | 'ASIC_ANNUAL_REVIEW'
  | 'INDIVIDUAL_TAX_RETURN'
  | 'TRUST_TAX_RETURN'
  | 'TRUSTEE_RESOLUTION'
  | 'DISTRIBUTION_STATEMENT'
  | 'SMSF_ANNUAL_RETURN'
  | 'SMSF_AUDIT'
  | 'PARTNERSHIP_TAX_RETURN'
  | 'ANNUAL_REPORT'
  | 'STP_REPORTING';

const ENTITY_MATRIX: Record<string, LodgementType[]> = {
  COMPANY: ['BAS', 'COMPANY_TAX_RETURN', 'ASIC_ANNUAL_REVIEW'],
  INDIVIDUAL: ['INDIVIDUAL_TAX_RETURN'],
  SOLE_TRADER: ['INDIVIDUAL_TAX_RETURN', 'BAS', 'STP_REPORTING'],
  PARTNERSHIP: ['BAS', 'PARTNERSHIP_TAX_RETURN'],
  TRUST: ['BAS', 'TRUST_TAX_RETURN', 'TRUSTEE_RESOLUTION', 'DISTRIBUTION_STATEMENT'],
  SUPERANNUATION_FUND: ['SMSF_ANNUAL_RETURN', 'SMSF_AUDIT'],
  ASSOCIATION: ['ANNUAL_REPORT'],
  GOVERNMENT_ENTITY: ['ANNUAL_REPORT'],
  JOINT_VENTURE: ['BAS', 'COMPANY_TAX_RETURN'],
};

const TYPE_LABELS: Record<LodgementType, { label: string; frequency: string }> = {
  BAS: { label: 'BAS', frequency: 'Quarterly' },
  IAS: { label: 'IAS', frequency: 'Monthly' },
  COMPANY_TAX_RETURN: { label: 'Company Tax Return', frequency: 'Annual' },
  ASIC_ANNUAL_REVIEW: { label: 'ASIC Annual Review', frequency: 'Annual' },
  INDIVIDUAL_TAX_RETURN: { label: 'Individual Tax Return', frequency: 'Annual' },
  TRUST_TAX_RETURN: { label: 'Trust Tax Return', frequency: 'Annual' },
  TRUSTEE_RESOLUTION: { label: 'Trustee Resolution', frequency: 'Annual' },
  DISTRIBUTION_STATEMENT: { label: 'Distribution Statement', frequency: 'Annual' },
  SMSF_ANNUAL_RETURN: { label: 'SMSF Annual Return (SAR)', frequency: 'Annual' },
  SMSF_AUDIT: { label: 'SMSF Audit', frequency: 'Annual' },
  PARTNERSHIP_TAX_RETURN: { label: 'Partnership Tax Return', frequency: 'Annual' },
  ANNUAL_REPORT: { label: 'Annual Report', frequency: 'Annual' },
  STP_REPORTING: { label: 'STP Reporting', frequency: 'Monthly' },
};

// ─── Due date calculator ──────────────────────────────────────────────────────

function auFinancialYear(date: Date): { fyYear: number; fyLabel: string } {
  const month = date.getMonth(); // 0-indexed
  const year = date.getFullYear();
  // Australian FY: July 1 – June 30. FY2025 = Jul 2024 – Jun 2025
  const fyYear = month >= 6 ? year + 1 : year;
  return { fyYear, fyLabel: `FY${fyYear}` };
}

function calcDueDate(
  type: LodgementType,
  opts: {
    fyYear: number;
    quarter?: number;
    month?: number;
    hasExtension?: boolean;
  },
): Date {
  const { fyYear, quarter, month, hasExtension = false } = opts;

  switch (type) {
    // Australian BAS quarters map to FY quarters:
    // Q1 = Jul-Sep (due Oct 28), Q2 = Oct-Dec (due Feb 28 next cal yr),
    // Q3 = Jan-Mar (due Apr 28), Q4 = Apr-Jun (due Jul 28)
    case 'BAS': {
      if (quarter === 1) return new Date(fyYear - 1, 9, 28);  // Oct fyYear-1
      if (quarter === 2) return new Date(fyYear - 1, 1, 28);  // Feb fyYear (i.e. fyYear-1+1 = fyYear)
      if (quarter === 3) return new Date(fyYear, 3, 28);      // Apr fyYear
      if (quarter === 4) return new Date(fyYear, 6, 28);      // Jul fyYear
      return new Date(fyYear, 9, 31);
    }

    case 'IAS':
    case 'STP_REPORTING': {
      // 21st of the following calendar month
      const m = (month ?? 1) % 12; // 0-indexed next month
      const y = (month ?? 1) === 12 ? fyYear : fyYear - 1;
      return new Date(y, m, 21);
    }

    case 'INDIVIDUAL_TAX_RETURN':
      // Standard: Oct 31. With agent concession: May 15 of following year
      return hasExtension
        ? new Date(fyYear, 4, 15)   // May 15
        : new Date(fyYear - 1, 9, 31); // Oct 31

    case 'COMPANY_TAX_RETURN':
    case 'TRUST_TAX_RETURN':
    case 'PARTNERSHIP_TAX_RETURN':
      return hasExtension
        ? new Date(fyYear - 1, 1, 28) // Feb 28 (same FY – lodged by Feb of next cal year)
        : new Date(fyYear - 1, 9, 31); // Oct 31

    case 'TRUSTEE_RESOLUTION':
      return new Date(fyYear - 1, 5, 30); // June 30 — ALWAYS

    case 'DISTRIBUTION_STATEMENT':
      return new Date(fyYear - 1, 7, 31); // Aug 31

    case 'ASIC_ANNUAL_REVIEW':
      return new Date(fyYear - 1, 0, 31); // Jan 31 (simplified)

    case 'SMSF_ANNUAL_RETURN':
      return hasExtension
        ? new Date(fyYear - 1, 1, 28) // Feb 28
        : new Date(fyYear - 1, 9, 31); // Oct 31

    case 'SMSF_AUDIT':
      return new Date(fyYear - 1, 8, 30); // Sep 30

    case 'ANNUAL_REPORT':
      return new Date(fyYear - 1, 11, 31); // Dec 31

    default:
      return new Date(fyYear - 1, 9, 31);
  }
}

function deriveStatus(dueDate: Date, override?: string | null): string {
  if (override === 'lodged' || override === 'in_progress') return override;
  return dueDate < new Date() ? 'overdue' : 'pending';
}

// ─── Lodgement generators ─────────────────────────────────────────────────────

function generateForEntity(
  entity: { id: string; entityName: string; entityType: string },
  fyYear: number,
  overrideMap: Map<string, { status: string; lrn?: string | null; paymentAmount?: number | null; paymentDate?: string | null; paymentMethod?: string | null; notes?: string | null }>,
): Lodgement[] {
  const types = ENTITY_MATRIX[entity.entityType] ?? ['BAS', 'ANNUAL_REPORT'];
  const fyLabel = `FY${fyYear}`;
  const lodgements: Lodgement[] = [];

  for (const type of types) {
    const meta = TYPE_LABELS[type];
    if (!meta) continue;

    if (type === 'BAS') {
      // FY quarters: Q1=Jul-Sep, Q2=Oct-Dec, Q3=Jan-Mar, Q4=Apr-Jun
      const quarters = [
        { q: 1, start: new Date(fyYear - 1, 6, 1), end: new Date(fyYear - 1, 8, 30), label: `Q1 Jul-Sep ${fyYear - 1}` },
        { q: 2, start: new Date(fyYear - 1, 9, 1), end: new Date(fyYear - 1, 11, 31), label: `Q2 Oct-Dec ${fyYear - 1}` },
        { q: 3, start: new Date(fyYear, 0, 1), end: new Date(fyYear, 2, 31), label: `Q3 Jan-Mar ${fyYear}` },
        { q: 4, start: new Date(fyYear, 3, 1), end: new Date(fyYear, 5, 30), label: `Q4 Apr-Jun ${fyYear}` },
      ];
      for (const { q, start, end, label } of quarters) {
        const key = `${entity.id}-BAS-Q${q}-${fyYear}`;
        const dueDate = calcDueDate('BAS', { fyYear, quarter: q });
        const override = overrideMap.get(key);
        lodgements.push({
          _id: key,
          organisationId: entity.id,
          organisationName: entity.entityName || 'Unknown',
          entityType: entity.entityType,
          isChild: false,
          type: 'BAS',
          frequency: 'Quarterly',
          financialYear: fyLabel,
          periodLabel: label,
          periodStart: start.toISOString(),
          periodEnd: end.toISOString(),
          dueDate: dueDate.toISOString(),
          hasExtension: false,
          status: deriveStatus(dueDate, override?.status),
          lrn: override?.lrn,
          paymentAmount: override?.paymentAmount,
          paymentDate: override?.paymentDate,
          paymentMethod: override?.paymentMethod,
          notes: override?.notes,
          taskId: null,
          quarter: q,
        });
      }
      continue;
    }

    if (type === 'IAS' || type === 'STP_REPORTING') {
      const monthNames = ['January','February','March','April','May','June','July','August','September','October','November','December'];
      // Months of the FY: Jul(6)..Jun(5) in 0-indexed
      const fyMonths = [6,7,8,9,10,11,0,1,2,3,4,5];
      for (const m0 of fyMonths) {
        const calYear = m0 >= 6 ? fyYear - 1 : fyYear;
        const monthNum = m0 + 1; // 1-12
        const key = `${entity.id}-${type}-M${monthNum}-${calYear}`;
        const dueDate = calcDueDate(type, { fyYear, month: monthNum });
        const override = overrideMap.get(key);
        lodgements.push({
          _id: key,
          organisationId: entity.id,
          organisationName: entity.entityName || 'Unknown',
          entityType: entity.entityType,
          isChild: false,
          type: meta.label,
          frequency: meta.frequency,
          financialYear: fyLabel,
          periodLabel: `${monthNames[m0]} ${calYear}`,
          periodStart: new Date(calYear, m0, 1).toISOString(),
          periodEnd: new Date(calYear, m0 + 1, 0).toISOString(),
          dueDate: dueDate.toISOString(),
          hasExtension: false,
          status: deriveStatus(dueDate, override?.status),
          lrn: override?.lrn,
          paymentAmount: override?.paymentAmount,
          paymentDate: override?.paymentDate,
          paymentMethod: override?.paymentMethod,
          notes: override?.notes,
          taskId: null,
          month: monthNum,
        });
      }
      continue;
    }

    // Annual obligations
    const key = `${entity.id}-${type}-${fyYear}`;
    const dueDate = calcDueDate(type, { fyYear });
    const override = overrideMap.get(key);

    lodgements.push({
      _id: key,
      organisationId: entity.id,
      organisationName: entity.entityName || 'Unknown',
      entityType: entity.entityType,
      isChild: false,
      type: meta.label,
      frequency: meta.frequency,
      financialYear: fyLabel,
      periodLabel: fyLabel,
      periodStart: new Date(fyYear - 1, 6, 1).toISOString(),
      periodEnd: new Date(fyYear, 5, 30).toISOString(),
      dueDate: dueDate.toISOString(),
      hasExtension: false,
      status: deriveStatus(dueDate, override?.status),
      lrn: override?.lrn,
      paymentAmount: override?.paymentAmount,
      paymentDate: override?.paymentDate,
      paymentMethod: override?.paymentMethod,
      notes: override?.notes,
      taskId: null,
    });
  }

  return lodgements;
}

// ─── Service ─────────────────────────────────────────────────────────────────

@Injectable()
export class LodgementsService {
  constructor(private readonly prisma: PrismaService) {}

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new Error('Client ID is required');
    return actor.clientId;
  }

  // Build a map of override records from DB
  private async buildOverrideMap(clientId: string): Promise<Map<string, any>> {
    const records = await (this.prisma as any).lodgementRecord?.findMany?.({
      where: { clientId },
    }).catch(() => []) ?? [];
    const map = new Map<string, any>();
    for (const r of records) {
      map.set(r.lodgementKey, r);
    }
    return map;
  }

  async getAllLodgements(
    actor: AuthenticatedUser,
    opts: {
      entityId?: string;
      status?: string;
      page?: number;
      pageSize?: number;
    } = {},
  ): Promise<LodgementsListResult> {
    const clientId = this.requireClient(actor);
    const { page = 1, pageSize = 50, entityId, status } = opts;

    const where: Record<string, unknown> = { clientId, status: 'ACTIVE' };
    if (entityId?.trim()) where['id'] = entityId.trim();

    const entities = await this.prisma.crmEntityV2.findMany({
      where,
      select: { id: true, entityName: true, entityType: true },
    });

    const { fyYear } = auFinancialYear(new Date());
    const overrideMap = await this.buildOverrideMap(clientId);

    let lodgements: Lodgement[] = [];
    for (const entity of entities) {
      lodgements.push(...generateForEntity(entity, fyYear, overrideMap));
    }

    // Status filter
    if (status && status !== 'all') {
      lodgements = lodgements.filter((l) => l.status === status);
    }

    // Sort by due date ascending
    lodgements.sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());

    const total = lodgements.length;
    const start = (page - 1) * pageSize;
    const paged = lodgements.slice(start, start + pageSize);

    // KPI (computed over ALL filtered records, not just current page)
    const pending = lodgements.filter((l) => l.status === 'pending').length;
    const overdue = lodgements.filter((l) => l.status === 'overdue').length;
    const lodged = lodgements.filter((l) => l.status === 'lodged').length;
    const compliancePct = total > 0 ? Math.round((lodged / total) * 100) : 0;

    return {
      success: true,
      count: paged.length,
      total,
      page,
      pageSize,
      data: paged,
      kpi: { pending, overdue, lodged, compliancePct },
    };
  }

  async updateStatus(
    actor: AuthenticatedUser,
    lodgementKey: string,
    dto: UpdateLodgementStatusDto,
  ) {
    const clientId = this.requireClient(actor);

    const record = await (this.prisma as any).lodgementRecord?.upsert?.({
      where: { clientId_lodgementKey: { clientId, lodgementKey } },
      create: { lodgementKey, clientId, status: dto.status, notes: dto.notes ?? null, lodgedAt: dto.status === 'lodged' ? new Date() : null },
      update: { status: dto.status, notes: dto.notes ?? undefined, lodgedAt: dto.status === 'lodged' ? new Date() : undefined, updatedAt: new Date() },
    }).catch(() => null);

    return { success: true, lodgementKey, status: dto.status, record };
  }

  async updateMetadata(
    actor: AuthenticatedUser,
    lodgementKey: string,
    dto: UpdateLodgementMetadataDto,
  ) {
    const clientId = this.requireClient(actor);

    const record = await (this.prisma as any).lodgementRecord?.upsert?.({
      where: { clientId_lodgementKey: { clientId, lodgementKey } },
      create: { lodgementKey, clientId, status: 'pending', lrn: dto.lrn ?? null, paymentAmount: dto.paymentAmount ?? null, paymentDate: dto.paymentDate ?? null, paymentMethod: dto.paymentMethod ?? null, notes: dto.notes ?? null },
      update: { lrn: dto.lrn ?? undefined, paymentAmount: dto.paymentAmount ?? undefined, paymentDate: dto.paymentDate ?? undefined, paymentMethod: dto.paymentMethod ?? undefined, notes: dto.notes ?? undefined, updatedAt: new Date() },
    }).catch(() => null);

    return { success: true, lodgementKey, record };
  }
}
