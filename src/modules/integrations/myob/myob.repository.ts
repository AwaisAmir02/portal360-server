import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IntegrationsRepository } from '../integrations.repository';

@Injectable()
export class MyobRepository {
  constructor(private readonly integrations: IntegrationsRepository) {}

  findConnection(clientId: string) {
    return this.integrations.findConnectionByClientProvider(clientId, 'MYOB');
  }

  upsertSyncedResourcePage(
    clientId: string,
    resourceType: string,
    items: Record<string, unknown>[],
  ): Promise<number> {
    const rows: Array<{ externalId: string; payload: Prisma.InputJsonValue }> =
      [];
    for (const row of items) {
      const externalId =
        (typeof row.UID === 'string' && row.UID) ||
        (typeof row.Id === 'string' && row.Id) ||
        null;
      if (!externalId) continue;
      rows.push({ externalId, payload: row as Prisma.InputJsonValue });
    }
    return this.integrations.upsertSyncedRows(
      clientId,
      'MYOB',
      resourceType,
      rows,
    );
  }
}
