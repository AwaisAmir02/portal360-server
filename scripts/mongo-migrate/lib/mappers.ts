import {
  CrmEntityStatusV2,
  CrmEntityTypeV2,
  CrmLeadStatus,
  IntegrationProvider,
  SubscriptionStatus,
  TaskPriority,
  TaskStatus,
  UserRole,
  TenantMemberKind,
  BillingCycle,
} from '@prisma/client';

export function slugFromDbName(dbName: string): string {
  const base = dbName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `legacy-${base}`;
}

export function mapUserRole(
  roleName: string | undefined,
  isInternal: boolean | undefined,
): { role: UserRole; memberKind: TenantMemberKind | null } {
  const r = (roleName || '').toLowerCase();
  if (r === 'client' || isInternal === false) {
    return { role: UserRole.CLIENT, memberKind: TenantMemberKind.CLIENT_PORTAL };
  }
  // Legacy tenant "superadmin" = org owner (not platform ADMIN).
  if (r === 'superadmin' || r === 'manager') {
    return { role: UserRole.USER, memberKind: TenantMemberKind.STAFF };
  }
  return { role: UserRole.USER, memberKind: TenantMemberKind.STAFF };
}

export function mapSignupProvider(source: string | undefined): string | null {
  const s = (source || '').toLowerCase();
  if (s === 'xero') return 'XERO';
  if (s === 'google') return 'GOOGLE';
  if (s === 'outlook') return 'OUTLOOK';
  if (s === 'local' || !s) return 'EMAIL';
  return null;
}

export function mapTaskStatus(statusName: string | undefined): TaskStatus {
  const n = (statusName || '').toLowerCase();
  if (n.includes('progress') || n.includes('doing') || n.includes('active')) {
    return TaskStatus.IN_PROGRESS;
  }
  if (n.includes('review')) return TaskStatus.REVIEW;
  if (n.includes('complete') || n.includes('done') || n.includes('closed')) {
    return TaskStatus.COMPLETED;
  }
  return TaskStatus.TODO;
}

export function mapTaskPriority(name: string | undefined): TaskPriority {
  const n = (name || '').toLowerCase();
  if (n.includes('urgent')) return TaskPriority.URGENT;
  if (n.includes('high')) return TaskPriority.HIGH;
  if (n.includes('low')) return TaskPriority.LOW;
  return TaskPriority.MEDIUM;
}

export function mapLeadStatus(status: string | undefined): CrmLeadStatus {
  const s = (status || 'NEW').toUpperCase() as CrmLeadStatus;
  const allowed = Object.values(CrmLeadStatus);
  return allowed.includes(s) ? s : CrmLeadStatus.NEW;
}

export function mapEntityType(raw: string | undefined): CrmEntityTypeV2 {
  const t = (raw || 'Company').toLowerCase();
  if (t.includes('sole')) return CrmEntityTypeV2.SOLE_TRADER;
  if (t.includes('partner')) return CrmEntityTypeV2.PARTNERSHIP;
  if (t.includes('trust')) return CrmEntityTypeV2.TRUST;
  if (t.includes('smsf') || t.includes('super')) return CrmEntityTypeV2.SUPERANNUATION_FUND;
  if (t.includes('individual')) return CrmEntityTypeV2.INDIVIDUAL;
  if (t.includes('association')) return CrmEntityTypeV2.ASSOCIATION;
  if (t.includes('government')) return CrmEntityTypeV2.GOVERNMENT_ENTITY;
  if (t.includes('joint')) return CrmEntityTypeV2.JOINT_VENTURE;
  return CrmEntityTypeV2.COMPANY;
}

export function mapEntityStatus(raw: string | undefined): CrmEntityStatusV2 {
  const s = (raw || 'Active').toLowerCase();
  if (s === 'inactive' || s === 'ceased' || s === 'dormant') {
    return CrmEntityStatusV2.INACTIVE;
  }
  return CrmEntityStatusV2.ACTIVE;
}

export function mapSubscriptionStatus(raw: string | undefined): SubscriptionStatus {
  const s = (raw || 'trialing').toLowerCase();
  if (s === 'active') return SubscriptionStatus.ACTIVE;
  if (s === 'canceled' || s === 'cancelled') return SubscriptionStatus.CANCELED;
  if (s === 'past_due') return SubscriptionStatus.PAST_DUE;
  if (s === 'expired') return SubscriptionStatus.EXPIRED;
  return SubscriptionStatus.TRIALING;
}

export function defaultPlanCode(): string {
  return process.env.MONGO_MIGRATE_DEFAULT_PLAN?.trim() || 'professional_monthly';
}

/** Map legacy `planDetails.name` + period to V2 `Plan.code`. */
export function mapPlanCode(
  planName: string | undefined,
  period: string | undefined,
): string {
  const name = (planName || '').toLowerCase();
  const yearly = (period || '').toLowerCase().includes('year');
  if (name.includes('discovery')) return 'discovery';
  if (name.includes('free')) return 'free';
  if (name.includes('starter')) return yearly ? 'starter_yearly' : 'starter_monthly';
  if (name.includes('professional')) {
    return yearly ? 'professional_yearly' : 'professional_monthly';
  }
  if (name.includes('advanced')) return yearly ? 'advanced_yearly' : 'advanced_monthly';
  return defaultPlanCode();
}

export function xeroCollectionToProvider(col: string): IntegrationProvider | null {
  if (col.startsWith('xero_')) return IntegrationProvider.XERO;
  if (col.startsWith('myob_')) return IntegrationProvider.MYOB;
  if (col.startsWith('quickbooks_')) return IntegrationProvider.QUICKBOOKS;
  return null;
}

export function billingCycleFromPeriod(period: string | undefined): BillingCycle {
  return (period || '').toLowerCase().includes('year')
    ? BillingCycle.YEARLY
    : BillingCycle.MONTHLY;
}
