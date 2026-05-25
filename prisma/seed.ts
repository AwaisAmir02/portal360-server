import 'dotenv/config';
import {
  BillingCycle,
  PrismaClient,
  SubscriptionStatus,
  TenantRoutingMode,
  UserRole,
} from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import * as bcrypt from 'bcrypt';
import { CMS_PLAN_CATALOG } from './plan-catalog.seed-data';
import { CMS_ADDON_CATALOG } from './addon-catalog.seed-data';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is required for seeding');
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

/** Dev default for demo, admin, and other seeds unless env overrides. */
const DEFAULT_SEED_PASSWORD = 'Developer0312@';

/** Password for per-plan demo users (`demo1`, `demo2`, …) unless `SEED_PLAN_USERS_PASSWORD` is set. */
const PLAN_DEMO_USERS_PASSWORD = 'Dev0312@';

function subscriptionPeriodEnd(
  planBillingInterval: string | null | undefined,
  start: Date,
): Date {
  const end = new Date(start);
  if (planBillingInterval?.toLowerCase() === 'yearly') {
    end.setUTCFullYear(end.getUTCFullYear() + 1);
  } else {
    end.setUTCMonth(end.getUTCMonth() + 1);
  }
  return end;
}

/** Fixed demo tenants (email local-part → assigned plan). Password: Dev0312@ */
const PLAN_DEMO_ACCOUNTS = [
  { demoLabel: 'demo1', emailLocal: 'demo1-free', planCode: 'professional_monthly' },
  { demoLabel: 'demo2', emailLocal: 'demo2-discovery', planCode: 'discovery' },
  { demoLabel: 'demo3', emailLocal: 'demo3-starter_monthly', planCode: 'starter_monthly' },
  { demoLabel: 'demo4', emailLocal: 'demo4-professional_monthly', planCode: 'professional_monthly' },
  { demoLabel: 'demo5', emailLocal: 'demo5-advanced_monthly', planCode: 'advanced_monthly' },
  { demoLabel: 'demo6', emailLocal: 'demo6-starter_yearly', planCode: 'starter_yearly' },
  { demoLabel: 'demo7', emailLocal: 'demo7-professional_yearly', planCode: 'professional_yearly' },
  { demoLabel: 'demo8', emailLocal: 'demo8-advanced_yearly', planCode: 'advanced_yearly' },
] as const;

/**
 * Sandbox USER tenants for plan QA. Emails stay stable (`demo1-free@…`); subscriptions
 * are ACTIVE from today for one billing period (monthly +1 month, yearly +1 year).
 * Password: `SEED_PLAN_USERS_PASSWORD` or `Dev0312@`.
 */
async function seedPlanSandboxUsers() {
  const plainPassword =
    process.env.SEED_PLAN_USERS_PASSWORD?.trim() || PLAN_DEMO_USERS_PASSWORD;
  const domain = (
    process.env.SEED_PLAN_DEMO_EMAIL_DOMAIN?.trim() || 'portal360.demo'
  ).toLowerCase();

  const passwordHash = await bcrypt.hash(plainPassword, 12);
  const now = new Date();

  for (const account of PLAN_DEMO_ACCOUNTS) {
    const plan = await prisma.plan.findUnique({
      where: { code: account.planCode },
    });
    if (!plan) {
      console.warn(`seed: plan "${account.planCode}" missing — skip ${account.emailLocal}`);
      continue;
    }

    const email = `${account.emailLocal}@${domain}`;
    const isYearly = plan.billingInterval?.toLowerCase() === 'yearly';
    const billingCycle = isYearly ? BillingCycle.YEARLY : BillingCycle.MONTHLY;
    const end = subscriptionPeriodEnd(plan.billingInterval, now);
    const subStatus = SubscriptionStatus.ACTIVE;

    const slug = `tenant-${account.emailLocal.replace(/_/g, '-')}`;
    const workspaceName = `${plan.name} (sandbox)`;

    const existing = await prisma.user.findUnique({
      where: { email },
      include: { ownedClient: { include: { subscription: true } } },
    });

    if (existing) {
      if (existing.role !== UserRole.USER || !existing.ownedClient) {
        console.warn(
          `seed: ${email} exists but is not a tenant owner — skip`,
        );
        continue;
      }
      await prisma.subscription.update({
        where: { clientId: existing.ownedClient.id },
        data: {
          planId: plan.id,
          status: subStatus,
          billingCycle,
          startDate: now,
          endDate: end,
          currentPeriodStart: now,
          currentPeriodEnd: end,
          cancelAtPeriodEnd: false,
        },
      });
      await prisma.user.update({
        where: { id: existing.id },
        data: {
          passwordHash,
          firstName: account.demoLabel,
          lastName: plan.name.slice(0, 80),
          isActive: true,
          profileCompleted: true,
        },
      });
      console.log(
        `seed: refreshed ${email} → ${account.planCode} (ACTIVE until ${end.toISOString().slice(0, 10)})`,
      );
      continue;
    }

    await prisma.$transaction(async (tx) => {
      const owner = await tx.user.create({
        data: {
          email,
          passwordHash,
          role: UserRole.USER,
          firstName: account.demoLabel,
          lastName: plan.name.slice(0, 80),
          profileCompleted: true,
        },
      });
      const client = await tx.client.create({
        data: {
          name: workspaceName,
          slug,
          ownerId: owner.id,
        },
      });
      await tx.user.update({
        where: { id: owner.id },
        data: { clientId: client.id },
      });
      await tx.subscription.create({
        data: {
          clientId: client.id,
          planId: plan.id,
          billingCycle,
          status: subStatus,
          startDate: now,
          endDate: end,
          currentPeriodStart: now,
          currentPeriodEnd: end,
        },
      });
    });

    console.log(
      `seed: created ${email} / plan ${account.planCode} / slug ${slug}`,
    );
  }
}

/** Ensures every `Client` has a `TenantDeployment` row (SHARED by default). */
async function ensureTenantDeployments() {
  const clients = await prisma.client.findMany({ select: { id: true } });
  for (const c of clients) {
    await prisma.tenantDeployment.upsert({
      where: { clientId: c.id },
      create: {
        id: `td_${c.id}`,
        clientId: c.id,
        routingMode: TenantRoutingMode.SHARED,
      },
      update: {},
    });
  }
}

async function main() {
  const plans = [
    {
      code: 'free',
      name: 'Free',
      description: 'Free Plan (demo / internal)',
      monthlyPrice: 0,
      annualPrice: 0,
      launchPriceMonthly: 0,
      launchPriceAnnual: 0,
      discountPercentage: 0,
      billingInterval: 'monthly',
      limits: {
        users: '1-5',
        clients: 50,
        clientsWithPortalAccess: 5,
        contacts: 250,
        tasks: 2000,
        mailboxes: 0,
        workspaces: 1,
        worksheets: '5 per workspace',
        storage: '1GB',
        aiCredits: 0,
        xeroFiles: 1,
        myobFiles: 0,
        quickbooksFiles: 0,
      },
      featuresJson: {
        CRM: true,
        TaskWorkflowManagement: true,
        ConsolidatedReporting: false,
        EntityManager: true,
        MobileAppClientPortal: 'Limited',
        FileCentre: true,
        Signatures: 'Coming Soon',
        Integrations: 'Xero Only',
      },
    },
    ...CMS_PLAN_CATALOG,
  ] as const;

  for (const p of plans) {
    const billingInterval =
      'billingInterval' in p && p.billingInterval
        ? p.billingInterval
        : 'monthly';
    const priceCents =
      billingInterval === 'yearly' ? p.annualPrice : p.monthlyPrice;
    await prisma.plan.upsert({
      where: { code: p.code },
      create: {
        code: p.code,
        name: p.name,
        description: p.description,
        monthlyPrice: p.monthlyPrice,
        annualPrice: p.annualPrice,
        launchPriceMonthly: p.launchPriceMonthly,
        launchPriceAnnual: p.launchPriceAnnual,
        discountPercentage: p.discountPercentage,
        priceCents,
        billingInterval,
        limits: p.limits as any,
        featuresJson: p.featuresJson as any,
      },
      update: {
        name: p.name,
        description: p.description,
        monthlyPrice: p.monthlyPrice,
        annualPrice: p.annualPrice,
        launchPriceMonthly: p.launchPriceMonthly,
        launchPriceAnnual: p.launchPriceAnnual,
        discountPercentage: p.discountPercentage,
        priceCents,
        billingInterval,
        limits: p.limits as any,
        featuresJson: p.featuresJson as any,
      },
    });
  }

  for (const addon of CMS_ADDON_CATALOG) {
    await prisma.addOn.upsert({
      where: { code: addon.code },
      create: {
        code: addon.code,
        name: addon.name,
        description: addon.description,
        price: addon.price,
        unit: addon.unit,
        metadata: addon.metadata as any,
        isActive: true,
      },
      update: {
        name: addon.name,
        description: addon.description,
        price: addon.price,
        unit: addon.unit,
        metadata: addon.metadata as any,
        isActive: true,
      },
    });
  }

  const adminEmail = process.env.SEED_ADMIN_EMAIL ?? 'admin@portal360.local';
  const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? DEFAULT_SEED_PASSWORD;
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

  await seedPlanSandboxUsers();
  await ensureTenantDeployments();
  console.log(
    'Seed complete: catalog plans, add-ons, platform admin, plan demo users (demo1-free … demo8-advanced_yearly), tenant deployments.',
  );
  console.log(
    `Admin login: ${adminEmail} (password: SEED_ADMIN_PASSWORD or DEFAULT_SEED_PASSWORD in prisma/seed.ts)`,
  );
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
