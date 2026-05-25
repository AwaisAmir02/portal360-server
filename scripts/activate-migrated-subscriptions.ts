/**
 * Activate every migrated tenant's subscription so they can enter the portal
 * without going through Stripe Checkout.
 *
 * - status -> ACTIVE
 * - currentPeriodEnd extended by 1 year from "now" if it's in the past
 * - stripeSubscriptionId -> "legacy:migrated" when null/empty (so the
 *   `requiresStripeCheckout` gate passes)
 *
 * Usage:
 *   npx ts-node --compiler-options '{"module":"CommonJS"}' \
 *     scripts/activate-migrated-subscriptions.ts
 */
import 'dotenv/config';
import { SubscriptionStatus } from '@prisma/client';
import { createMigratePrisma } from './mongo-migrate/lib/prisma-client';

const LEGACY_BILLING_ID = 'legacy:migrated';
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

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
      plan: { select: { code: true } },
    },
  });

  const now = new Date();
  const futureEnd = new Date(now.getTime() + ONE_YEAR_MS);

  let updated = 0;
  let unchanged = 0;

  for (const sub of subs) {
    const data: {
      status?: SubscriptionStatus;
      currentPeriodEnd?: Date;
      endDate?: Date;
      stripeSubscriptionId?: string;
    } = {};

    if (sub.status !== SubscriptionStatus.ACTIVE) {
      data.status = SubscriptionStatus.ACTIVE;
    }
    if (!sub.currentPeriodEnd || sub.currentPeriodEnd < now) {
      data.currentPeriodEnd = futureEnd;
      data.endDate = futureEnd;
    }
    const stripeId = (sub.stripeSubscriptionId ?? '').trim();
    const stripeOk =
      stripeId.startsWith('sub_') ||
      stripeId.startsWith('setup:') ||
      stripeId.startsWith('legacy:');
    if (!stripeOk) {
      data.stripeSubscriptionId = LEGACY_BILLING_ID;
    }

    if (Object.keys(data).length === 0) {
      unchanged++;
      continue;
    }

    await prisma.subscription.update({ where: { id: sub.id }, data });
    updated++;
    console.log(
      `\u2713 ${sub.client.slug} (${sub.plan.code}) -> ACTIVE`,
      Object.keys(data).join(','),
    );
  }

  console.log(
    `\nActivated ${updated} subscription(s). ${unchanged} already in good shape.`,
  );
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  process.exit(1);
});
