import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

export function createMigratePrisma(): PrismaClient {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error('DATABASE_URL is required for mongo migration');
  }
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
}
