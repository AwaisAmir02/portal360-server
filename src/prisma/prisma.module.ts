import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { TenantModule } from '../tenant/tenant.module';
import { TenantPrismaInterceptor } from '../tenant/tenant-prisma.interceptor';
import { PrismaClientManager } from './prisma-client.manager';
import { PrismaService } from './prisma.service';

@Global()
@Module({
  imports: [TenantModule],
  providers: [
    PrismaClientManager,
    TenantPrismaInterceptor,
    { provide: APP_INTERCEPTOR, useClass: TenantPrismaInterceptor },
    {
      provide: PrismaService,
      useFactory: (manager: PrismaClientManager) =>
        manager.createRoutingProxy(),
      inject: [PrismaClientManager],
    },
  ],
  exports: [PrismaService, PrismaClientManager],
})
export class PrismaModule {}
