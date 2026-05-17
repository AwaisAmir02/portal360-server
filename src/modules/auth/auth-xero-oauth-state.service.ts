import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { RedisService } from '../../redis/redis.service';

const PREFIX = 'auth:xero:oauth:';
const TICKET_PREFIX = 'auth:xero:ticket:';
const TTL_SEC = 600;
const TICKET_TTL_SEC = 120;

export type AuthXeroOAuthStatePayload = {
  codeVerifier: string;
  mode: 'login' | 'signup';
  nextPath?: string;
  planId?: string;
  clientName?: string;
};

export type AuthXeroSessionTicket = {
  accessToken: string;
  refreshToken?: string;
  user: unknown;
  isNewUser: boolean;
};

@Injectable()
export class AuthXeroOAuthStateService {
  constructor(private readonly redis: RedisService) {}

  async createState(payload: AuthXeroOAuthStatePayload): Promise<string> {
    const state = randomUUID();
    await this.redis.setex(
      `${PREFIX}${state}`,
      TTL_SEC,
      JSON.stringify(payload),
    );
    return state;
  }

  async consumeState(state: string): Promise<AuthXeroOAuthStatePayload | null> {
    const key = `${PREFIX}${state}`;
    const raw = await this.redis.get(key);
    await this.redis.del(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as AuthXeroOAuthStatePayload;
    } catch {
      return null;
    }
  }

  async createSessionTicket(data: AuthXeroSessionTicket): Promise<string> {
    const ticket = randomUUID();
    await this.redis.setex(
      `${TICKET_PREFIX}${ticket}`,
      TICKET_TTL_SEC,
      JSON.stringify(data),
    );
    return ticket;
  }

  async consumeSessionTicket(
    ticket: string,
  ): Promise<AuthXeroSessionTicket | null> {
    const key = `${TICKET_PREFIX}${ticket}`;
    const raw = await this.redis.get(key);
    await this.redis.del(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as AuthXeroSessionTicket;
    } catch {
      return null;
    }
  }
}
