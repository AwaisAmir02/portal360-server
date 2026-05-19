type EnvMap = NodeJS.ProcessEnv | Record<string, string | undefined>;

function envTruthy(v?: string): boolean {
  const s = (v ?? '').trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'yes';
}

/** Off when `DISABLE_REDIS=1` or `ENABLE_REDIS` is not truthy. */
export function isRedisDisabled(env: EnvMap = process.env): boolean {
  if (envTruthy(env.DISABLE_REDIS)) {
    return true;
  }
  return !envTruthy(env.ENABLE_REDIS);
}

/** Off when `DISABLE_QUEUES=1` or `ENABLE_QUEUES` is not truthy. */
export function isQueuesDisabled(env: EnvMap = process.env): boolean {
  if (envTruthy(env.DISABLE_QUEUES)) {
    return true;
  }
  return !envTruthy(env.ENABLE_QUEUES);
}

/** On when `REDIS_CLUSTER=true/1` — use ioredis Cluster mode (required for Azure Managed Redis OSS Cluster policy). */
export function isRedisCluster(env: EnvMap = process.env): boolean {
  return envTruthy(env.REDIS_CLUSTER);
}
