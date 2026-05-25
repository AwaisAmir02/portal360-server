/**
 * Re-sync SaaS subscriptions + workspace billing items from legacy Mongo tenant DBs.
 * Uses `_MongoMigrationMap` (entityType `client`) for tenant → Postgres client mapping.
 */
import 'dotenv/config';
import type { Document } from 'mongodb';
import { MongoClient, ObjectId } from 'mongodb';
import { Prisma, PrismaClient } from '@prisma/client';
import { loadConfig, SYSTEM_DBS } from './mongo-migrate/lib/config';
import { IdMap } from './mongo-migrate/lib/id-map';
import {
  billingCycleFromPeriod,
  mapPlanCode,
  mapSubscriptionStatus,
} from './mongo-migrate/lib/mappers';
import { createMigratePrisma } from './mongo-migrate/lib/prisma-client';

function pickDate(v: unknown): Date | undefined {
  if (!v) return undefined;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function oid(v: unknown): string {
  if (!v) return '';
  if (v instanceof ObjectId) return v.toString();
  return String(v);
}

type TenantRow = { legacyDb: string; clientId: string };

async function loadTenantClients(prisma: PrismaClient): Promise<TenantRow[]> {
  const rows = await prisma.$queryRaw<TenantRow[]>`
    SELECT "legacyDb", "prismaId" AS "clientId"
    FROM "_MongoMigrationMap"
    WHERE "entityType" = 'client'
    ORDER BY "legacyDb"
  `;
  return rows;
}

async function syncSubscription(
  prisma: PrismaClient,
  clientId: string,
  sub: Document,
  plans: Map<string, string>,
) {
  const planDetails = sub.planDetails as Document | undefined;
  const planCode = mapPlanCode(
    planDetails?.name as string | undefined,
    planDetails?.period as string | undefined,
  );
  const planId = plans.get(planCode);
  if (!planId) {
    console.warn(`  plan not found: ${planCode}`);
    return false;
  }

  const end =
    pickDate(sub.currentPeriodEnd) ||
    pickDate(sub.trialEndsAt) ||
    new Date(Date.now() + 30 * 86400000);
  const start = pickDate(sub.createdAt) || new Date();
  const period = planDetails?.period as string | undefined;

  const status = mapSubscriptionStatus(sub.status as string | undefined);
  const legacyActive =
    status === 'ACTIVE' ||
    status === 'TRIALING' ||
    status === 'PAST_DUE';
  const stripeId = sub.stripeSubscriptionId
    ? String(sub.stripeSubscriptionId)
    : legacyActive
      ? 'legacy:migrated'
      : null;

  await prisma.subscription.upsert({
    where: { clientId },
    create: {
      clientId,
      planId,
      status,
      billingCycle: billingCycleFromPeriod(period),
      stripeSubscriptionId: stripeId,
      startDate: start,
      endDate: end,
      currentPeriodStart: start,
      currentPeriodEnd: end,
    },
    update: {
      planId,
      status,
      billingCycle: billingCycleFromPeriod(period),
      stripeSubscriptionId: stripeId,
      endDate: end,
      currentPeriodEnd: end,
    },
  });
  return true;
}

async function syncBillingItems(
  prisma: PrismaClient,
  db: ReturnType<MongoClient['db']>,
  legacyDb: string,
  clientId: string,
) {
  const idMap = new IdMap(prisma, legacyDb);
  await idMap.init();

  const items = await db.collection('billingitems').find({}).toArray();
  let created = 0;
  let updated = 0;

  for (const item of items) {
    const legacyId = oid(item._id);
    const sales = (item.salesDetails || {}) as Document;
    const unitPrice = Number(sales.unitPrice ?? 0);
    const data = {
      clientId,
      name: String(item.name || item.code || 'Item'),
      description: item.description ? String(item.description) : null,
      unitPrice: new Prisma.Decimal(unitPrice),
      accountCode: sales.accountCode ? String(sales.accountCode) : null,
      taxType: sales.taxType ? String(sales.taxType) : 'OUTPUT',
      isActive: item.isActive !== false,
      createdAt: pickDate(item.createdAt) || new Date(),
    };

    const existingId = idMap.get('billing_item', legacyId);
    if (existingId) {
      await prisma.billingItem.update({
        where: { id: existingId },
        data: {
          name: data.name,
          description: data.description,
          unitPrice: data.unitPrice,
          accountCode: data.accountCode,
          taxType: data.taxType,
          isActive: data.isActive,
        },
      });
      updated++;
      continue;
    }

    const row = await prisma.billingItem.create({ data });
    await idMap.set('billing_item', legacyId, row.id);
    created++;
  }

  return { created, updated, total: items.length };
}

async function main() {
  const config = loadConfig();
  const prisma = createMigratePrisma();
  const mongo = new MongoClient(config.mongoUri);

  await mongo.connect();

  const planRows = await prisma.plan.findMany({ select: { id: true, code: true } });
  const plans = new Map(planRows.map((p) => [p.code, p.id]));

  let tenants = await loadTenantClients(prisma);
  if (config.tenantFilter) {
    tenants = tenants.filter((t) => t.legacyDb === config.tenantFilter);
  }

  if (!tenants.length) {
    const { databases } = await mongo.db().admin().listDatabases();
    const names = databases
      .map((d) => d.name)
      .filter((n) => !SYSTEM_DBS.has(n))
      .filter((n) => !config.tenantFilter || n === config.tenantFilter);

    for (const legacyDb of names) {
      const slug = `legacy-${legacyDb.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)}`;
      const client = await prisma.client.findUnique({ where: { slug } });
      if (client) tenants.push({ legacyDb, clientId: client.id });
    }
  }

  console.log(`\nSync subscriptions + billing items for ${tenants.length} tenant(s)\n`);

  const summary: Array<{
    legacyDb: string;
    subscription?: string;
    billingItems?: number;
  }> = [];

  for (const { legacyDb, clientId } of tenants) {
    process.stdout.write(`→ ${legacyDb} ... `);
    const db = mongo.db(legacyDb);
    const sub = await db.collection('subscriptions').findOne({});

    let subPlan: string | undefined;
    if (sub && !config.dryRun) {
      const planDetails = sub.planDetails as Document | undefined;
      subPlan = mapPlanCode(
        planDetails?.name as string | undefined,
        planDetails?.period as string | undefined,
      );
      await syncSubscription(prisma, clientId, sub, plans);
    }

    let billingTotal = 0;
    if (!config.dryRun) {
      const billing = await syncBillingItems(prisma, db, legacyDb, clientId);
      billingTotal = billing.total;
    } else {
      billingTotal = await db.collection('billingitems').countDocuments();
    }

    summary.push({
      legacyDb,
      subscription: subPlan || (sub ? 'mapped' : 'none'),
      billingItems: billingTotal,
    });
    console.log(
      subPlan ? `plan=${subPlan} billing=${billingTotal}` : `no-sub billing=${billingTotal}`,
    );
  }

  const portal = await prisma.client.findUnique({
    where: { slug: 'legacy-69a7d040819cfb58eeafea04-portal360-app' },
    include: {
      subscription: { include: { plan: { select: { code: true, name: true } } } },
    },
  });
  const superadmin = await prisma.user.findUnique({
    where: { email: 'superadmin@portal360.app' },
    select: { email: true, clientId: true, client: { select: { slug: true, name: true } } },
  });

  console.log('\nPortal 360 subscription:', {
    plan: portal?.subscription?.plan?.code,
    status: portal?.subscription?.status,
    billingItems: portal
      ? await prisma.billingItem.count({ where: { clientId: portal.id } })
      : 0,
  });
  console.log('superadmin@portal360.app workspace:', superadmin?.client?.slug);

  console.log('\nSummary:', JSON.stringify(summary, null, 2));

  await mongo.close();
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
