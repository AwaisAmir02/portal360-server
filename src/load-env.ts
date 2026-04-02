/**
 * Optional local `.env` / `.env.local` for development only.
 * Azure App Service and containers inject `process.env` — no file required in production.
 */
import { existsSync } from 'fs';
import { resolve } from 'path';
import { config } from 'dotenv';

if (process.env.NODE_ENV !== 'production') {
  const envPath = resolve(process.cwd(), '.env');
  const localPath = resolve(process.cwd(), '.env.local');
  if (existsSync(envPath)) {
    config({ path: envPath, override: true });
  }
  if (existsSync(localPath)) {
    config({ path: localPath, override: true });
  }
}
