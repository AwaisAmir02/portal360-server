import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import {
  CreateServiceCatalogueItemDto,
  CreateServicePackageDto,
  CreateEngagementServiceDto,
  UpdateEngagementServiceDto,
  UpdateServiceCatalogueItemDto,
  UpdateServicePackageDto,
} from './dto/service-catalogue.dto';

@Injectable()
export class ServiceCatalogueService {
  constructor(private readonly prisma: PrismaService) {}

  private async resolveLinesForEngagement(
    tx: Prisma.TransactionClient,
    clientId: string,
    pkgId: string | null,
    itemIds: string[],
  ): Promise<Array<{ catalogueItemId: string; agreedFee: number | null }>> {
    if (pkgId && itemIds.length) {
      throw new NotFoundException('Use either packageId or itemIds, not both');
    }

    let resolvedLines: Array<{ catalogueItemId: string; agreedFee: number | null }> = [];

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

    return resolvedLines;
  }

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new ForbiddenException('Client tenant required');
    return actor.clientId;
  }

  async listItems(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    return this.prisma.serviceCatalogueItem.findMany({
      where: { clientId },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async createItem(actor: AuthenticatedUser, dto: CreateServiceCatalogueItemDto) {
    const clientId = this.requireClient(actor);
    let defaultFee: number | null = null;
    if (dto.defaultFee !== undefined && dto.defaultFee !== null) {
      const n = Number(dto.defaultFee);
      if (Number.isFinite(n)) defaultFee = n;
    }
    return this.prisma.serviceCatalogueItem.create({
      data: {
        clientId,
        name: dto.name.trim(),
        category: dto.category?.trim() || null,
        description: dto.description?.trim() || null,
        amlDesignatedService: dto.amlDesignatedService ?? false,
        defaultFee,
        xeroMappingCode: dto.xeroMappingCode?.trim() || null,
        myobMappingCode: dto.myobMappingCode?.trim() || null,
        isActive: dto.isActive ?? true,
      },
    });
  }

  async updateItem(actor: AuthenticatedUser, id: string, dto: UpdateServiceCatalogueItemDto) {
    const clientId = this.requireClient(actor);
    const existing = await this.prisma.serviceCatalogueItem.findFirst({
      where: { id, clientId },
    });
    if (!existing) throw new NotFoundException('Catalogue item not found');

    let defaultFee: number | null | undefined = undefined;
    if (dto.defaultFee !== undefined) {
      if (dto.defaultFee === null) {
        defaultFee = null;
      } else {
        const n = Number(dto.defaultFee);
        defaultFee = Number.isFinite(n) ? n : null;
      }
    }

    return this.prisma.serviceCatalogueItem.update({
      where: { id },
      data: {
        ...(dto.name !== undefined && { name: dto.name.trim() }),
        ...(dto.category !== undefined && { category: dto.category?.trim() || null }),
        ...(dto.description !== undefined && {
          description: dto.description?.trim() || null,
        }),
        ...(dto.amlDesignatedService !== undefined && {
          amlDesignatedService: dto.amlDesignatedService,
        }),
        ...(defaultFee !== undefined && { defaultFee }),
        ...(dto.xeroMappingCode !== undefined && {
          xeroMappingCode: dto.xeroMappingCode?.trim() || null,
        }),
        ...(dto.myobMappingCode !== undefined && {
          myobMappingCode: dto.myobMappingCode?.trim() || null,
        }),
        ...(dto.isActive !== undefined && { isActive: dto.isActive }),
      },
    });
  }

  async deleteItem(actor: AuthenticatedUser, id: string) {
    const clientId = this.requireClient(actor);
    const existing = await this.prisma.serviceCatalogueItem.findFirst({
      where: { id, clientId },
      include: {
        _count: { select: { packageLines: true, engagementLines: true } },
      },
    });
    if (!existing) throw new NotFoundException('Catalogue item not found');
    const blocked =
      existing._count.packageLines > 0 || existing._count.engagementLines > 0;
    if (blocked) {
      throw new BadRequestException(
        'This service is linked to packages or engagements. Remove those links first, or deactivate the service instead.',
      );
    }
    await this.prisma.serviceCatalogueItem.delete({ where: { id } });
  }

  async listPackages(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    return this.prisma.servicePackage.findMany({
      where: { clientId },
      include: { lines: { include: { catalogueItem: true } } },
      orderBy: { updatedAt: 'desc' },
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

  async updatePackage(actor: AuthenticatedUser, id: string, dto: UpdateServicePackageDto) {
    const clientId = this.requireClient(actor);
    const existing = await this.prisma.servicePackage.findFirst({
      where: { id, clientId },
    });
    if (!existing) throw new NotFoundException('Package not found');

    if (
      !dto.replaceLines &&
      dto.lines !== undefined
    ) {
      throw new BadRequestException(
        'Set replaceLines to true when updating package lines.',
      );
    }

    const packInclude = {
      lines: { include: { catalogueItem: true } },
    } as const;

    return this.prisma.$transaction(async (tx) => {
      if (dto.replaceLines) {
        const rawLines = Array.isArray(dto.lines) ? dto.lines : [];
        const creates = rawLines
          .map((l) => ({
            catalogueItemId: String(l.catalogueItemId ?? '').trim(),
            isOptional: Boolean(l.isOptional),
            quantity: Number.isFinite(Number(l.quantity)) ? Number(l.quantity) : 1,
          }))
          .filter((l) => Boolean(l.catalogueItemId));

        await tx.servicePackageLine.deleteMany({ where: { packageId: id } });

        return tx.servicePackage.update({
          where: { id },
          data: {
            ...(dto.name !== undefined && { name: dto.name.trim() }),
            ...(dto.description !== undefined && {
              description: dto.description?.trim() || null,
            }),
            ...(dto.basePrice !== undefined && { basePrice: dto.basePrice }),
            ...(dto.isActive !== undefined && { isActive: dto.isActive }),
            ...(creates.length
              ? {
                  lines: {
                    create: creates.map((l) => ({
                      catalogueItemId: l.catalogueItemId,
                      isOptional: l.isOptional,
                      quantity: l.quantity,
                    })),
                  },
                }
              : {}),
          },
          include: packInclude,
        });
      }

      return tx.servicePackage.update({
        where: { id },
        data: {
          ...(dto.name !== undefined && { name: dto.name.trim() }),
          ...(dto.description !== undefined && {
            description: dto.description?.trim() || null,
          }),
          ...(dto.basePrice !== undefined && { basePrice: dto.basePrice }),
          ...(dto.isActive !== undefined && { isActive: dto.isActive }),
        },
        include: packInclude,
      });
    });
  }

  async deletePackage(actor: AuthenticatedUser, id: string) {
    const clientId = this.requireClient(actor);
    const existing = await this.prisma.servicePackage.findFirst({
      where: { id, clientId },
      include: {
        _count: { select: { engagements: true } },
      },
    });
    if (!existing) throw new NotFoundException('Package not found');
    if (existing._count.engagements > 0) {
      throw new BadRequestException(
        'This package is linked to client engagements. Remove or change those engagements first, or deactivate the package.',
      );
    }
    await this.prisma.servicePackage.delete({ where: { id } });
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

    return this.prisma.$transaction(async (tx) => {
      const resolvedLines = await this.resolveLinesForEngagement(tx, clientId, pkgId, itemIds);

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

  async updateEngagement(actor: AuthenticatedUser, id: string, dto: UpdateEngagementServiceDto) {
    const clientId = this.requireClient(actor);
    const existing = await this.prisma.engagementService.findFirst({
      where: { id, clientId },
    });
    if (!existing) throw new NotFoundException('Engagement not found');

    if (
      !dto.replaceLines &&
      (dto.packageId !== undefined || dto.itemIds !== undefined)
    ) {
      throw new BadRequestException(
        'Set replaceLines to true when changing the package or catalogue items.',
      );
    }

    const engagementInclude = {
      package: { select: { id: true, name: true } },
      entity: { select: { id: true, entityName: true, entityType: true } },
      crmLead: { select: { id: true, title: true } },
      lines: { include: { catalogueItem: true } },
    } as const;

    return this.prisma.$transaction(async (tx) => {
      if (dto.replaceLines) {
        const pkgId = dto.packageId?.trim() || null;
        const itemIds = (dto.itemIds ?? []).map((x) => String(x ?? '').trim()).filter(Boolean);
        const resolvedLines = await this.resolveLinesForEngagement(tx, clientId, pkgId, itemIds);

        await tx.engagementServiceLine.deleteMany({ where: { engagementId: id } });

        return tx.engagementService.update({
          where: { id },
          data: {
            ...(dto.crmLeadId !== undefined && {
              crmLeadId: dto.crmLeadId?.trim() || null,
            }),
            ...(dto.entityId !== undefined && {
              entityId: dto.entityId?.trim() || null,
            }),
            packageId: pkgId,
            ...(dto.status !== undefined && { status: dto.status.trim() }),
            ...(dto.totalAgreedFee !== undefined && { totalAgreedFee: dto.totalAgreedFee }),
            ...(dto.engagementDate !== undefined && {
              engagementDate: dto.engagementDate ? new Date(dto.engagementDate) : null,
            }),
            ...(dto.notes !== undefined && { notes: dto.notes?.trim() || null }),
            lines: {
              create: resolvedLines.map((l) => ({
                catalogueItemId: l.catalogueItemId,
                agreedFee: l.agreedFee ?? undefined,
              })),
            },
          },
          include: engagementInclude,
        });
      }

      return tx.engagementService.update({
        where: { id },
        data: {
          ...(dto.crmLeadId !== undefined && {
            crmLeadId: dto.crmLeadId?.trim() || null,
          }),
          ...(dto.entityId !== undefined && { entityId: dto.entityId?.trim() || null }),
          ...(dto.packageId !== undefined && { packageId: dto.packageId?.trim() || null }),
          ...(dto.status !== undefined && { status: dto.status.trim() }),
          ...(dto.totalAgreedFee !== undefined && { totalAgreedFee: dto.totalAgreedFee }),
          ...(dto.engagementDate !== undefined && {
            engagementDate: dto.engagementDate ? new Date(dto.engagementDate) : null,
          }),
          ...(dto.notes !== undefined && { notes: dto.notes?.trim() || null }),
        },
        include: engagementInclude,
      });
    });
  }

  async deleteEngagement(actor: AuthenticatedUser, id: string) {
    const clientId = this.requireClient(actor);
    const existing = await this.prisma.engagementService.findFirst({
      where: { id, clientId },
    });
    if (!existing) throw new NotFoundException('Engagement not found');
    await this.prisma.engagementService.delete({ where: { id } });
  }
}
