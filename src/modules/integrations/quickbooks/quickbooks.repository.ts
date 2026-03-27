import { Injectable } from '@nestjs/common';
import { IntegrationsRepository } from '../integrations.repository';

@Injectable()
export class QuickbooksRepository {
  constructor(private readonly integrations: IntegrationsRepository) {}

  findConnection(clientId: string) {
    return this.integrations.findConnectionByClientProvider(
      clientId,
      'QUICKBOOKS',
    );
  }
}
