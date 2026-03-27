/**
 * Prisma 7+: connection URL lives here (not in schema.prisma — see prisma/schema.prisma).
 * Loads `.env` from project root so CLI (migrate, generate, seed) sees DATABASE_URL.
 */
import path from 'path';
import dotenv from 'dotenv';

// `override: true` so `.env` wins over a stale `DATABASE_URL` in the shell (e.g. old
// `db.prisma.io` from another tool). `.env.local` loaded second so it can override `.env`.
dotenv.config({ path: path.resolve(process.cwd(), '.env'), override: true });
dotenv.config({ path: path.resolve(process.cwd(), '.env.local'), override: true });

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
