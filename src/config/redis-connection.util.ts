import type { RedisOptions } from 'ioredis';

/**
 * Resolves Redis connection for `ioredis` / BullMQ — same idea as StackExchange.Redis
 * `ConfigurationOptions` (host, port, user, password).
 *
 * Priority: `REDIS_URL` if non-empty → else `REDIS_HOST` + `REDIS_PORT` (+ optional user/password).
 */
export function resolveRedisConnection(
  env: NodeJS.ProcessEnv,
): string | RedisOptions {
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
    const opts: RedisOptions = {
      host,
      port,
      lazyConnect: true,
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    };
    if (username) {
      opts.username = username;
    }
    if (password) {
      opts.password = password;
    }
    return opts;
  }

  return 'redis://127.0.0.1:6379';
}
