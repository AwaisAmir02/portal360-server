/**
 * Mark migrated tenants with active legacy billing so they skip Stripe Checkout.
 * Mongo v1 often had active subscriptions without stripeSubscriptionId.
 */
import 'dotenv/config';
import { SubscriptionStatus } from '@prisma/client';
import { createMigratePrisma } from './mongo-migrate/lib/prisma-client';

const LEGACY_BILLING_ID = 'legacy:migrated';
const ACTIVE_STATUSES: SubscriptionStatus[] = [
  SubscriptionStatus.ACTIVE,
  SubscriptionStatus.TRIALING,
  SubscriptionStatus.PAST_DUE,
];

async function main() {
  const prisma = createMigratePrisma();

  const migratedClientIds = (
    await prisma.$queryRaw<Array<{ prismaId: string }>>`
      SELECT DISTINCT "prismaId"
      FROM "_MongoMigrationMap"
      WHERE "entityType" = 'client'
    `
  ).map((r) => r.prismaId);

  if (!migratedClientIds.length) {
    console.log('No migrated clients found.');
    await prisma.$disconnect();
    return;
  }

  const subs = await prisma.subscription.findMany({
    where: { clientId: { in: migratedClientIds } },
    include: {
      client: { select: { slug: true } },
      plan: { select: { code: true, monthlyPrice: true, annualPrice: true } },
    },
  });

  let updated = 0;
  let skipped = 0;

  for (const sub of subs) {
    if (!ACTIVE_STATUSES.includes(sub.status)) {
      skipped++;
      continue;
    }

    const stripeId = (sub.stripeSubscriptionId ?? '').trim();
    const alreadyValid =
      stripeId.startsWith('sub_') ||
      stripeId.startsWith('setup:') ||
      stripeId.startsWith('legacy:');

    if (alreadyValid) {
      skipped++;
      continue;
    }

    const isPaid =
      (sub.plan.monthlyPrice ?? 0) > 0 ||
      (sub.plan.annualPrice ?? 0) > 0;

    if (!isPaid) {
      skipped++;
      continue;
    }

    await prisma.subscription.update({
      where: { id: sub.id },
      data: { stripeSubscriptionId: LEGACY_BILLING_ID },
    });
    updated++;
    console.log(`✓ ${sub.client.slug} (${sub.plan.code}, ${sub.status})`);
  }

  console.log(`\nMarked ${updated} subscription(s) as ${LEGACY_BILLING_ID}. Skipped ${skipped}.`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
