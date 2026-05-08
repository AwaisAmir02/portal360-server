import { PrismaClient } from '@prisma/client';
import * as dotenv from 'dotenv';

// Load environment variables
dotenv.config();

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Seeding CRM entities...');

  // Get the first client to associate entities with
  const client = await prisma.client.findFirst();

  if (!client) {
    console.error('❌ No active client found. Please create a client first.');
    return;
  }

  console.log(`✅ Found client: ${client.name} (${client.id})`);

  // Get a user to set as creator
  const user = await prisma.user.findFirst({
    where: {
      clientId: client.id,
    },
  });

  if (!user) {
    console.error('❌ No user found for this client.');
    return;
  }

  // Create test entities
  const entities = [
    {
      entityName: 'Jennifer Copeland',
      entityType: 'INDIVIDUAL' as const,
      email: 'jennifer.copeland@example.com',
      status: 'ACTIVE' as const,
    },
    {
      entityName: 'Lillian Ferrell',
      entityType: 'INDIVIDUAL' as const,
      email: 'lillian.ferrell@example.com',
      status: 'ACTIVE' as const,
    },
    {
      entityName: 'ABC Pty Ltd',
      entityType: 'COMPANY' as const,
      email: 'contact@abcptyltd.com.au',
      status: 'ACTIVE' as const,
    },
  ];

  for (const entityData of entities) {
    try {
      const entity = await prisma.crmEntityV2.create({
        data: {
          ...entityData,
          clientId: client.id,
          createdById: user.id,
          companyCategory: entityData.entityType === 'COMPANY' ? 'Private' : 'Individual',
        },
      });
      console.log(`✅ Created entity: ${entity.entityName} (${entity.id})`);
    } catch (error: any) {
      console.error(`❌ Failed to create ${entityData.entityName}:`, error.message);
    }
  }

  console.log('🎉 Seeding complete!');
}

main()
  .catch((e) => {
    console.error('❌ Seeding failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
