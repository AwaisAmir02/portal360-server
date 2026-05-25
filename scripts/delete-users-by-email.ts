/**
 * Delete portal users (and owned tenant data via cascade) by email.
 * Usage: npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/delete-users-by-email.ts email1 email2
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is required');
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});

async function main() {
  const emails = process.argv.slice(2).map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (!emails.length) {
    console.error('Pass at least one email argument.');
    process.exit(1);
  }

  for (const email of emails) {
    const user = await prisma.user.findUnique({
      where: { email },
      include: {
        ownedClient: { select: { id: true, name: true, slug: true } },
      },
    });

    if (!user) {
      console.log(`skip: no user for ${email}`);
      continue;
    }

    const clientLabel = user.ownedClient
      ? `tenant ${user.ownedClient.slug} (${user.ownedClient.id})`
      : user.clientId
        ? `member of client ${user.clientId}`
        : 'no tenant';

    console.log(`delete: ${email} → ${user.id} (${clientLabel})`);

    if (user.ownedClient) {
      await prisma.client.delete({ where: { id: user.ownedClient.id } });
      console.log(`  removed tenant ${user.ownedClient.slug}`);
    } else {
      await prisma.user.delete({ where: { id: user.id } });
      console.log(`  removed user row`);
    }
  }

  console.log('Done.');
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (err) => {
    console.error(err);
    await prisma.$disconnect();
    process.exit(1);
  });
