/**
 * Redis and BullMQ queues are **hard-disabled** in this build (`ENABLE_REDIS`, `DISABLE_REDIS`,
 * `ENABLE_QUEUES`, etc. are ignored). In-memory fallbacks + noop queues apply everywhere.
 *
 * To re-enable, restore env-driven logic in this file from git history.
 */
type EnvMap = NodeJS.ProcessEnv | Record<string, string | undefined>;

export function isRedisDisabled(_env?: EnvMap): boolean {
  return true;
}

export function isQueuesDisabled(_env?: EnvMap): boolean {
  return true;
}
