import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { IntegrationsRepository } from '../integrations.repository';

@Injectable()
export class QuickbooksRepository {
  constructor(
    private readonly integrations: IntegrationsRepository,
    private readonly prisma: PrismaService,
  ) {}

  findConnection(clientId: string) {
    return this.integrations.findConnectionByClientProvider(clientId, 'QUICKBOOKS');
  }

  /** Look up which client owns a given QB realm (used by webhook handler). */
  findConnectionByRealmId(realmId: string) {
    return this.prisma.integrationConnection.findFirst({
      where: { provider: 'QUICKBOOKS', externalOrgId: realmId },
      select: { clientId: true, connectedByUserId: true },
    });
  }
}
