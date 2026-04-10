import { AsyncLocalStorage } from 'async_hooks';
import { Injectable } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';

export type TenantAlsStore = {
  clientId: string;
  prisma: PrismaClient;
};

/**
 * Request / job scoped tenant database context. Used by {@link PrismaClientManager} routing proxy
 * and by the shared-DB Prisma extension for automatic `clientId` injection.
 */
@Injectable()
export class TenantContextService {
  private readonly als = new AsyncLocalStorage<TenantAlsStore>();

  getStore(): TenantAlsStore | undefined {
    return this.als.getStore();
  }

  getCurrentClientId(): string | undefined {
    return this.als.getStore()?.clientId;
  }

  run<T>(store: TenantAlsStore, fn: () => T): T {
    return this.als.run(store, fn);
  }

  /** AsyncLocalStorage propagates through `await` in Node 16+. */
  runAsync<T>(store: TenantAlsStore, fn: () => Promise<T>): Promise<T> {
    return this.als.run(store, fn);
  }
}
