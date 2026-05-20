import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { RedisOptions } from 'ioredis';
import Redis, { Cluster } from 'ioredis';
import { createRedisClusterClient, ioredisTlsOptionsFromUrl } from '../config/redis-connection.util';
import { isRedisCluster, isRedisDisabled } from '../config/runtime-flags';

type RedisClient = Redis | Cluster;
import { REDIS_CHANNEL_WS } from '../common/constants/redis.constants';

const COMPARE_AND_DELETE_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`;

const COMPARE_AND_EXPIRE_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("EXPIRE", KEYS[1], ARGV[2])
end
return 0
`;

export type Portal360WsMessage = {
  event: string;
  clientId?: string | null;
  userId?: string | null;
  payload: Record<string, unknown>;
};

export type LocalNotificationEmitter = (msg: Portal360WsMessage) => void;

/** Exponential backoff with jitter, capped at 30s. Azure may recycle idle TCP connections. */
function azureRetryStrategy(times: number): number {
  const base = Math.min(100 * Math.pow(2, times), 30_000);
  return base + Math.floor(Math.random() * 1000);
}

function createRedisClient(connection: string | RedisOptions): RedisClient {
  if (isRedisCluster() && typeof connection === 'string') {
    return createRedisClusterClient(connection);
  }
  if (typeof connection === 'string') {
    return new Redis(connection, {
      lazyConnect: true,
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      enableOfflineQueue: false,
      connectTimeout: 5000,
      retryStrategy: azureRetryStrategy,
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
    retryStrategy: (connection as any).retryStrategy ?? azureRetryStrategy,
  });
}

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  readonly client: RedisClient | null;
  private readonly subscriber: RedisClient | null;
  private readonly redisDisabled = isRedisDisabled();
  private readonly messageHandlers = new Map<
    string,
    Set<(ch: string, msg: string) => void>
  >();
  private readonly subscribedChannels = new Set<string>();
  private localNotificationEmit?: LocalNotificationEmitter;
  private readonly memoryKv = new Map<
    string,
    { value: string; expiresAt: number | null }
  >();
  private readonly memorySets = new Map<string, Set<string>>();
  private readonly memoryExpiryTimers = new Map<string, NodeJS.Timeout>();

  constructor(private readonly config: ConfigService) {
    if (this.redisDisabled) {
      this.client = null;
      this.subscriber = null;
      const message =
        'Redis disabled by configuration; using in-memory fallback';
      if (process.env.NODE_ENV === 'production') {
        this.logger.warn(message);
      } else {
        this.logger.log(message);
      }
      return;
    }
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
    if (this.redisDisabled) {
      return;
    }
    if (process.env.E2E_SKIP_REDIS_CONNECT === '1') {
      this.logger.log('Redis: connect skipped (E2E_SKIP_REDIS_CONNECT=1)');
      return;
    }
    const client = this.client;
    const subscriber = this.subscriber;
    if (!client || !subscriber) {
      return;
    }
    try {
      await Promise.all([client.connect(), subscriber.connect()]);
      await Promise.all([client.ping(), subscriber.ping()]);
      this.logger.log('Redis connected');
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : String(e);
      this.logger.warn(
        `Redis unavailable; continuing in degraded mode (${message})`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    for (const timer of this.memoryExpiryTimers.values()) {
      clearTimeout(timer);
    }
    this.memoryExpiryTimers.clear();
    if (!this.client || !this.subscriber) {
      return;
    }
    const close = async (r: RedisClient): Promise<void> => {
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
    if (this.redisDisabled || !this.client) {
      return this.memoryGet(key);
    }
    try {
      return await this.client.get(key);
    } catch {
      return this.memoryGet(key);
    }
  }

  async setex(key: string, seconds: number, value: string): Promise<void> {
    if (this.redisDisabled || !this.client) {
      this.memorySetex(key, seconds, value);
      return;
    }
    try {
      await this.client.setex(key, seconds, value);
    } catch (e) {
      this.logger.warn(`Redis setex failed, using memory fallback: ${(e as Error).message}`);
      this.memorySetex(key, seconds, value);
    }
  }

  async setNxEx(
    key: string,
    seconds: number,
    value: string,
  ): Promise<boolean> {
    if (this.redisDisabled || !this.client) {
      if (this.memoryGet(key) !== null) return false;
      this.memorySetex(key, seconds, value);
      return true;
    }
    try {
      const result = await this.client.set(key, value, 'EX', seconds, 'NX');
      return result === 'OK';
    } catch {
      if (this.memoryGet(key) !== null) return false;
      this.memorySetex(key, seconds, value);
      return true;
    }
  }

  async del(...keys: string[]): Promise<void> {
    if (this.redisDisabled || !this.client) {
      this.memoryDel(...keys);
      return;
    }
    try {
      if (keys.length) await this.client.del(...keys);
    } catch {
      this.memoryDel(...keys);
    }
  }

  async sadd(key: string, member: string): Promise<void> {
    if (this.redisDisabled || !this.client) {
      let set = this.memorySets.get(key);
      if (!set) {
        set = new Set<string>();
        this.memorySets.set(key, set);
      }
      set.add(member);
      return;
    }
    await this.client.sadd(key, member);
  }

  async srem(key: string, member: string): Promise<void> {
    if (this.redisDisabled || !this.client) {
      const set = this.memorySets.get(key);
      if (!set) return;
      set.delete(member);
      if (set.size === 0) {
        this.memorySets.delete(key);
      }
      return;
    }
    await this.client.srem(key, member);
  }

  async smembers(key: string): Promise<string[]> {
    if (this.redisDisabled || !this.client) {
      return Array.from(this.memorySets.get(key) ?? []);
    }
    return this.client.smembers(key);
  }

  async compareAndDelete(key: string, expectedValue: string): Promise<boolean> {
    if (this.redisDisabled || !this.client) {
      if (this.memoryGet(key) !== expectedValue) {
        return false;
      }
      this.memoryDel(key);
      return true;
    }
    const result = Number(
      await this.client.eval(COMPARE_AND_DELETE_SCRIPT, 1, key, expectedValue),
    );
    return result === 1;
  }

  async compareAndExpire(
    key: string,
    expectedValue: string,
    seconds: number,
  ): Promise<boolean> {
    if (this.redisDisabled || !this.client) {
      if (this.memoryGet(key) !== expectedValue) {
        return false;
      }
      this.memorySetex(key, seconds, expectedValue);
      return true;
    }
    const result = Number(
      await this.client.eval(
        COMPARE_AND_EXPIRE_SCRIPT,
        1,
        key,
        expectedValue,
        seconds,
      ),
    );
    return result === 1;
  }

  async publishWs(message: Portal360WsMessage): Promise<void> {
    if (this.redisDisabled || !this.client) {
      this.emitLocalWs(message);
      return;
    }
    try {
      await this.client.publish(REDIS_CHANNEL_WS, JSON.stringify(message));
    } catch (e) {
      this.logger.warn(
        `publishWs failed (${e instanceof Error ? e.message : String(e)}); attempting local emit`,
      );
      this.emitLocalWs(message);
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
    if (this.redisDisabled || !this.subscriber) {
      return () => {
        const s = this.messageHandlers.get(channel);
        if (!s) return;
        s.delete(handler);
        if (s.size === 0) {
          this.messageHandlers.delete(channel);
        }
      };
    }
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
        if (this.subscriber) {
          void this.subscriber.unsubscribe(channel).catch(() => undefined);
        }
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

  private memoryGet(key: string): string | null {
    const entry = this.memoryKv.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
      this.memoryDel(key);
      return null;
    }
    return entry.value;
  }

  private memorySetex(key: string, seconds: number, value: string): void {
    this.memoryDel(key);
    const expiresAt = Date.now() + seconds * 1000;
    this.memoryKv.set(key, { value, expiresAt });
    const timer = setTimeout(() => {
      this.memoryDel(key);
    }, seconds * 1000);
    this.memoryExpiryTimers.set(key, timer);
  }

  private memoryDel(...keys: string[]): void {
    for (const key of keys) {
      this.memoryKv.delete(key);
      this.memorySets.delete(key);
      const timer = this.memoryExpiryTimers.get(key);
      if (timer) {
        clearTimeout(timer);
        this.memoryExpiryTimers.delete(key);
      }
    }
  }

  private emitLocalWs(message: Portal360WsMessage): void {
    this.localNotificationEmit?.(message);
    const serialized = JSON.stringify(message);
    const set = this.messageHandlers.get(REDIS_CHANNEL_WS);
    if (!set) return;
    for (const handler of set) {
      try {
        handler(REDIS_CHANNEL_WS, serialized);
      } catch (e) {
        this.logger.error(
          `Local Redis fallback handler error: ${(e as Error).message}`,
        );
      }
    }
  }
}
