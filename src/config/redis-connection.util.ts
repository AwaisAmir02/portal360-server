import type { RedisOptions } from 'ioredis';

/**
 * Redis for Portal360 — Azure Cache for Redis uses TLS (`rediss://`, port 6380).
 * Use `REDIS_URL` only (no REDIS_HOST/PORT). In development, falls back to local Redis
 * when `REDIS_URL` is unset.
 */
export function resolveRedisConnection(
  env: NodeJS.ProcessEnv,
): string | RedisOptions {
  const url = env.REDIS_URL?.trim();
  if (url) {
    return url;
  }

  if (env.NODE_ENV === 'production') {
    throw new Error(
      'REDIS_URL is required in production (e.g. rediss://:key@host:6380 for Azure Redis TLS)',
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
