/**
 * Activate the subscription for every tenant whose user email is in the
 * provided list. Used to mirror the live Stripe customer list into the
 * portal so Overdue/Past_due/Expired tenants can sign in cleanly.
 *
 * - Resolves tenant via user.email -> user.clientId.
 * - status -> ACTIVE
 * - currentPeriodEnd extended +1y if in the past.
 * - stripeSubscriptionId -> "legacy:migrated" if currently null.
 *
 * Usage:
 *   npx ts-node --compiler-options '{"module":"CommonJS"}' \
 *     scripts/activate-subscriptions-by-emails.ts
 */
import 'dotenv/config';
import { SubscriptionStatus } from '@prisma/client';
import { createMigratePrisma } from './mongo-migrate/lib/prisma-client';

const LEGACY_BILLING_ID = 'legacy:migrated';
const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;

const EMAILS = [
  'brian.kim+ecotest@xero.com',
  'pamela@amaka.com',
  'martin@kinadvisory.com',
  'iteluguorg2@gmail.com',
  'monuk@tussledigital.com',
  'sidney@lucentadvisorygroup.com.au',
  'gfarlanga@asf.net.au',
  'clientsupport@nritaxation.com.au',
  'denisem@jimsbookkeeping.com.au',
  'taran@taxdoc.com.au',
  'admin@djtaxation.com.au',
  'info@logosbookkeeping.com.au',
  'jaime@bassmart.com.au',
  'paul.li@live.com.au',
  'parth@portal360.app',
  'cindyp@jimsbookkeeping.com.au',
  'anna@jimsbookkeeping.com.au',
];

async function main() {
  const prisma = createMigratePrisma();
  const now = new Date();
  const futureEnd = new Date(now.getTime() + ONE_YEAR_MS);

  let activated = 0;
  let alreadyOk = 0;
  const missing: string[] = [];
  const noTenant: string[] = [];
  const noSub: string[] = [];

  for (const rawEmail of EMAILS) {
    const email = rawEmail.trim().toLowerCase();

    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, clientId: true },
    });

    if (!user) {
      missing.push(email);
      continue;
    }
    if (!user.clientId) {
      noTenant.push(email);
      continue;
    }

    const sub = await prisma.subscription.findUnique({
      where: { clientId: user.clientId },
      include: {
        client: { select: { slug: true, name: true } },
        plan: { select: { code: true } },
      },
    });

    if (!sub) {
      noSub.push(email);
      continue;
    }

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

    const slug = sub.client.slug;
    const plan = sub.plan.code;

    if (Object.keys(data).length === 0) {
      alreadyOk++;
      console.log(`  ${email.padEnd(40)} -> ${slug} (${plan}) already ACTIVE`);
      continue;
    }

    await prisma.subscription.update({ where: { id: sub.id }, data });
    activated++;
    console.log(
      `\u2713 ${email.padEnd(40)} -> ${slug} (${plan}) ACTIVE [${Object.keys(data).join(',')}]`,
    );
  }

  console.log(
    `\nActivated: ${activated}\nAlready OK: ${alreadyOk}\nNo user in DB: ${missing.length}${missing.length ? '\n  ' + missing.join('\n  ') : ''}\nNo tenant linked: ${noTenant.length}${noTenant.length ? '\n  ' + noTenant.join('\n  ') : ''}\nNo subscription on tenant: ${noSub.length}${noSub.length ? '\n  ' + noSub.join('\n  ') : ''}`,
  );
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  process.exit(1);
});
