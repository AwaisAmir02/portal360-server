import 'dotenv/config';
import {
  BillingCycle,
  CrmEntityStatusV2,
  CrmEntityTypeV2,
  CrmLeadStatus,
  CrmOwnershipOwnerTypeV2,
  PrismaClient,
  SubscriptionStatus,
  TenantRoutingMode,
  UserRole,
} from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import * as bcrypt from 'bcrypt';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is required for seeding');
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

/**
 * Tenant owner you can sign in with — subscription on the chosen plan (default: `free`).
 * Env: SEED_DEMO_EMAIL, SEED_DEMO_PASSWORD, SEED_DEMO_PLAN_CODE
 */
async function seedDemoTenant() {
  const demoEmail = process.env.SEED_DEMO_EMAIL ?? 'demo@portal360.local';
  const demoPassword = process.env.SEED_DEMO_PASSWORD ?? 'Portal360Demo!';
  const planCode = process.env.SEED_DEMO_PLAN_CODE ?? 'free';

  const plan = await prisma.plan.findUnique({ where: { code: planCode } });
  if (!plan) {
    console.warn(`seed: plan "${planCode}" not found — skip demo tenant`);
    return;
  }

  const passwordHash = await bcrypt.hash(demoPassword, 12);
  const now = new Date();
  const end = new Date(now);
  end.setUTCMonth(end.getUTCMonth() + 1);

  const subStatus =
    plan.monthlyPrice === 0 && plan.priceCents === 0
      ? SubscriptionStatus.ACTIVE
      : SubscriptionStatus.TRIALING;

  const existing = await prisma.user.findUnique({
    where: { email: demoEmail },
    include: { ownedClient: { include: { subscription: true } } },
  });

  if (existing) {
    if (existing.role !== UserRole.USER || !existing.ownedClient) {
      console.warn(
        `seed: ${demoEmail} already exists but is not a USER tenant owner — skip demo update`,
      );
      return;
    }
    await prisma.subscription.update({
      where: { clientId: existing.ownedClient.id },
      data: {
        planId: plan.id,
        status: subStatus,
        billingCycle: BillingCycle.MONTHLY,
        startDate: now,
        endDate: end,
        currentPeriodStart: now,
        currentPeriodEnd: end,
      },
    });
    await prisma.user.update({
      where: { id: existing.id },
      data: { passwordHash },
    });
    console.log(
      `Demo tenant refreshed: ${demoEmail} → plan "${planCode}" (${subStatus})`,
    );
    return;
  }

  await prisma.$transaction(async (tx) => {
    const owner = await tx.user.create({
      data: {
        email: demoEmail,
        passwordHash,
        role: UserRole.USER,
        firstName: 'Demo',
        lastName: 'Owner',
        profileCompleted: true,
      },
    });
    const client = await tx.client.create({
      data: {
        name: 'Demo Workspace',
        slug: 'demo-workspace',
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
        billingCycle: BillingCycle.MONTHLY,
        status: subStatus,
        startDate: now,
        endDate: end,
        currentPeriodStart: now,
        currentPeriodEnd: end,
      },
    });
  });

  console.log(
    `Demo tenant created: ${demoEmail} / password: SEED_DEMO_PASSWORD or default "Portal360Demo!" / plan: ${planCode} (${subStatus})`,
  );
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

async function seedDemoCrmData() {
  const demoEmail = process.env.SEED_DEMO_EMAIL ?? 'demo@portal360.local';
  const demoUser = await prisma.user.findUnique({
    where: { email: demoEmail },
    include: { ownedClient: true },
  });
  if (!demoUser?.ownedClient) {
    console.warn('seed: demo owner/client missing — skip CRM demo data');
    return;
  }
  const clientId = demoUser.ownedClient.id;
  const createdById = demoUser.id;

  const v2TableRows = await prisma.$queryRaw<Array<{ exists: boolean }>>`
    SELECT EXISTS (
      SELECT 1
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'CrmEntityV2'
    ) as "exists"
  `;
  const hasCrmV2Tables = Boolean(v2TableRows?.[0]?.exists);

  // Reset demo tenant CRM v1 data first.
  await prisma.$transaction([
    prisma.crmContact.deleteMany({ where: { clientId } }),
    prisma.crmLead.deleteMany({ where: { clientId } }),
  ]);

  if (hasCrmV2Tables) {
    await prisma.$transaction([
      prisma.crmOwnershipV2.deleteMany({ where: { clientId } }),
      prisma.crmContactV2.deleteMany({ where: { clientId } }),
      prisma.crmEntityV2.deleteMany({ where: { clientId } }),
    ]);
  } else {
    console.warn('seed: CRM v2 tables not found, skipping entity/contact v2 seed');
  }

  const entitySeeds = [
    'Acme Advisory Pty Ltd',
    'BlueRock Finance Pty Ltd',
    'Harbor Tax Group',
    'Summit Holdings Trust',
    'Northlane Consulting',
    'Vertex Capital Pty Ltd',
    'Riverview Trading',
    'Prime Ledger Co',
    'Orchid Advisory Trust',
    'Silverline Operations',
    'Atlas Group Pty Ltd',
    'Nova Business Services',
  ];

  const createdEntities: Array<{ id: string; entityName: string }> = [];
  let createdContactsCount = 0;
  if (hasCrmV2Tables) {
    for (let i = 0; i < entitySeeds.length; i += 1) {
      const name = entitySeeds[i];
      const row = await prisma.crmEntityV2.create({
        data: {
          clientId,
          tenantId: clientId,
          createdById,
          entityName: name,
          tradingName: `${name.split(' ')[0]} Trading`,
          entityType:
            i % 3 === 0
              ? CrmEntityTypeV2.COMPANY
              : i % 3 === 1
                ? CrmEntityTypeV2.INDIVIDUAL
                : CrmEntityTypeV2.TRUST,
          companyCategory: 'Pty Ltd',
          email: `entity${i + 1}@portal360.demo`,
          phone: `+61410000${String(i + 10).padStart(2, '0')}`,
          currency: 'AUD',
          status: i % 4 === 0 ? CrmEntityStatusV2.INACTIVE : CrmEntityStatusV2.ACTIVE,
          abn: `12${String(345678901 + i).padStart(9, '0')}`.slice(0, 11),
          acn: String(123456780 + i),
          street: `${10 + i} George St`,
          suburb: 'Sydney',
          state: 'NSW',
          postcode: '2000',
          country: 'Australia',
        },
      });
      createdEntities.push({ id: row.id, entityName: row.entityName });
    }

    // Basic parent hierarchy for tree view.
    for (let i = 3; i < createdEntities.length; i += 1) {
      await prisma.crmEntityV2.update({
        where: { id: createdEntities[i].id },
        data: { parentEntityId: createdEntities[Math.floor(i / 3)].id },
      });
    }

    for (let i = 0; i < createdEntities.length; i += 1) {
      const entity = createdEntities[i];
      await prisma.crmContactV2.create({
        data: {
          clientId,
          entityId: entity.id,
          createdById,
          firstName: `Contact${i + 1}`,
          lastName: 'Manager',
          email: `contact${i + 1}@portal360.demo`,
          phone: `+61420000${String(i + 10).padStart(2, '0')}`,
          role: i % 2 === 0 ? 'Director' : 'Accountant',
          isPrimaryContact: true,
        },
      });
      createdContactsCount += 1;
    }

    // Ownership links for hierarchy/manager stats.
    for (let i = 1; i < createdEntities.length; i += 1) {
      await prisma.crmOwnershipV2.create({
        data: {
          clientId,
          entityId: createdEntities[i].id,
          ownerType: CrmOwnershipOwnerTypeV2.ENTITY,
          ownerEntityId: createdEntities[Math.max(0, i - 1)].id,
          ownershipPercentage: 25 + (i % 3) * 10,
          shareClass: 'Ordinary',
        },
      });
    }
  }

  const leadStatuses: CrmLeadStatus[] = [
    CrmLeadStatus.NEW,
    CrmLeadStatus.CONTACTED,
    CrmLeadStatus.QUALIFIED,
    CrmLeadStatus.PROPOSAL,
    CrmLeadStatus.NEGOTIATION,
    CrmLeadStatus.CLOSED_WON,
    CrmLeadStatus.CLOSED_LOST,
  ];

  for (let i = 0; i < 15; i += 1) {
    const status = leadStatuses[i % leadStatuses.length];
    const companyRef =
      createdEntities.length > 0
        ? createdEntities[i % createdEntities.length].entityName
        : entitySeeds[i % entitySeeds.length];
    const lead = await prisma.crmLead.create({
      data: {
        clientId,
        title: `Lead Opportunity ${i + 1}`,
        status,
        boardPosition: i,
        firstName: `Lead${i + 1}`,
        lastName: 'Prospect',
        email: `lead${i + 1}@portal360.demo`,
        phone: `+61430000${String(i + 10).padStart(2, '0')}`,
        companyName: companyRef,
        source: i % 2 === 0 ? 'Referral' : 'Website',
        industry: i % 2 === 0 ? 'Accounting' : 'Retail',
        notes: 'Auto-seeded demo lead for CRM UI review.',
      },
    });

    await prisma.crmContact.create({
      data: {
        clientId,
        crmLeadId: lead.id,
        firstName: `Lead${i + 1}`,
        lastName: 'Contact',
        email: `leadcontact${i + 1}@portal360.demo`,
        phone: `+61450000${String(i + 10).padStart(2, '0')}`,
        companyName: companyRef,
      },
    });
  }

  console.log(
    `Demo CRM seeded for ${demoEmail}: ${createdEntities.length} entities, ${createdContactsCount} contacts, 15 leads.`,
  );
}

async function main() {
  const plans = [
    {
      code: 'free',
      name: 'Free',
      description: 'Free Plan',
      monthlyPrice: 0,
      annualPrice: 0,
      launchPriceMonthly: 0,
      launchPriceAnnual: 0,
      discountPercentage: 0,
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
    {
      code: 'starter',
      name: 'Starter',
      description: 'Starter Plan',
      monthlyPrice: 29,
      annualPrice: 290,
      launchPriceMonthly: 29,
      launchPriceAnnual: 290,
      discountPercentage: 17,
      limits: {
        users: '1-25',
        clients: 'Unlimited',
        clientsWithPortalAccess: 25,
        contacts: 1000,
        tasks: 10000,
        mailboxes: 1,
        workspaces: 3,
        worksheets: '5 per workspace',
        storage: '5GB',
        aiCredits: 5000,
        xeroFiles: 5,
        myobFiles: 5,
        quickbooksFiles: 5,
      },
      featuresJson: {
        CRM: true,
        TaskWorkflowManagement: true,
        ConsolidatedReporting: true,
        EntityManager: true,
        MobileAppClientPortal: true,
        FileCentre: true,
        Signatures: 'Coming Soon',
        Integrations: 'All',
      },
    },
    {
      code: 'professional',
      name: 'Professional',
      description: 'Professional Plan',
      monthlyPrice: 49,
      annualPrice: 490,
      launchPriceMonthly: 49,
      launchPriceAnnual: 490,
      discountPercentage: 17,
      limits: {
        users: 'Unlimited',
        clients: 'Unlimited',
        clientsWithPortalAccess: 100,
        contacts: 2000,
        tasks: 50000,
        mailboxes: 2,
        workspaces: 'Unlimited',
        worksheets: 'Unlimited',
        storage: '15GB',
        aiCredits: 15000,
        xeroFiles: 25,
        myobFiles: 25,
        quickbooksFiles: 25,
      },
      featuresJson: {
        CRM: true,
        TaskWorkflowManagement: true,
        ConsolidatedReporting: true,
        EntityManager: true,
        MobileAppClientPortal: true,
        FileCentre: true,
        Signatures: 'Coming Soon',
        Integrations: 'All',
      },
    },
    {
      code: 'advanced',
      name: 'Advanced',
      description: 'Advanced Plan',
      monthlyPrice: 99,
      annualPrice: 760,
      launchPriceMonthly: 99,
      launchPriceAnnual: 760,
      discountPercentage: 36,
      limits: {
        users: 'Unlimited',
        clients: 'Unlimited',
        clientsWithPortalAccess: 500,
        contacts: 3000,
        tasks: 100000,
        mailboxes: 'Unlimited',
        workspaces: 'Unlimited',
        worksheets: 'Unlimited',
        storage: '20GB',
        aiCredits: 30000,
        xeroFiles: 50,
        myobFiles: 50,
        quickbooksFiles: 50,
      },
      featuresJson: {
        CRM: true,
        TaskWorkflowManagement: true,
        ConsolidatedReporting: true,
        EntityManager: true,
        MobileAppClientPortal: true,
        FileCentre: true,
        Signatures: 'Coming Soon',
        Integrations: 'All',
      },
    },
  ] as const;

  for (const p of plans) {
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
        priceCents: p.monthlyPrice,
        billingInterval: 'monthly',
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
        priceCents: p.monthlyPrice,
        limits: p.limits as any,
        featuresJson: p.featuresJson as any,
      },
    });
  }

  const addOns = [
    {
      name: 'Additional Clients',
      price: 10,
      unit: 'per 25 clients',
      description: '$10 per 25 additional clients',
    },
    {
      name: 'Additional Contacts',
      price: 10,
      unit: 'per 250 contacts',
      description: '$10 per 250 additional contacts',
    },
    {
      name: 'Mailboxes',
      price: 10,
      unit: 'per mailbox',
      description: '$10 per mailbox',
    },
    {
      name: 'Storage',
      price: 25,
      unit: 'per 50GB',
      description: '$25 per 50GB extra storage',
    },
    {
      name: 'AI Credits',
      price: 5,
      unit: 'per 1000 credits',
      description: '$5 per 1000 AI credits',
    },
    {
      name: 'Xero Files',
      price: 15,
      unit: 'per 5 files',
      description: '$15 per 5 Xero files',
    },
    {
      name: 'MYOB Files',
      price: 15,
      unit: 'per 5 files',
      description: '$15 per 5 MYOB files',
    },
    {
      name: 'QuickBooks Files',
      price: 15,
      unit: 'per 5 files',
      description: '$15 per 5 QuickBooks files',
    },
    {
      name: 'Additional Users',
      price: 500,
      unit: 'per user',
      description: '$500 per additional user seat',
    },
  ] as const;
  for (const addon of addOns) {
    await prisma.addOn.upsert({
      where: { name: addon.name },
      create: {
        ...addon,
        code: addon.name.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
        isActive: true,
      },
      update: {
        ...addon,
        code: addon.name.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
        isActive: true,
      },
    });
  }

  const adminEmail = process.env.SEED_ADMIN_EMAIL ?? 'admin@portal360.local';
  const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? 'ChangeMeAdminPortal360!';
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
    update: {},
  });

  await seedDemoTenant();
  await seedDemoCrmData();
  await ensureTenantDeployments();

  console.log('Seed complete: plans, add-ons, platform admin, demo tenant, and CRM demo data.');
  console.log(`Admin login: ${adminEmail} (password from SEED_ADMIN_PASSWORD or default in seed source)`);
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
