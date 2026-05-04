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
    return this.prisma.servicePackage.create({
      data: {
        clientId,
        ...dto,
      },
    });
  }

  async listEngagements(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    return this.prisma.engagementService.findMany({
      where: { clientId },
      include: { lines: { include: { catalogueItem: true } } },
    });
  }

  async createEngagement(actor: AuthenticatedUser, dto: CreateEngagementServiceDto) {
    const clientId = this.requireClient(actor);
    return this.prisma.engagementService.create({
      data: {
        clientId,
        crmLeadId: dto.crmLeadId,
        entityId: dto.entityId,
        totalAgreedFee: dto.totalAgreedFee,
        engagementDate: dto.engagementDate ? new Date(dto.engagementDate) : undefined,
      },
    });
  }
}
