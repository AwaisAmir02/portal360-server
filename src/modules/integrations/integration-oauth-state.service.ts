import { Injectable } from '@nestjs/common';
import { EmailSyncTimeframe, IntegrationProvider } from '@prisma/client';
import { randomUUID } from 'crypto';
import { RedisService } from '../../redis/redis.service';

const PREFIX = 'integration:oauth:';
const TTL_SEC = 600;

export type OAuthStatePayload = {
  clientId: string;
  userId: string;
  provider: IntegrationProvider;
  source?: string;
  redirectPath?: string;
  codeVerifier?: string;
  sharedMailboxId?: string | null;
  emailAccountSettings?: {
    syncTimeframe?: EmailSyncTimeframe;
    syncFromDate?: string | null;
    saveAttachments?: boolean;
    orgVisible?: boolean;
    orgVisibleClientMapped?: boolean;
    allowOrgSend?: boolean;
  };
};

@Injectable()
export class IntegrationOAuthStateService {
  constructor(private readonly redis: RedisService) {}

  async createState(payload: OAuthStatePayload): Promise<string> {
    const state = randomUUID();
    const key = `${PREFIX}${state}`;
    await this.redis.setex(key, TTL_SEC, JSON.stringify(payload));
    return state;
  }

  async consumeState(state: string): Promise<OAuthStatePayload | null> {
    const key = `${PREFIX}${state}`;
    const raw = await this.redis.get(key);
    await this.redis.del(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as OAuthStatePayload;
    } catch {
      return null;
    }
  }
}
