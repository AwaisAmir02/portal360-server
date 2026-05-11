/**
 * Upserts a single User with role ADMIN for the SaaS admin console (portal-360-admin).
 * Does not create plans or demo tenants — use `npm run prisma:seed` for a full dev database.
 *
 * Usage (from portal360-backend, uses this folder's DATABASE_URL in .env):
 *   npm run prisma:seed:admin
 *
 * Optional overrides:
 *   SEED_ADMIN_EMAIL=you@example.com SEED_ADMIN_PASSWORD='YourPass123!' npm run prisma:seed:admin
 *
 * Defaults: admin@portal360.local / Developer0312@
 * Copy the same DATABASE_URL into portal360-admin-backend/.env or admin login will fail.
 */
import 'dotenv/config';
import { PrismaClient, UserRole } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import * as bcrypt from 'bcrypt';

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  throw new Error('DATABASE_URL is required');
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: dbUrl }) });

const DEFAULT_SEED_PASSWORD = 'Developer0312@';

function describeDatabaseTarget(url: string): string {
  try {
    const noQuery = url.split('?')[0] ?? url;
    const afterAt = noQuery.split('@')[1];
    if (!afterAt) return '(unusual DATABASE_URL — check format)';
    const [hostPort, dbPart] = afterAt.split('/');
    const db = (dbPart ?? '').trim() || '(no db name)';
    return `${hostPort} → database "${db}"`;
  } catch {
    return '(could not parse DATABASE_URL)';
  }
}

async function main(databaseUrl: string) {
  const adminEmail = (
    process.env.SEED_ADMIN_EMAIL?.trim() || 'admin@portal360.local'
  ).toLowerCase();
  const adminPassword =
    process.env.SEED_ADMIN_PASSWORD?.trim() || DEFAULT_SEED_PASSWORD;
  const passwordHash = await bcrypt.hash(adminPassword, 12);

  await prisma.user.upsert({
    where: { email: adminEmail },
    create: {
      email: adminEmail,
      passwordHash,
      role: UserRole.ADMIN,
      clientId: null,
      firstName: 'Platform',
      lastName: 'Admin',
    },
    update: {
      passwordHash,
      role: UserRole.ADMIN,
      clientId: null,
      isActive: true,
      firstName: 'Platform',
      lastName: 'Admin',
      mfaEnabled: false,
      mfaEmailEnabled: false,
      mfaSmsEnabled: false,
      mfaTotpEnabled: false,
      mfaMethod: null,
    },
  });

  console.log('');
  console.log('── Platform admin seed ─────────────────────────────────────────────');
  console.log(`  DB target (this run):  ${describeDatabaseTarget(databaseUrl)}`);
  console.log(`  Email:                  ${adminEmail}`);
  console.log(
    `  Password:               ${adminPassword === DEFAULT_SEED_PASSWORD ? DEFAULT_SEED_PASSWORD + ' (default)' : '(from SEED_ADMIN_PASSWORD)'}`,
  );
  console.log(
    '  Tip: portal360-admin-backend/.env DATABASE_URL must point to THIS SAME database or login will say "Invalid email or password".',
  );
  console.log('────────────────────────────────────────────────────────────────────');
  console.log(
    `Platform admin ready — SaaS admin UI: http://localhost:4000  API: http://localhost:8090`,
  );
}

main(dbUrl)
  .then(async () => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
