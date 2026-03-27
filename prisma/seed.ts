import 'dotenv/config';
import { PrismaClient, UserRole } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import * as bcrypt from 'bcrypt';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is required for seeding');
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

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

  console.log('Seed complete: plans, add-ons, and platform admin.');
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
