import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import {
  CreateServiceCatalogueItemDto,
  CreateServicePackageDto,
  CreateEngagementServiceDto,
} from './dto/service-catalogue.dto';

@Injectable()
export class ServiceCatalogueService {
  constructor(private readonly prisma: PrismaService) {}

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new ForbiddenException('Client tenant required');
    return actor.clientId;
  }

  async listItems(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    return this.prisma.serviceCatalogueItem.findMany({
      where: { clientId, isActive: true },
    });
  }

  async createItem(actor: AuthenticatedUser, dto: CreateServiceCatalogueItemDto) {
    const clientId = this.requireClient(actor);
    return this.prisma.serviceCatalogueItem.create({
      data: {
        clientId,
        ...dto,
      },
    });
  }

  async listPackages(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    return this.prisma.servicePackage.findMany({
      where: { clientId, isActive: true },
      include: { lines: { include: { catalogueItem: true } } },
    });
  }

  async createPackage(actor: AuthenticatedUser, dto: CreateServicePackageDto) {
    const clientId = this.requireClient(actor);
    const lines = Array.isArray((dto as any).lines) ? ((dto as any).lines as any[]) : [];
    return this.prisma.servicePackage.create({
      data: {
        clientId,
        name: dto.name,
        description: dto.description,
        basePrice: dto.basePrice,
        ...(lines.length
          ? {
              lines: {
                create: lines
                  .map((l) => ({
                    catalogueItemId: String(l.catalogueItemId ?? '').trim(),
                    isOptional: Boolean(l.isOptional),
                    quantity: Number.isFinite(Number(l.quantity)) ? Number(l.quantity) : 1,
                  }))
                  .filter((l) => Boolean(l.catalogueItemId)),
              },
            }
          : {}),
      },
      include: { lines: { include: { catalogueItem: true } } },
    });
  }

  async listEngagements(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    return this.prisma.engagementService.findMany({
      where: { clientId },
      include: {
        entity: { select: { id: true, entityName: true, entityType: true } },
        crmLead: { select: { id: true, title: true } },
        package: { select: { id: true, name: true } },
        lines: { include: { catalogueItem: true } },
      },
    });
  }

  async createEngagement(actor: AuthenticatedUser, dto: CreateEngagementServiceDto) {
    const clientId = this.requireClient(actor);
    if (!dto.entityId && !dto.crmLeadId) {
      throw new NotFoundException('Provide entityId or crmLeadId');
    }

    const pkgId = dto.packageId?.trim() || null;
    const itemIds = (dto.itemIds ?? []).map((x) => x.trim()).filter(Boolean);
    if (pkgId && itemIds.length) {
      throw new NotFoundException('Use either packageId or itemIds, not both');
    }

    return this.prisma.$transaction(async (tx) => {
      let resolvedLines: Array<{ catalogueItemId: string; agreedFee?: number | null }> = [];

      if (pkgId) {
        const pkg = await tx.servicePackage.findFirst({
          where: { id: pkgId, clientId, isActive: true },
          include: { lines: true },
        });
        if (!pkg) throw new NotFoundException('Package not found');
        const items = await tx.serviceCatalogueItem.findMany({
          where: { clientId, id: { in: pkg.lines.map((l) => l.catalogueItemId) } },
          select: { id: true, defaultFee: true },
        });
        const feeById = new Map(items.map((i) => [i.id, i.defaultFee ?? null]));
        resolvedLines = pkg.lines.map((l) => ({
          catalogueItemId: l.catalogueItemId,
          agreedFee: (feeById.get(l.catalogueItemId) ?? null) as number | null,
        }));
      } else if (itemIds.length) {
        const items = await tx.serviceCatalogueItem.findMany({
          where: { clientId, id: { in: itemIds }, isActive: true },
          select: { id: true, defaultFee: true },
        });
        const okIds = new Set(items.map((i) => i.id));
        const missing = itemIds.filter((id) => !okIds.has(id));
        if (missing.length) throw new NotFoundException('One or more items not found');
        resolvedLines = items.map((i) => ({
          catalogueItemId: i.id,
          agreedFee: i.defaultFee ?? null,
        }));
      }

      const engagement = await tx.engagementService.create({
        data: {
          clientId,
          crmLeadId: dto.crmLeadId?.trim() || null,
          entityId: dto.entityId?.trim() || null,
          packageId: pkgId,
          status: dto.status?.trim() || 'ACTIVE',
          totalAgreedFee: dto.totalAgreedFee,
          engagementDate: dto.engagementDate ? new Date(dto.engagementDate) : undefined,
          notes: dto.notes?.trim() || null,
          ...(resolvedLines.length
            ? {
                lines: {
                  create: resolvedLines.map((l) => ({
                    catalogueItemId: l.catalogueItemId,
                    agreedFee: l.agreedFee ?? undefined,
                  })),
                },
              }
            : {}),
        },
        include: {
          package: { select: { id: true, name: true } },
          entity: { select: { id: true, entityName: true, entityType: true } },
          lines: { include: { catalogueItem: true } },
        },
      });

      return engagement;
    });
  }
}
