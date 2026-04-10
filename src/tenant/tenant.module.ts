import { Global, Module } from '@nestjs/common';
import { RedisModule } from '../redis/redis.module';
import { DistributedLockService } from './distributed-lock.service';
import { TenantContextService } from './tenant-context.service';

/**
 * Global tenant context (ALS) + Redis-backed locks. Prisma routing lives in {@link PrismaModule}.
 */
@Global()
@Module({
  imports: [RedisModule],
  providers: [TenantContextService, DistributedLockService],
  exports: [TenantContextService, DistributedLockService],
})
export class TenantModule {}
