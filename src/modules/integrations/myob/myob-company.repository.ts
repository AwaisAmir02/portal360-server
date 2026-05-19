import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';

@Injectable()
export class MyobCompanyRepository {
  constructor(private readonly prisma: PrismaService) {}

  findAllForClient(clientId: string) {
    return this.prisma.myobCompanyConnection.findMany({
      where: { clientId, isActive: true, isIgnored: false },
      orderBy: [{ isPrimary: 'desc' }, { companyFileName: 'asc' }],
    });
  }

  findAll(clientId: string) {
    return this.prisma.myobCompanyConnection.findMany({
      where: { clientId },
      orderBy: [{ isPrimary: 'desc' }, { companyFileName: 'asc' }],
    });
  }

  findByCompanyFileId(clientId: string, companyFileId: string) {
    return this.prisma.myobCompanyConnection.findUnique({
      where: { clientId_companyFileId: { clientId, companyFileId } },
    });
  }

  async upsertCompany(params: {
    clientId: string;
    userId?: string;
    companyFileId: string;
    companyFileName?: string | null;
    companyFileUri?: string | null;
    makePrimary?: boolean;
  }): Promise<string[]> {
    const existing = await this.findAll(params.clientId);
    const existingIds = new Set(existing.map((e) => e.companyFileId));
    const isNew = !existingIds.has(params.companyFileId);

    await this.prisma.myobCompanyConnection.upsert({
      where: { clientId_companyFileId: { clientId: params.clientId, companyFileId: params.companyFileId } },
      create: {
        clientId: params.clientId,
        userId: params.userId ?? null,
        companyFileId: params.companyFileId,
        companyFileName: params.companyFileName ?? null,
        companyFileUri: params.companyFileUri ?? null,
        isActive: true,
        isPrimary: existing.length === 0 || params.makePrimary === true,
      },
      update: {
        companyFileName: params.companyFileName ?? undefined,
        companyFileUri: params.companyFileUri ?? undefined,
        isActive: true,
      },
    });

    return isNew ? [params.companyFileId] : [];
  }

  async findActiveNonIgnoredFileIds(clientId: string): Promise<string[]> {
    const rows = await this.prisma.myobCompanyConnection.findMany({
      where: { clientId, isActive: true, isIgnored: false },
      select: { companyFileId: true },
    });
    return rows.map((r) => r.companyFileId);
  }

  setIgnored(clientId: string, companyFileId: string, ignored: boolean) {
    return this.prisma.myobCompanyConnection.updateMany({
      where: { clientId, companyFileId },
      data: { isIgnored: ignored },
    });
  }

  async setPrimary(clientId: string, companyFileId: string) {
    return this.prisma.$transaction(async (tx) => {
      const target = await tx.myobCompanyConnection.findUnique({
        where: { clientId_companyFileId: { clientId, companyFileId } },
      });
      if (!target) return null;
      if (target.isPrimary) return target;

      await tx.myobCompanyConnection.updateMany({
        where: { clientId, isPrimary: true },
        data: { isPrimary: false },
      });
      return tx.myobCompanyConnection.update({
        where: { clientId_companyFileId: { clientId, companyFileId } },
        data: { isPrimary: true, isIgnored: false, isActive: true },
      });
    });
  }

  async ensureSinglePrimary(clientId: string) {
    const primaries = await this.prisma.myobCompanyConnection.findMany({
      where: { clientId, isPrimary: true, isActive: true, isIgnored: false },
      orderBy: [{ updatedAt: 'desc' }],
      select: { companyFileId: true },
    });
    if (primaries.length <= 1) return;
    const keep = primaries[0].companyFileId;
    await this.prisma.myobCompanyConnection.updateMany({
      where: { clientId, isPrimary: true, companyFileId: { not: keep } },
      data: { isPrimary: false },
    });
  }

  updateLastSync(clientId: string, companyFileId: string) {
    return this.prisma.myobCompanyConnection.updateMany({
      where: { clientId, companyFileId },
      data: { lastSyncAt: new Date() },
    });
  }

  deactivateAll(clientId: string) {
    return this.prisma.myobCompanyConnection.updateMany({
      where: { clientId },
      data: { isActive: false },
    });
  }

  async findAllWithStats(clientId: string) {
    const companies = await this.prisma.myobCompanyConnection.findMany({
      where: { clientId },
      orderBy: [{ isPrimary: 'desc' }, { companyFileName: 'asc' }],
    });
    const counts = await this.prisma.syncedExternalRecord.groupBy({
      by: ['resourceType'],
      where: { clientId, provider: 'MYOB' },
      _count: { id: true },
    });
    const countMap: Record<string, number> = {};
    for (const row of counts) {
      countMap[row.resourceType] = row._count.id;
    }
    return companies.map((c) => ({ ...c, recordCounts: countMap }));
  }
}
