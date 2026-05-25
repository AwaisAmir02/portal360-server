/**
 * Quick directory dump — every user's name / email / phone.
 *
 * Usage:
 *   npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/list-users.ts
 */
import 'dotenv/config';
import { createMigratePrisma } from './mongo-migrate/lib/prisma-client';

async function main() {
  const prisma = createMigratePrisma();
  try {
    const rows = await prisma.user.findMany({
      select: {
        fullName: true,
        firstName: true,
        lastName: true,
        email: true,
        phone: true,
        role: true,
      },
      orderBy: [{ role: 'asc' }, { email: 'asc' }],
    });

    const data = rows.map((u) => ({
      name:
        u.fullName?.trim() ||
        [u.firstName, u.lastName].filter(Boolean).join(' ').trim() ||
        '—',
      email: u.email,
      phone: u.phone?.trim() || '—',
      role: u.role,
    }));

    console.log(`TOTAL: ${data.length}`);
    console.log(JSON.stringify(data, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
