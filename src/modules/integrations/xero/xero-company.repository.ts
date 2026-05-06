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

  async upsertTenants(
    clientId: string,
    userId: string | undefined,
    tenants: Array<{ tenantId: string; tenantName: string; tenantType: string }>,
  ) {
    const existing = await this.findAll(clientId);
    const existingIds = new Set(existing.map((e) => e.tenantId));

    for (let i = 0; i < tenants.length; i++) {
      const t = tenants[i];
      await this.prisma.xeroCompanyConnection.upsert({
        where: { clientId_tenantId: { clientId, tenantId: t.tenantId } },
        create: {
          clientId,
          userId: userId ?? null,
          tenantId: t.tenantId,
          tenantName: t.tenantName,
          tenantType: t.tenantType,
          isActive: true,
          isPrimary: i === 0 && !existingIds.has(t.tenantId),
        },
        update: {
          tenantName: t.tenantName,
          tenantType: t.tenantType,
          isActive: true,
        },
      });
    }
  }

  setIgnored(clientId: string, tenantId: string, ignored: boolean) {
    return this.prisma.xeroCompanyConnection.updateMany({
      where: { clientId, tenantId },
      data: { isIgnored: ignored },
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
