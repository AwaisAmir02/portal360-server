/**
 * One-off: move muhammadibrahimaltaf312@gmail.com onto the Advanced plan
 * (monthly) and make sure their subscription / billing is fully ACTIVE so
 * they bypass the /billing/activate gate.
 *
 *   Plan       -> advanced_monthly
 *   Status     -> ACTIVE
 *   Cycle      -> MONTHLY
 *   Period end -> +1 year from now (only if current is in the past)
 *   Stripe id  -> legacy:migrated  (only if missing / placeholder)
 *
 * Usage:
 *   npx ts-node --compiler-options '{"module":"CommonJS"}' \
 *     scripts/assign-advanced-plan-ibrahim.ts
 */
import 'dotenv/config';
import {
  BillingCycle,
  SubscriptionStatus,
} from '@prisma/client';
import { createMigratePrisma } from './mongo-migrate/lib/prisma-client';

const TARGET_EMAIL = 'muhammadibrahimaltaf312@gmail.com';
const TARGET_PLAN_CODE = 'advanced_monthly';
const LEGACY_BILLING_ID = 'legacy:migrated';
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

async function main() {
  const prisma = createMigratePrisma();
  try {
    const email = TARGET_EMAIL.trim().toLowerCase();

    const user = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        clientId: true,
        firstName: true,
        lastName: true,
      },
    });

    if (!user) {
      console.error(`No user found for ${email}`);
      process.exit(2);
    }
    if (!user.clientId) {
      console.error(`User ${email} has no clientId / tenant`);
      process.exit(2);
    }

    const plan = await prisma.plan.findUnique({
      where: { code: TARGET_PLAN_CODE },
      select: { id: true, code: true, name: true, monthlyPrice: true },
    });
    if (!plan) {
      console.error(`Plan ${TARGET_PLAN_CODE} not in catalog`);
      process.exit(2);
    }

    const now = new Date();
    const futureEnd = new Date(now.getTime() + ONE_YEAR_MS);

    const existing = await prisma.subscription.findUnique({
      where: { clientId: user.clientId },
      include: {
        plan: { select: { code: true, name: true } },
        client: { select: { slug: true, name: true } },
      },
    });

    const desiredStripe = (existing?.stripeSubscriptionId ?? '').trim();
    const stripeOk =
      desiredStripe.startsWith('sub_') ||
      desiredStripe.startsWith('setup:') ||
      desiredStripe.startsWith('legacy:');

    if (!existing) {
      const created = await prisma.subscription.create({
        data: {
          clientId: user.clientId,
          planId: plan.id,
          status: SubscriptionStatus.ACTIVE,
          billingCycle: BillingCycle.MONTHLY,
          startDate: now,
          currentPeriodStart: now,
          currentPeriodEnd: futureEnd,
          endDate: futureEnd,
          stripeSubscriptionId: LEGACY_BILLING_ID,
          licensedSeats: 1,
        },
      });
      console.log(
        `Created new ACTIVE Advanced subscription for ${email} ` +
          `(tenant=${user.clientId}, subId=${created.id})`,
      );
    } else {
      const data: {
        planId?: string;
        status?: SubscriptionStatus;
        billingCycle?: BillingCycle;
        currentPeriodStart?: Date;
        currentPeriodEnd?: Date;
        startDate?: Date;
        endDate?: Date;
        stripeSubscriptionId?: string;
        cancelAtPeriodEnd?: boolean;
      } = {};

      if (existing.planId !== plan.id) data.planId = plan.id;
      if (existing.status !== SubscriptionStatus.ACTIVE) {
        data.status = SubscriptionStatus.ACTIVE;
      }
      if (existing.billingCycle !== BillingCycle.MONTHLY) {
        data.billingCycle = BillingCycle.MONTHLY;
      }
      if (!existing.currentPeriodEnd || existing.currentPeriodEnd < now) {
        data.currentPeriodStart = now;
        data.currentPeriodEnd = futureEnd;
        data.endDate = futureEnd;
      }
      if (!stripeOk) data.stripeSubscriptionId = LEGACY_BILLING_ID;
      if (existing.cancelAtPeriodEnd) data.cancelAtPeriodEnd = false;

      if (Object.keys(data).length === 0) {
        console.log(
          `Already on ${existing.plan.code} (${existing.status}) — nothing to change for ${email}`,
        );
      } else {
        const updated = await prisma.subscription.update({
          where: { id: existing.id },
          data,
          include: { plan: { select: { code: true, name: true } } },
        });
        console.log(
          `Updated ${email} -> plan=${updated.plan.code}, ` +
            `status=${updated.status}, cycle=${updated.billingCycle}, ` +
            `periodEnd=${updated.currentPeriodEnd.toISOString()}, ` +
            `stripeId=${updated.stripeSubscriptionId} ` +
            `[${Object.keys(data).join(',')}]`,
        );
      }
    }

    // Final verification snapshot.
    const final = await prisma.subscription.findUnique({
      where: { clientId: user.clientId },
      include: { plan: { select: { code: true, name: true } } },
    });
    console.log('\nFinal state:');
    console.log({
      user: `${user.firstName ?? ''} ${user.lastName ?? ''} <${email}>`.trim(),
      tenantId: user.clientId,
      plan: final?.plan.code,
      planName: final?.plan.name,
      status: final?.status,
      billingCycle: final?.billingCycle,
      currentPeriodEnd: final?.currentPeriodEnd,
      stripeSubscriptionId: final?.stripeSubscriptionId,
    });
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(async (err) => {
  console.error(err);
  process.exit(1);
});
