/**
 * Upserts a single User with role ADMIN for the SaaS admin console (portal-360-admin).
 * Does not create plans or demo tenants — use `npm run prisma:seed` for a full dev database.
 *
 * Usage (from portal360-backend):
 *   SEED_ADMIN_EMAIL=you@example.com SEED_ADMIN_PASSWORD='YourPass123!' npm run prisma:seed:admin
 *
 * Defaults match prisma/seed.ts when env vars are unset.
 */
import 'dotenv/config';
import { PrismaClient, UserRole } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import * as bcrypt from 'bcrypt';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is required');
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const DEFAULT_SEED_PASSWORD = 'Developer0312@';

async function main() {
  const adminEmail =
    process.env.SEED_ADMIN_EMAIL?.trim() || 'admin@portal360.local';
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

  console.log(
    `Platform admin ready: ${adminEmail} (SaaS admin login at http://localhost:4000 when admin UI + API are running)`,
  );
}

main()
  .then(async () => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
