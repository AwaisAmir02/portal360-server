import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TenantContextService } from '../tenant/tenant-context.service';
import { createSharedTenantScopeExtension } from './extensions/shared-tenant-scope.extension';

/** LRU cap for dedicated-tenant PrismaClient instances (connection safety). */
const MAX_DEDICATED_PRISMA_CLIENTS = Number(
  process.env.TENANT_DEDICATED_PRISMA_MAX ?? '200',
);

/**
 * Owns the shared (master) PrismaClient, optional per-URL dedicated clients, and the
 * shared-DB tenant scope extension. Routing metadata is always read from the master `DATABASE_URL`.
 */
@Injectable()
export class PrismaClientManager implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaClientManager.name);
  private sharedBase!: PrismaClient;
  private sharedScoped!: PrismaClient;
  private readonly dedicatedByUrl = new Map<string, PrismaClient>();
  private readonly lruUrls: string[] = [];

  constructor(
    private readonly config: ConfigService,
    private readonly tenantCtx: TenantContextService,
  ) {
    this.bootstrapSharedClients();
  }

  /** Raw master DB — use for `TenantDeployment` resolution only (never the tenant proxy). */
  getSharedBase(): PrismaClient {
    return this.sharedBase;
  }

  private bootstrapSharedClients(): void {
    const connectionString = this.config.getOrThrow<string>('database.url');
    this.sharedBase = new PrismaClient({
      adapter: new PrismaPg({ connectionString }),
    });
    this.sharedScoped = this.sharedBase.$extends(
      createSharedTenantScopeExtension(
        {
          getClientId: () => this.tenantCtx.getCurrentClientId(),
        },
        this.sharedBase,
      ),
    ) as unknown as PrismaClient;
  }

  /**
   * Resolves the Prisma client for tenant **data** operations:
   * - SHARED → scoped client (auto `clientId` via extension + ALS)
   * - DEDICATED → cached client for `dedicatedDatabaseUrl`
   */
  async resolvePrismaForClient(clientId: string): Promise<PrismaClient> {
    const row = await this.sharedBase.tenantDeployment.findUnique({
      where: { clientId },
    });
    if (
      !row ||
      row.routingMode === 'SHARED' ||
      !row.dedicatedDatabaseUrl?.trim()
    ) {
      return this.sharedScoped;
    }
    return this.getOrCreateDedicated(row.dedicatedDatabaseUrl.trim());
  }

  private getOrCreateDedicated(url: string): PrismaClient {
    const hit = this.dedicatedByUrl.get(url);
    if (hit) {
      this.touchLru(url);
      return hit;
    }
    while (this.dedicatedByUrl.size >= MAX_DEDICATED_PRISMA_CLIENTS && this.lruUrls.length) {
      const evictUrl = this.lruUrls.shift();
      if (!evictUrl) break;
      const client = this.dedicatedByUrl.get(evictUrl);
      this.dedicatedByUrl.delete(evictUrl);
      if (client) {
        void client.$disconnect().catch(() => undefined);
        this.logger.warn(
          `Evicted dedicated PrismaClient from cache (${evictUrl.slice(0, 24)}…)`,
        );
      }
    }
    const client = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url }),
    });
    this.dedicatedByUrl.set(url, client);
    this.lruUrls.push(url);
    return client;
  }

  private touchLru(url: string): void {
    const i = this.lruUrls.indexOf(url);
    if (i >= 0) {
      this.lruUrls.splice(i, 1);
    }
    this.lruUrls.push(url);
  }

  /**
   * HTTP entry: routes to ALS-bound tenant client when set, otherwise raw shared master
   * (ADMIN / public routes — no automatic `clientId` injection).
   */
  createRoutingProxy(): PrismaClient {
    const tenantCtx = this.tenantCtx;
    const sharedBase = this.sharedBase;
    const dedicatedByUrl = this.dedicatedByUrl;
    return new Proxy(sharedBase, {
      get(target, prop, receiver) {
        if (prop === '$connect') {
          return async () => {
            await target.$connect();
          };
        }
        if (prop === '$disconnect') {
          return async () => {
            await target.$disconnect().catch(() => undefined);
            for (const c of dedicatedByUrl.values()) {
              await c.$disconnect().catch(() => undefined);
            }
          };
        }
        if (prop === '$on') {
          return Reflect.get(target, prop, receiver);
        }
        const store = tenantCtx.getStore();
        const active = store?.prisma ?? target;
        const v = Reflect.get(active, prop, active);
        return typeof v === 'function' ? v.bind(active) : v;
      },
    }) as PrismaClient;
  }

  async onModuleInit(): Promise<void> {
    if (process.env.E2E_SKIP_DB === '1') {
      this.logger.log('Database: connect skipped (E2E_SKIP_DB=1)');
      return;
    }
    /** Non-blocking: do not await — keeps Nest bootstrap fast; Azure can open the HTTP port first. */
    const started = Date.now();
    void this.sharedBase
      .$connect()
      .then(() =>
        this.logger.log(
          `Prisma master database connected (${Date.now() - started}ms)`,
        ),
      )
      .catch((e: unknown) =>
        this.logger.error(
          `Prisma master connect failed (${Date.now() - started}ms): ${e instanceof Error ? e.message : String(e)}`,
        ),
      );
  }

  async onModuleDestroy(): Promise<void> {
    if (process.env.E2E_SKIP_DB === '1') {
      return;
    }
    await this.sharedBase?.$disconnect().catch(() => undefined);
    for (const c of this.dedicatedByUrl.values()) {
      await c.$disconnect().catch(() => undefined);
    }
    this.dedicatedByUrl.clear();
    this.lruUrls.length = 0;
    this.logger.log('Prisma clients disconnected');
  }
}
