type EnvMap = NodeJS.ProcessEnv | Record<string, string | undefined>;

function isTruthyFlag(value?: string): boolean {
  if (!value) {
    return false;
  }
  const normalized = value.trim().toLowerCase();
  return (
    normalized === '1' ||
    normalized === 'true' ||
    normalized === 'yes' ||
    normalized === 'on'
  );
}

export function isRedisDisabled(env: EnvMap = process.env): boolean {
  if (isTruthyFlag(env.DISABLE_REDIS)) {
    return true;
  }
  if (env.ENABLE_REDIS !== undefined) {
    return !isTruthyFlag(env.ENABLE_REDIS);
  }
  return true;
}

export function isQueuesDisabled(env: EnvMap = process.env): boolean {
  if (env.E2E_SKIP_QUEUES === '1') {
    return true;
  }
  if (isTruthyFlag(env.DISABLE_QUEUES)) {
    return true;
  }
  if (isRedisDisabled(env)) {
    return true;
  }
  if (env.ENABLE_QUEUES !== undefined) {
    return !isTruthyFlag(env.ENABLE_QUEUES);
  }
  return true;
}
