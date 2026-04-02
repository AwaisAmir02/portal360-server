/**
 * Prisma 7+: connection URL lives here (not in schema.prisma — see prisma/schema.prisma).
 * Optional `.env` in development; CI/Azure use `DATABASE_URL` from the environment.
 */
import { existsSync } from 'fs';
import path from 'path';
import dotenv from 'dotenv';

if (process.env.NODE_ENV !== 'production') {
  const envPath = path.resolve(process.cwd(), '.env');
  const localPath = path.resolve(process.cwd(), '.env.local');
  if (existsSync(envPath)) {
    dotenv.config({ path: envPath, override: true });
  }
  if (existsSync(localPath)) {
    dotenv.config({ path: localPath, override: true });
  }
}

import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'npx ts-node --compiler-options {"module":"CommonJS"} prisma/seed.ts',
  },
  datasource: {
    url: env('DATABASE_URL'),
  },
});
