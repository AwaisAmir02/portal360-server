import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

type PlanLimits = Record<string, number | string | boolean | null | undefined>;

type SubscriptionWithPlanAndAddons = {
  plan: { limits: unknown; name: string; code: string };
  status: string;
  addOns: Array<{
    quantity: number;
    addOn: { metadata: unknown };
  }>;
};

/** Bytes from DB row (sizeBytes or estimate from data URL). */
export function resolveBytesFromFileRow(row: {
  sizeBytes: number | null;
  fileUrl: string;
}): number {
  if (row.sizeBytes != null && row.sizeBytes >= 0) return row.sizeBytes;
  if (row.fileUrl.startsWith('data:')) {
    const i = row.fileUrl.indexOf(',');
    const b64 = i >= 0 ? row.fileUrl.slice(i + 1) : '';
    return Math.floor((b64.length * 3) / 4);
  }
  return 0;
}

@Injectable()
export class PlanLimitsService {
  constructor(private readonly prisma: PrismaService) {}

  private normalizeLimit(raw: unknown): number | null {
    if (raw == null) return null;
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
    if (typeof raw === 'string') {
      const lower = raw.trim().toLowerCase();
      if (lower === 'unlimited') return null;
      const parsed = Number(lower);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  }

  /**
   * Parses plan.limits values like 50, "1-5" (→5), "Unlimited", "5 per workspace" (→5).
   */
  parseNumericPlanLimit(raw: unknown): number | null {
    if (raw == null) return null;
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
    if (typeof raw === 'string') {
      const t = raw.trim();
      if (!t || /^unlimited$/i.test(t)) return null;
      const range = t.match(/^(\d+)\s*[-–]\s*(\d+)\s*$/);
      if (range) {
        return Math.max(parseInt(range[1], 10), parseInt(range[2], 10));
      }
      const direct = Number(t);
      if (Number.isFinite(direct) && !Number.isNaN(direct)) return direct;
      const first = t.match(/(\d+)/);
      return first ? parseInt(first[1], 10) : null;
    }
    return null;
  }

  /** CRM client records (household / client groups) — plan `workspaces` / `maxWorkspaces`. */
  private clientRecordCapFromLimits(limits: PlanLimits): number | null {
    const raw = limits['workspaces'] ?? limits['maxWorkspaces'];
    return this.parseNumericPlanLimit(raw);
  }

  /** Productivity Centre worksheets — plan `worksheets` / `maxWorksheets`. */
  private worksheetCapFromLimits(limits: PlanLimits): number | null {
    const raw = limits['worksheets'] ?? limits['maxWorksheets'];
    return this.parseNumericPlanLimit(raw);
  }

  private meterPct(used: number, limit: number | null): number | null {
    if (limit == null || limit <= 0) return null;
    return Math.min(100, Math.round((used / limit) * 100));
  }

  /** Apply purchased add-on increments onto finite plan limits. */
  private mergeAddonBonuses(
    baseLimits: PlanLimits,
    addOns: SubscriptionWithPlanAndAddons['addOns'],
  ): PlanLimits {
    const effective: PlanLimits = { ...baseLimits };
    const bonuses: Record<string, number> = {};

    for (const row of addOns) {
      const meta = row.addOn.metadata as Record<string, unknown> | null;
      const limitKey =
        typeof meta?.limitKey === 'string' ? meta.limitKey.trim() : '';
      if (!limitKey) continue;
      const incrementPerUnit = Number(meta?.incrementPerUnit ?? 1);
      if (!Number.isFinite(incrementPerUnit) || incrementPerUnit <= 0) continue;
      bonuses[limitKey] =
        (bonuses[limitKey] ?? 0) + row.quantity * incrementPerUnit;
    }

    for (const [key, bonus] of Object.entries(bonuses)) {
      const current = this.parseNumericPlanLimit(effective[key]);
      if (current != null) {
        effective[key] = current + bonus;
      }
    }

    return effective;
  }

  private async loadSubscriptionWithAddons(
    clientId: string,
  ): Promise<SubscriptionWithPlanAndAddons | null> {
    return this.prisma.subscription.findUnique({
      where: { clientId },
      include: {
        plan: true,
        addOns: { include: { addOn: true } },
      },
    });
  }

  private async getEffectiveLimits(clientId: string): Promise<PlanLimits> {
    const sub = await this.loadSubscriptionWithAddons(clientId);
    if (!sub) throw new NotFoundException('Subscription not found for client');
    if (sub.status === 'EXPIRED' || sub.status === 'CANCELED') {
      throw new ForbiddenException('Subscription is not active');
    }
    const base = (sub.plan.limits ?? {}) as PlanLimits;
    return this.mergeAddonBonuses(base, sub.addOns);
  }

  /** Parse plan storage: `storageGB`, `storage`, `fileStorage`, or `fileStorageMB`. */
  parseStorageLimitBytes(limits: PlanLimits): number | null {
    const storageGb = this.parseNumericPlanLimit(limits['storageGB']);
    if (storageGb != null) return Math.round(storageGb * 1024 ** 3);

    const mbOnly = this.normalizeLimit(limits['fileStorageMB']);
    if (mbOnly != null) return Math.round(mbOnly * 1024 * 1024);

    const raw = limits['storage'] ?? limits['fileStorage'];
    if (raw == null) return null;
    if (typeof raw === 'number') {
      return Math.round(raw * 1024 * 1024 * 1024);
    }
    const s = String(raw).trim().toLowerCase();
    if (s === '' || s === 'unlimited') return null;
    const m = s.match(/^([\d.]+)\s*(tb|gb|mb)?$/);
    if (!m) return null;
    const n = parseFloat(m[1]);
    if (!Number.isFinite(n)) return null;
    const u = m[2] || 'gb';
    const mult =
      u === 'tb'
        ? 1024 ** 4
        : u === 'gb'
          ? 1024 ** 3
          : u === 'mb'
            ? 1024 ** 2
            : 1024 ** 3;
    return Math.round(n * mult);
  }

  /** Total personal file bytes for all users in tenant (File Center quota). */
  async sumTenantPersonalFileBytes(clientId: string): Promise<number> {
    const rows = await this.prisma.userPersonalFile.findMany({
      where: { user: { clientId } },
      select: { sizeBytes: true, fileUrl: true },
    });
    return rows.reduce((s, r) => s + resolveBytesFromFileRow(r), 0);
  }

  async getStorageUsageForClient(clientId: string): Promise<{
    usedBytes: number;
    limitBytes: number | null;
    planName: string | null;
    planCode: string | null;
    subscriptionStatus: string | null;
    limitLabel: string | null;
  }> {
    const sub = await this.loadSubscriptionWithAddons(clientId);
    const usedBytes = await this.sumTenantPersonalFileBytes(clientId);
    if (!sub) {
      return {
        usedBytes,
        limitBytes: null,
        planName: null,
        planCode: null,
        subscriptionStatus: null,
        limitLabel: null,
      };
    }
    const limits = this.mergeAddonBonuses(
      (sub.plan.limits ?? {}) as PlanLimits,
      sub.addOns,
    );
    const limitBytes = this.parseStorageLimitBytes(limits);
    const rawStorage =
      limits['storageGB'] ?? limits['storage'] ?? limits['fileStorage'];
    const limitLabel =
      typeof rawStorage === 'string'
        ? rawStorage.trim()
        : limitBytes != null
          ? this.formatBytes(limitBytes)
          : null;
    return {
      usedBytes,
      limitBytes,
      planName: sub.plan.name,
      planCode: sub.plan.code,
      subscriptionStatus: sub.status,
      limitLabel,
    };
  }

  /**
   * Aggregated usage for billing UI — each meter maps to catalog plan.limits keys.
   */
  async getTenantUsageSnapshot(clientId: string): Promise<{
    planName: string | null;
    planCode: string | null;
    subscriptionStatus: string | null;
    storage: {
      usedBytes: number;
      limitBytes: number | null;
      percentUsed: number | null;
      limitLabel: string | null;
    };
    users: { used: number; limit: number | null; percentUsed: number | null };
    worksheets: { used: number; limit: number | null; percentUsed: number | null };
    clientRecords: { used: number; limit: number | null; percentUsed: number | null };
    contacts: { used: number; limit: number | null; percentUsed: number | null };
    crmEntities: { used: number; limit: number | null; percentUsed: number | null };
    portalSeats: { used: number; limit: number | null; percentUsed: number | null };
    tasks: { used: number; limit: number | null; percentUsed: number | null };
  }> {
    const [
      usedBytes,
      userUsed,
      worksheetUsed,
      clientRecordUsed,
      contactUsed,
      entityUsed,
      portalSeatUsed,
      taskUsed,
    ] = await Promise.all([
      this.sumTenantPersonalFileBytes(clientId),
      this.prisma.user.count({ where: { clientId, isActive: true } }),
      this.prisma.worksheet.count({ where: { clientId, isDeleted: false } }),
      this.prisma.crmClientRecordV2.count({ where: { clientId } }),
      this.prisma.crmContactV2.count({ where: { clientId } }),
      this.prisma.crmEntityV2.count({ where: { clientId } }),
      this.prisma.crmContactV2.count({
        where: { clientId, hasPortalAccess: true },
      }),
      this.prisma.task.count({ where: { clientId, isDeleted: false } }),
    ]);

    const sub = await this.loadSubscriptionWithAddons(clientId);

    const emptyMeter = (used: number) => ({
      used,
      limit: null as number | null,
      percentUsed: null as number | null,
    });

    if (!sub) {
      return {
        planName: null,
        planCode: null,
        subscriptionStatus: null,
        storage: {
          usedBytes,
          limitBytes: null,
          percentUsed: null,
          limitLabel: null,
        },
        users: emptyMeter(userUsed),
        worksheets: emptyMeter(worksheetUsed),
        clientRecords: emptyMeter(clientRecordUsed),
        contacts: emptyMeter(contactUsed),
        crmEntities: emptyMeter(entityUsed),
        portalSeats: emptyMeter(portalSeatUsed),
        tasks: emptyMeter(taskUsed),
      };
    }

    const limits = this.mergeAddonBonuses(
      (sub.plan.limits ?? {}) as PlanLimits,
      sub.addOns,
    );
    const limitBytes = this.parseStorageLimitBytes(limits);
    const rawStorage =
      limits['storageGB'] ?? limits['storage'] ?? limits['fileStorage'];
    const limitLabel =
      typeof rawStorage === 'string'
        ? rawStorage.trim()
        : limitBytes != null
          ? this.formatBytes(limitBytes)
          : null;
    const storagePct = this.meterPct(usedBytes, limitBytes);

    const userLimit = this.parseNumericPlanLimit(
      limits['users'] ?? limits['maxUsers'],
    );
    const worksheetLimit = this.worksheetCapFromLimits(limits);
    const clientRecordLimit = this.clientRecordCapFromLimits(limits);
    const contactLimit = this.parseNumericPlanLimit(limits['contacts']);
    const entityLimit = this.parseNumericPlanLimit(
      limits['clients'] ?? limits['maxClients'],
    );
    const portalSeatLimit = this.parseNumericPlanLimit(
      limits['clientsWithPortalAccess'] ??
        limits['maxClientsWithPortalAccess'],
    );
    const taskLimit = this.parseNumericPlanLimit(
      limits['tasks'] ?? limits['maxTasks'],
    );

    return {
      planName: sub.plan.name,
      planCode: sub.plan.code,
      subscriptionStatus: sub.status,
      storage: {
        usedBytes,
        limitBytes,
        percentUsed: storagePct,
        limitLabel,
      },
      users: {
        used: userUsed,
        limit: userLimit,
        percentUsed: this.meterPct(userUsed, userLimit),
      },
      worksheets: {
        used: worksheetUsed,
        limit: worksheetLimit,
        percentUsed: this.meterPct(worksheetUsed, worksheetLimit),
      },
      clientRecords: {
        used: clientRecordUsed,
        limit: clientRecordLimit,
        percentUsed: this.meterPct(clientRecordUsed, clientRecordLimit),
      },
      contacts: {
        used: contactUsed,
        limit: contactLimit,
        percentUsed: this.meterPct(contactUsed, contactLimit),
      },
      crmEntities: {
        used: entityUsed,
        limit: entityLimit,
        percentUsed: this.meterPct(entityUsed, entityLimit),
      },
      portalSeats: {
        used: portalSeatUsed,
        limit: portalSeatLimit,
        percentUsed: this.meterPct(portalSeatUsed, portalSeatLimit),
      },
      tasks: {
        used: taskUsed,
        limit: taskLimit,
        percentUsed: this.meterPct(taskUsed, taskLimit),
      },
    };
  }

  private formatBytes(n: number): string {
    if (n < 1024) return `${n} B`;
    if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
    return `${(n / 1024 ** 3).toFixed(2)} GB`;
  }

  /** Block upload when tenant would exceed plan storage (subscription must be active). */
  async assertCanAddPersonalFileStorage(
    clientId: string,
    additionalBytes: number,
  ): Promise<void> {
    const sub = await this.loadSubscriptionWithAddons(clientId);
    if (!sub) {
      throw new ForbiddenException('No subscription for this workspace');
    }
    if (sub.status === 'EXPIRED' || sub.status === 'CANCELED') {
      throw new ForbiddenException(
        'Subscription is not active — renew your plan to add files.',
      );
    }
    const limits = this.mergeAddonBonuses(
      (sub.plan.limits ?? {}) as PlanLimits,
      sub.addOns,
    );
    const limitBytes = this.parseStorageLimitBytes(limits);
    if (limitBytes == null) return;
    const used = await this.sumTenantPersonalFileBytes(clientId);
    if (used + additionalBytes > limitBytes) {
      throw new ForbiddenException(
        `Storage limit reached for plan "${sub.plan.name}" (${this.formatBytes(limitBytes)}). Remove files or upgrade.`,
      );
    }
  }

  private async getPlanLimits(clientId: string): Promise<PlanLimits> {
    return this.getEffectiveLimits(clientId);
  }

  private async assertCapacity(
    clientId: string,
    current: number,
    additional: number,
    max: number | null,
    resourceLabel: string,
  ): Promise<void> {
    if (max == null) return;
    if (current + additional > max) {
      throw new ForbiddenException(
        `Plan limit exceeded: max ${resourceLabel} is ${max}`,
      );
    }
  }

  async assertCanCreateUser(clientId: string, additional = 1): Promise<void> {
    const limits = await this.getPlanLimits(clientId);
    const maxUsers = this.parseNumericPlanLimit(
      limits['users'] ?? limits['maxUsers'],
    );
    const current = await this.prisma.user.count({
      where: { clientId, isActive: true },
    });
    await this.assertCapacity(
      clientId,
      current,
      additional,
      maxUsers,
      'users',
    );
  }

  /** CRM client record (client group / household). */
  async assertCanCreateWorkspace(
    clientId: string,
    additional = 1,
  ): Promise<void> {
    const limits = await this.getPlanLimits(clientId);
    const max = this.clientRecordCapFromLimits(limits);
    const current = await this.prisma.crmClientRecordV2.count({
      where: { clientId },
    });
    await this.assertCapacity(
      clientId,
      current,
      additional,
      max,
      'client workspaces',
    );
  }

  /** Productivity Centre worksheet. */
  async assertCanCreateWorksheet(
    clientId: string,
    additional = 1,
  ): Promise<void> {
    const limits = await this.getPlanLimits(clientId);
    const max = this.worksheetCapFromLimits(limits);
    const current = await this.prisma.worksheet.count({
      where: { clientId, isDeleted: false },
    });
    await this.assertCapacity(
      clientId,
      current,
      additional,
      max,
      'worksheets',
    );
  }

  /** CRM entity (company, trust, individual, etc.). */
  async assertCanCreateEntity(
    clientId: string,
    additional = 1,
  ): Promise<void> {
    const limits = await this.getPlanLimits(clientId);
    const max = this.parseNumericPlanLimit(
      limits['clients'] ?? limits['maxClients'],
    );
    const current = await this.prisma.crmEntityV2.count({ where: { clientId } });
    await this.assertCapacity(
      clientId,
      current,
      additional,
      max,
      'entities',
    );
  }

  /** Contacts with client portal login enabled (`maxClientsWithPortalAccess` on plan). */
  async assertCanEnablePortalAccess(
    clientId: string,
    additional = 1,
  ): Promise<void> {
    const limits = await this.getPlanLimits(clientId);
    const max = this.parseNumericPlanLimit(
      limits['clientsWithPortalAccess'] ??
        limits['maxClientsWithPortalAccess'],
    );
    const current = await this.prisma.crmContactV2.count({
      where: { clientId, hasPortalAccess: true },
    });
    await this.assertCapacity(
      clientId,
      current,
      additional,
      max,
      'clients with portal access',
    );
  }

  async assertCanCreateContact(
    clientId: string,
    additional = 1,
  ): Promise<void> {
    const limits = await this.getPlanLimits(clientId);
    const max = this.parseNumericPlanLimit(limits['contacts']);
    const current = await this.prisma.crmContactV2.count({ where: { clientId } });
    await this.assertCapacity(
      clientId,
      current,
      additional,
      max,
      'contacts',
    );
  }

  async assertCanCreateLead(clientId: string, additional = 1): Promise<void> {
    const limits = await this.getPlanLimits(clientId);
    const max = this.parseNumericPlanLimit(
      limits['leads'] ?? limits['maxLeads'],
    );
    if (max == null) return;
    const current = await this.prisma.crmLead.count({ where: { clientId } });
    await this.assertCapacity(clientId, current, additional, max, 'leads');
  }

  async assertCanCreateTask(clientId: string, additional = 1): Promise<void> {
    const limits = await this.getPlanLimits(clientId);
    const max = this.parseNumericPlanLimit(
      limits['tasks'] ?? limits['maxTasks'],
    );
    const current = await this.prisma.task.count({
      where: { clientId, isDeleted: false },
    });
    await this.assertCapacity(clientId, current, additional, max, 'tasks');
  }
}
