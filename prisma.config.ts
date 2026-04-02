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

import { defineConfig } from 'prisma/config';

/**
 * `prisma generate` only needs a syntactically valid URL (no live DB). CI often runs
 * `npm install` → postinstall without secrets; `env('DATABASE_URL')` would throw.
 * Runtime and `migrate deploy` still use the real `DATABASE_URL` from the environment when set.
 */
function datasourceUrl(): string {
  const fromEnv = process.env.DATABASE_URL?.trim();
  if (fromEnv) {
    return fromEnv;
  }
  return 'postgresql://prisma_generate_placeholder:prisma_generate_placeholder@127.0.0.1:5432/prisma_generate_placeholder?schema=public';
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'npx ts-node --compiler-options {"module":"CommonJS"} prisma/seed.ts',
  },
  datasource: {
    url: datasourceUrl(),
  },
});
