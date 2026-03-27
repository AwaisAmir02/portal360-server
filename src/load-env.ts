/**
 * Load `.env` / `.env.local` with override so project files win over a stale
 * `DATABASE_URL` already set in the shell (e.g. old Prisma / IDE defaults).
 */
import { config } from 'dotenv';
import { resolve } from 'path';

config({ path: resolve(process.cwd(), '.env'), override: true });
config({ path: resolve(process.cwd(), '.env.local'), override: true });
