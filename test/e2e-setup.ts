process.env.NODE_ENV = 'test';
process.env.E2E_SKIP_DB = '1';
process.env.E2E_SKIP_QUEUES = '1';
process.env.SKIP_ENV_VALIDATION = '1';
process.env.DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://localhost:5432/portal360_e2e';
process.env.JWT_ACCESS_SECRET =
  process.env.JWT_ACCESS_SECRET ?? 'e2e-test-jwt-access-secret-32chars!';
process.env.JWT_REFRESH_SECRET =
  process.env.JWT_REFRESH_SECRET ?? 'e2e-test-jwt-refresh-secret-32char!';
process.env.REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
