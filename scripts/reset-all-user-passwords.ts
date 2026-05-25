/**
 * Set every user password to a shared value (bcrypt hash).
 *
 * Usage:
 *   RESET_ALL_PASSWORDS=Develive123 npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/reset-all-user-passwords.ts
 */
import 'dotenv/config';
import * as bcrypt from 'bcrypt';
import { createMigratePrisma } from './mongo-migrate/lib/prisma-client';

async function main() {
  const plain =
    process.env.RESET_ALL_PASSWORDS?.trim() ||
    process.env.DEFAULT_MIGRATION_PASSWORD?.trim() ||
    'Develive123';

  if (plain.length < 8) {
    throw new Error('Password must be at least 8 characters.');
  }

  const prisma = createMigratePrisma();
  const hash = await bcrypt.hash(plain, 12);
  // Force every user to rotate the shared password on next sign-in. Setting
  // `passwordChangedAt` to a fixed past date keeps the rotation gate firing.
  const PAST = new Date('2000-01-01T00:00:00Z');
  const result = await prisma.user.updateMany({
    data: {
      passwordHash: hash,
      mustChangePassword: true,
      passwordChangedAt: PAST,
    },
  });

  console.log(
    `Updated ${result.count} user password(s) to the shared migration password and flagged mustChangePassword=true.`,
  );
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  process.exit(1);
});
