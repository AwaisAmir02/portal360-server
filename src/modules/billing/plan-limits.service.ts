import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

type PlanLimits = Record<string, number | string | boolean | null | undefined>;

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
  private parseNumericPlanLimit(raw: unknown): number | null {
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

  /** Max worksheets: numeric cap, or (N per workspace) × workspace slots from plan. */
  private worksheetCapFromLimits(limits: PlanLimits): number | null {
    const raw = limits['worksheets'] ?? limits['maxWorksheets'];
    if (raw == null) return null;
    const slots = this.parseNumericPlanLimit(limits['workspaces']) ?? 1;
    const safeSlots = Math.max(1, slots);
    if (typeof raw === 'string' && /per/i.test(raw)) {
      const per = this.parseNumericPlanLimit(raw);
      if (per == null) return null;
      return per * safeSlots;
    }
    return this.parseNumericPlanLimit(raw);
  }

  private meterPct(used: number, limit: number | null): number | null {
    if (limit == null || limit <= 0) return null;
    return Math.min(100, Math.round((used / limit) * 100));
  }

  /** Parse plan.limits.storage like "1GB", "500MB", or numeric fileStorageMB. */
  parseStorageLimitBytes(limits: PlanLimits): number | null {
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
    const sub = await this.prisma.subscription.findUnique({
      where: { clientId },
      include: { plan: true },
    });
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
    const limits = (sub.plan.limits ?? {}) as PlanLimits;
    const limitBytes = this.parseStorageLimitBytes(limits);
    const rawStorage = limits['storage'];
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
   * One payload for shell / billing UI: storage, seats, worksheets, CRM contacts/entities, tasks.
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
    contacts: { used: number; limit: number | null; percentUsed: number | null };
    crmEntities: { used: number; limit: number | null; percentUsed: number | null };
    tasks: { used: number; limit: number | null; percentUsed: number | null };
  }> {
    const [
      usedBytes,
      userUsed,
      wsUsed,
      contactUsed,
      leadUsed,
      taskUsed,
    ] = await Promise.all([
      this.sumTenantPersonalFileBytes(clientId),
      this.prisma.user.count({ where: { clientId, isActive: true } }),
      this.prisma.worksheet.count({ where: { clientId, isDeleted: false } }),
      this.prisma.crmContact.count({ where: { clientId } }),
      this.prisma.crmLead.count({ where: { clientId } }),
      this.prisma.task.count({ where: { clientId, isDeleted: false } }),
    ]);

    const sub = await this.prisma.subscription.findUnique({
      where: { clientId },
      include: { plan: true },
    });

    const emptyMeters = {
      users: { used: userUsed, limit: null, percentUsed: null },
      worksheets: { used: wsUsed, limit: null, percentUsed: null },
      contacts: { used: contactUsed, limit: null, percentUsed: null },
      crmEntities: { used: leadUsed, limit: null, percentUsed: null },
      tasks: { used: taskUsed, limit: null, percentUsed: null },
    };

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
        ...emptyMeters,
      };
    }

    const limits = (sub.plan.limits ?? {}) as PlanLimits;
    const limitBytes = this.parseStorageLimitBytes(limits);
    const rawStorage = limits['storage'];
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
    const wsLimit = this.worksheetCapFromLimits(limits);
    const contactLimit = this.parseNumericPlanLimit(limits['contacts']);
    const clientsLimit = this.parseNumericPlanLimit(
      limits['clients'] ?? limits['maxClients'],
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
        used: wsUsed,
        limit: wsLimit,
        percentUsed: this.meterPct(wsUsed, wsLimit),
      },
      contacts: {
        used: contactUsed,
        limit: contactLimit,
        percentUsed: this.meterPct(contactUsed, contactLimit),
      },
      crmEntities: {
        used: leadUsed,
        limit: clientsLimit,
        percentUsed: this.meterPct(leadUsed, clientsLimit),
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
    const sub = await this.prisma.subscription.findUnique({
      where: { clientId },
      include: { plan: true },
    });
    if (!sub) {
      throw new ForbiddenException('No subscription for this workspace');
    }
    if (sub.status === 'EXPIRED' || sub.status === 'CANCELED') {
      throw new ForbiddenException(
        'Subscription is not active — renew your plan to add files.',
      );
    }
    const limits = (sub.plan.limits ?? {}) as PlanLimits;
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
    const sub = await this.prisma.subscription.findUnique({
      where: { clientId },
      include: { plan: true },
    });
    if (!sub) throw new NotFoundException('Subscription not found for client');
    if (sub.status === 'EXPIRED' || sub.status === 'CANCELED') {
      throw new ForbiddenException('Subscription is not active');
    }
    const limits = (sub.plan.limits ?? {}) as PlanLimits;
    return limits;
  }

  async assertCanCreateUser(clientId: string): Promise<void> {
    const limits = await this.getPlanLimits(clientId);
    const maxUsers = this.parseNumericPlanLimit(
      limits['users'] ?? limits['maxUsers'],
    );
    if (maxUsers == null) return;
    const current = await this.prisma.user.count({
      where: { clientId, isActive: true },
    });
    if (current >= maxUsers) {
      throw new ForbiddenException(
        `Plan limit exceeded: max users is ${maxUsers}`,
      );
    }
  }

  async assertCanCreateWorksheet(clientId: string): Promise<void> {
    const limits = await this.getPlanLimits(clientId);
    const max = this.worksheetCapFromLimits(limits);
    if (max == null) return;
    const current = await this.prisma.worksheet.count({
      where: { clientId, isDeleted: false },
    });
    if (current >= max) {
      throw new ForbiddenException(
        `Plan limit exceeded: max worksheets is ${max}`,
      );
    }
  }

  async assertCanCreateTask(clientId: string): Promise<void> {
    const limits = await this.getPlanLimits(clientId);
    const max = this.parseNumericPlanLimit(
      limits['tasks'] ?? limits['maxTasks'],
    );
    if (max == null) return;
    const current = await this.prisma.task.count({
      where: { clientId, isDeleted: false },
    });
    if (current >= max) {
      throw new ForbiddenException(
        `Plan limit exceeded: max tasks is ${max}`,
      );
    }
  }
}
