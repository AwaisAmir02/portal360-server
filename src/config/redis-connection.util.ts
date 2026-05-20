import { Cluster } from 'ioredis';
import type { ClusterOptions, RedisOptions } from 'ioredis';
import { isRedisDisabled } from './runtime-flags';

/**
 * Redis for Portal360 — prefer `REDIS_URL` (Azure `rediss://…:6380`, Upstash, etc.).
 * If unset, `REDIS_HOST` + `REDIS_PORT` (+ optional user/password) are supported for Redis Cloud / legacy setups.
 * Local dev fallback: `redis://127.0.0.1:6379` when nothing else is set.
 *
 * When Redis is disabled (currently **always** in `runtime-flags.ts`), returns a local placeholder
 * URL so `ConfigModule` can load without throwing; `RedisService` and Bull do not connect.
 */
export function resolveRedisConnection(
  env: NodeJS.ProcessEnv,
): string | RedisOptions {
  if (isRedisDisabled(env)) {
    return 'redis://127.0.0.1:6379';
  }

  const url = env.REDIS_URL?.trim();
  if (url) {
    return url;
  }

  const host = env.REDIS_HOST?.trim();
  const portRaw = env.REDIS_PORT?.trim();
  if (host && portRaw) {
    const port = parseInt(portRaw, 10);
    if (!Number.isFinite(port)) {
      throw new Error(
        'REDIS_PORT must be a valid number when REDIS_HOST is set',
      );
    }
    const username = env.REDIS_USERNAME?.trim();
    const password = env.REDIS_PASSWORD?.trim();
    const useTls =
      env.REDIS_TLS === '1' ||
      env.REDIS_TLS === 'true' ||
      port === 6380;
    const opts: RedisOptions = {
      host,
      port,
      lazyConnect: true,
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
      connectTimeout: 10_000,
      retryStrategy: (times: number) => {
        if (times > 10) return null;
        return Math.min(times * 200, 3000);
      },
    };
    if (username) {
      opts.username = username;
    }
    if (password) {
      opts.password = password;
    }
    if (useTls) {
      opts.tls = { rejectUnauthorized: true };
    }
    return opts;
  }

  if (env.NODE_ENV === 'production') {
    throw new Error(
      'REDIS_URL is required in production (e.g. rediss://:key@host:6380 for Azure Redis TLS), or set REDIS_HOST + REDIS_PORT',
    );
  }

  return 'redis://127.0.0.1:6379';
}

/** Options merged with URL for ioredis / BullMQ (`new IORedis(url, rest)`). */
export function ioredisTlsOptionsFromUrl(url: string): Pick<RedisOptions, 'tls'> {
  return url.startsWith('rediss://')
    ? { tls: { rejectUnauthorized: true } }
    : {};
}

/**
 * BullMQ passes `{ url, ...rest }` to `new IORedis(url, rest)` — TLS must be in `rest` for Azure.
 * `url` is supported at runtime (see bullmq `redis-connection.js`) but may be missing from ioredis types.
 */
export function bullMqConnectionFromResolved(
  conn: string | RedisOptions,
): RedisOptions {
  if (typeof conn === 'string') {
    return {
      url: conn,
      maxRetriesPerRequest: null,
      ...ioredisTlsOptionsFromUrl(conn),
    } as RedisOptions;
  }
  return {
    ...conn,
    maxRetriesPerRequest: conn.maxRetriesPerRequest ?? null,
  };
}

/**
 * Creates an ioredis Cluster client from a single seed URL.
 * Required for Azure Managed Redis / Enterprise tier with OSS Cluster policy (port 10000).
 * The cluster client automatically follows MOVED redirects to the correct shard.
 */
export function createRedisClusterClient(url: string): Cluster {
  const u = new URL(url);
  const password = u.password ? decodeURIComponent(u.password) : undefined;
  const useTls = url.startsWith('rediss://');
  const port = parseInt(u.port, 10) || (useTls ? 6380 : 6379);

  // Azure Managed Redis: MOVED responses return internal IPs, but TLS certs are only valid
  // for the hostname. Set servername on all shard connections so TLS SNI matches the cert.
  const redisOptions: RedisOptions = {
    ...(password ? { password } : {}),
    ...(u.username && u.username !== 'default' ? { username: u.username } : {}),
    ...(useTls ? { tls: { rejectUnauthorized: true, servername: u.hostname } } : {}),
    maxRetriesPerRequest: null,
    enableOfflineQueue: false,
    connectTimeout: 10_000,
    retryStrategy: (times: number) =>
      Math.min(100 * Math.pow(2, times), 30_000) + Math.floor(Math.random() * 1_000),
  };

  const clusterOptions: ClusterOptions = {
    redisOptions,
    clusterRetryStrategy: (times: number) =>
      Math.min(times * 200, 10_000) + Math.floor(Math.random() * 500),
    enableReadyCheck: false,
    slotsRefreshTimeout: 15_000,
    slotsRefreshInterval: 60_000,
    lazyConnect: true,
  };

  return new Cluster([{ host: u.hostname, port }], clusterOptions);
}
