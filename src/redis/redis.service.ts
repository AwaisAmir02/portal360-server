import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { RedisOptions } from 'ioredis';
import Redis from 'ioredis';
import { ioredisTlsOptionsFromUrl } from '../config/redis-connection.util';
import { REDIS_CHANNEL_WS } from '../common/constants/redis.constants';

export type Portal360WsMessage = {
  event: string;
  clientId?: string | null;
  userId?: string | null;
  payload: Record<string, unknown>;
};

export type LocalNotificationEmitter = (msg: Portal360WsMessage) => void;

function createRedisClient(connection: string | RedisOptions): Redis {
  if (typeof connection === 'string') {
    return new Redis(connection, {
      lazyConnect: true,
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      enableOfflineQueue: false,
      connectTimeout: 5000,
      ...ioredisTlsOptionsFromUrl(connection),
    });
  }
  return new Redis({
    ...connection,
    lazyConnect: true,
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    enableOfflineQueue: false,
    connectTimeout: connection.connectTimeout ?? 5000,
  });
}

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  readonly client: Redis;
  private readonly subscriber: Redis;
  private readonly messageHandlers = new Map<
    string,
    Set<(ch: string, msg: string) => void>
  >();
  private readonly subscribedChannels = new Set<string>();
  private localNotificationEmit?: LocalNotificationEmitter;

  constructor(private readonly config: ConfigService) {
    const connection = this.config.getOrThrow<string | RedisOptions>(
      'redis.connection',
    );
    this.client = createRedisClient(connection);
    this.subscriber = createRedisClient(connection);
    this.subscriber.on('message', (channel, message) => {
      const set = this.messageHandlers.get(channel);
      if (set) {
        for (const h of set) {
          try {
            h(channel, message);
          } catch (e) {
            this.logger.error(
              `Redis subscriber handler error: ${(e as Error).message}`,
            );
          }
        }
      }
    });
    this.client.on('error', (e) =>
      this.logger.warn(`Redis client error: ${e.message}`),
    );
    this.subscriber.on('error', (e) =>
      this.logger.warn(`Redis subscriber error: ${e.message}`),
    );
  }

  async onModuleInit(): Promise<void> {
    if (process.env.E2E_SKIP_REDIS_CONNECT === '1') {
      this.logger.log('Redis: connect skipped (E2E_SKIP_REDIS_CONNECT=1)');
      return;
    }
    const degradedRedis =
      process.env.REDIS_OPTIONAL === '1' || process.env.DISABLE_QUEUES === '1';
    try {
      await Promise.all([this.client.ping(), this.subscriber.ping()]);
      this.logger.log('Redis connected');
    } catch (e) {
      const message =
        e instanceof Error ? e.message : String(e);
      if (degradedRedis) {
        this.logger.warn(
          `Redis unavailable; continuing in degraded mode (${message})`,
        );
        return;
      }
      this.logger.error(`Redis connection failed: ${message}`);
      throw e;
    }
  }

  async onModuleDestroy(): Promise<void> {
    const close = async (r: Redis): Promise<void> => {
      try {
        if (r.status === 'end' || r.status === 'close') return;
        await Promise.race([
          r.quit().catch(() => undefined),
          new Promise<void>((resolve) => setTimeout(resolve, 2500)),
        ]);
      } finally {
        r.disconnect();
      }
    };
    await Promise.all([close(this.subscriber), close(this.client)]);
  }

  async get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  async setex(key: string, seconds: number, value: string): Promise<void> {
    await this.client.setex(key, seconds, value);
  }

  async del(...keys: string[]): Promise<void> {
    if (keys.length) await this.client.del(...keys);
  }

  async sadd(key: string, member: string): Promise<void> {
    await this.client.sadd(key, member);
  }

  async srem(key: string, member: string): Promise<void> {
    await this.client.srem(key, member);
  }

  async smembers(key: string): Promise<string[]> {
    return this.client.smembers(key);
  }

  async publishWs(message: Portal360WsMessage): Promise<void> {
    try {
      await this.client.publish(REDIS_CHANNEL_WS, JSON.stringify(message));
    } catch (e) {
      this.logger.warn(
        `publishWs failed (${e instanceof Error ? e.message : String(e)}); attempting local emit`,
      );
      this.localNotificationEmit?.(message);
    }
  }

  /**
   * Same-process fallback when Redis publish fails (e.g. transient connection loss).
   * Set by {@link NotificationGateway} to dispatch to Socket.IO without pub/sub.
   */
  setLocalNotificationEmitter(fn: LocalNotificationEmitter | undefined): void {
    this.localNotificationEmit = fn;
  }

  async subscribeChannelAsync(
    channel: string,
    handler: (channel: string, message: string) => void,
  ): Promise<() => void> {
    let set = this.messageHandlers.get(channel);
    if (!set) {
      set = new Set();
      this.messageHandlers.set(channel, set);
    }
    set.add(handler);
    if (!this.subscribedChannels.has(channel)) {
      this.subscribedChannels.add(channel);
      try {
        await this.subscriber.subscribe(channel);
      } catch (e) {
        this.subscribedChannels.delete(channel);
        set.delete(handler);
        if (set.size === 0) {
          this.messageHandlers.delete(channel);
        }
        this.logger.error(
          `Subscribe failed: ${e instanceof Error ? e.message : String(e)}`,
        );
        throw e;
      }
    }
    return () => {
      const s = this.messageHandlers.get(channel);
      if (!s) return;
      s.delete(handler);
      if (s.size === 0) {
        this.messageHandlers.delete(channel);
        this.subscribedChannels.delete(channel);
        void this.subscriber.unsubscribe(channel).catch(() => undefined);
      }
    };
  }

  async cacheGet<T>(key: string): Promise<T | null> {
    const raw = await this.get(key);
    if (raw == null) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async cacheSet(key: string, seconds: number, value: unknown): Promise<void> {
    await this.setex(key, seconds, JSON.stringify(value));
  }
}
