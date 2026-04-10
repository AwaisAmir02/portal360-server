import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

/**
 * DI token class; runtime value is a `PrismaClient` routing proxy from {@link PrismaModule}.
 * Nest `useFactory` supplies the proxy — this constructor is not used at runtime.
 */
export class PrismaService extends PrismaClient {
  constructor() {
    super({
      adapter: new PrismaPg({
        connectionString:
          process.env.DATABASE_URL ||
          'postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder',
      }),
    });
  }
}
