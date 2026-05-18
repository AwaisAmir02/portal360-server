import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';

@Injectable()
export class XeroCompanyRepository {
  constructor(private readonly prisma: PrismaService) {}

  findAllForClient(clientId: string) {
    return this.prisma.xeroCompanyConnection.findMany({
      where: { clientId, isActive: true, isIgnored: false },
      orderBy: [{ isPrimary: 'desc' }, { tenantName: 'asc' }],
    });
  }

  findAll(clientId: string) {
    return this.prisma.xeroCompanyConnection.findMany({
      where: { clientId },
      orderBy: [{ isPrimary: 'desc' }, { tenantName: 'asc' }],
    });
  }

  findByTenantId(clientId: string, tenantId: string) {
    return this.prisma.xeroCompanyConnection.findUnique({
      where: { clientId_tenantId: { clientId, tenantId } },
    });
  }

  async findCachedTenants(clientId: string) {
    const [items, companies] = await Promise.all([
      (this.prisma as any).xeroResourceItem.findMany({
        where: { clientId },
        distinct: ['tenantId'],
        select: { tenantId: true },
      }),
      this.prisma.xeroCompanyConnection.findMany({
        where: { clientId },
        select: {
          tenantId: true,
          tenantName: true,
          tenantType: true,
          isPrimary: true,
          isIgnored: true,
          isActive: true,
          lastSyncAt: true,
        },
      }),
    ]);

    const companyByTenantId = new Map<string, any>(companies.map((c: any) => [c.tenantId, c]));
    const tenantIds = new Set<string>([
      ...items.map((i: any) => i.tenantId),
      ...companies.filter((c: any) => !c.isIgnored).map((c: any) => c.tenantId),
    ]);

    return Array.from(tenantIds).map((tenantId) => {
      const c = companyByTenantId.get(tenantId) as any | undefined;
      return {
        tenantId,
        tenantName: c?.tenantName ?? tenantId,
        tenantType: c?.tenantType ?? 'ORGANISATION',
        isPrimary: c?.isPrimary ?? false,
        isIgnored: c?.isIgnored ?? false,
        isActive: c?.isActive ?? false,
        lastSyncAt: c?.lastSyncAt ?? null,
      };
    });
  }

  async upsertTenants(
    clientId: string,
    userId: string | undefined,
    tenants: Array<{ tenantId: string; tenantName: string; tenantType: string }>,
  ): Promise<string[]> {
    const existing = await this.findAll(clientId);
    const existingIds = new Set(existing.map((e) => e.tenantId));
    const newTenantIds: string[] = [];

    for (let i = 0; i < tenants.length; i++) {
      const t = tenants[i];
      const isNew = !existingIds.has(t.tenantId);
      if (isNew) newTenantIds.push(t.tenantId);
      await this.prisma.xeroCompanyConnection.upsert({
        where: { clientId_tenantId: { clientId, tenantId: t.tenantId } },
        create: {
          clientId,
          userId: userId ?? null,
          tenantId: t.tenantId,
          tenantName: t.tenantName,
          tenantType: t.tenantType,
          isActive: true,
          isPrimary: i === 0 && isNew,
        },
        update: {
          tenantName: t.tenantName,
          tenantType: t.tenantType,
          isActive: true,
        },
      });
    }

    return newTenantIds;
  }

  async findActiveNonIgnoredTenantIds(clientId: string): Promise<string[]> {
    const rows = await this.prisma.xeroCompanyConnection.findMany({
      where: { clientId, isActive: true, isIgnored: false },
      select: { tenantId: true },
    });
    return rows.map((r) => r.tenantId);
  }

  async findAllWithStats(clientId: string) {
    const companies = await this.prisma.xeroCompanyConnection.findMany({
      where: { clientId },
      orderBy: [{ isPrimary: 'desc' }, { tenantName: 'asc' }],
    });

    const counts = await (this.prisma as any).xeroResourceItem.groupBy({
      by: ['tenantId', 'resource'],
      where: { clientId },
      _count: { id: true },
    });

    const countMap = new Map<string, Record<string, number>>();
    for (const row of counts) {
      if (!countMap.has(row.tenantId)) countMap.set(row.tenantId, {});
      countMap.get(row.tenantId)![row.resource] = row._count.id;
    }

    return companies.map((c) => ({
      ...c,
      recordCounts: countMap.get(c.tenantId) ?? {},
    }));
  }

  setIgnored(clientId: string, tenantId: string, ignored: boolean) {
    return this.prisma.xeroCompanyConnection.updateMany({
      where: { clientId, tenantId },
      data: { isIgnored: ignored },
    });
  }

  async setPrimary(clientId: string, tenantId: string) {
    return this.prisma.$transaction(async (tx) => {
      const target = await tx.xeroCompanyConnection.findUnique({
        where: { clientId_tenantId: { clientId, tenantId } },
      });
      if (!target) return null;
      if (target.isPrimary) return target;

      await tx.xeroCompanyConnection.updateMany({
        where: { clientId, isPrimary: true },
        data: { isPrimary: false },
      });
      return tx.xeroCompanyConnection.update({
        where: { clientId_tenantId: { clientId, tenantId } },
        data: { isPrimary: true, isIgnored: false, isActive: true },
      });
    });
  }

  async ensureSinglePrimary(clientId: string) {
    const primaries = await this.prisma.xeroCompanyConnection.findMany({
      where: { clientId, isPrimary: true, isActive: true, isIgnored: false },
      orderBy: [{ updatedAt: 'desc' }],
      select: { tenantId: true },
    });
    if (primaries.length <= 1) return;
    const keep = primaries[0].tenantId;
    await this.prisma.xeroCompanyConnection.updateMany({
      where: { clientId, isPrimary: true, tenantId: { not: keep } },
      data: { isPrimary: false },
    });
  }

  updateLastSync(clientId: string, tenantId: string) {
    return this.prisma.xeroCompanyConnection.updateMany({
      where: { clientId, tenantId },
      data: { lastSyncAt: new Date() },
    });
  }

  deactivateAll(clientId: string) {
    return this.prisma.xeroCompanyConnection.updateMany({
      where: { clientId },
      data: { isActive: false },
    });
  }

  deleteAll(clientId: string) {
    return this.prisma.xeroCompanyConnection.deleteMany({ where: { clientId } });
  }
}
