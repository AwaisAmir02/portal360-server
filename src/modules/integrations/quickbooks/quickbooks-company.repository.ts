import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';

@Injectable()
export class QuickbooksCompanyRepository {
  constructor(private readonly prisma: PrismaService) {}

  findAllForClient(clientId: string) {
    return this.prisma.quickbooksCompanyConnection.findMany({
      where: { clientId, isActive: true, isIgnored: false },
      orderBy: [{ isPrimary: 'desc' }, { companyName: 'asc' }],
    });
  }

  findAll(clientId: string) {
    return this.prisma.quickbooksCompanyConnection.findMany({
      where: { clientId },
      orderBy: [{ isPrimary: 'desc' }, { companyName: 'asc' }],
    });
  }

  findByRealmId(clientId: string, realmId: string) {
    return this.prisma.quickbooksCompanyConnection.findUnique({
      where: { clientId_realmId: { clientId, realmId } },
    });
  }

  async upsertCompany(params: {
    clientId: string;
    userId?: string;
    realmId: string;
    companyName?: string | null;
    makePrimary?: boolean;
  }): Promise<string[]> {
    const existing = await this.findAll(params.clientId);
    const existingIds = new Set(existing.map((e) => e.realmId));
    const isNew = !existingIds.has(params.realmId);

    await this.prisma.quickbooksCompanyConnection.upsert({
      where: { clientId_realmId: { clientId: params.clientId, realmId: params.realmId } },
      create: {
        clientId: params.clientId,
        userId: params.userId ?? null,
        realmId: params.realmId,
        companyName: params.companyName ?? null,
        isActive: true,
        isPrimary: existing.length === 0 || params.makePrimary === true,
      },
      update: {
        companyName: params.companyName ?? undefined,
        isActive: true,
      },
    });

    return isNew ? [params.realmId] : [];
  }

  async findActiveNonIgnoredRealmIds(clientId: string): Promise<string[]> {
    const rows = await this.prisma.quickbooksCompanyConnection.findMany({
      where: { clientId, isActive: true, isIgnored: false },
      select: { realmId: true },
    });
    return rows.map((r) => r.realmId);
  }

  setIgnored(clientId: string, realmId: string, ignored: boolean) {
    return this.prisma.quickbooksCompanyConnection.updateMany({
      where: { clientId, realmId },
      data: { isIgnored: ignored },
    });
  }

  async setPrimary(clientId: string, realmId: string) {
    return this.prisma.$transaction(async (tx) => {
      const target = await tx.quickbooksCompanyConnection.findUnique({
        where: { clientId_realmId: { clientId, realmId } },
      });
      if (!target) return null;
      if (target.isPrimary) return target;

      await tx.quickbooksCompanyConnection.updateMany({
        where: { clientId, isPrimary: true },
        data: { isPrimary: false },
      });
      return tx.quickbooksCompanyConnection.update({
        where: { clientId_realmId: { clientId, realmId } },
        data: { isPrimary: true, isIgnored: false, isActive: true },
      });
    });
  }

  async ensureSinglePrimary(clientId: string) {
    const primaries = await this.prisma.quickbooksCompanyConnection.findMany({
      where: { clientId, isPrimary: true, isActive: true, isIgnored: false },
      orderBy: [{ updatedAt: 'desc' }],
      select: { realmId: true },
    });
    if (primaries.length <= 1) return;
    const keep = primaries[0].realmId;
    await this.prisma.quickbooksCompanyConnection.updateMany({
      where: { clientId, isPrimary: true, realmId: { not: keep } },
      data: { isPrimary: false },
    });
  }

  updateLastSync(clientId: string, realmId: string) {
    return this.prisma.quickbooksCompanyConnection.updateMany({
      where: { clientId, realmId },
      data: { lastSyncAt: new Date() },
    });
  }

  deactivateAll(clientId: string) {
    return this.prisma.quickbooksCompanyConnection.updateMany({
      where: { clientId },
      data: { isActive: false },
    });
  }

  async findAllWithStats(clientId: string) {
    const companies = await this.prisma.quickbooksCompanyConnection.findMany({
      where: { clientId },
      orderBy: [{ isPrimary: 'desc' }, { companyName: 'asc' }],
    });
    const counts = await this.prisma.syncedExternalRecord.groupBy({
      by: ['resourceType'],
      where: { clientId, provider: 'QUICKBOOKS' },
      _count: { id: true },
    });
    const countMap: Record<string, number> = {};
    for (const row of counts) {
      countMap[row.resourceType] = row._count.id;
    }
    return companies.map((c) => ({ ...c, recordCounts: countMap }));
  }
}
