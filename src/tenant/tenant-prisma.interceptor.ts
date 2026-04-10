import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { from, switchMap } from 'rxjs';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { PrismaClientManager } from '../prisma/prisma-client.manager';
import { TenantContextService } from './tenant-context.service';

/**
 * After JWT auth, binds `clientId` + resolved `PrismaClient` (shared scoped or dedicated) to ALS
 * for the lifetime of the HTTP request.
 */
@Injectable()
export class TenantPrismaInterceptor implements NestInterceptor {
  constructor(
    private readonly manager: PrismaClientManager,
    private readonly tenantCtx: TenantContextService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    if (context.getType() !== 'http') {
      return next.handle();
    }
    const req = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    const clientId = req.user?.clientId;
    if (!clientId) {
      return next.handle();
    }

    return from(this.manager.resolvePrismaForClient(clientId)).pipe(
      switchMap((prisma) =>
        this.tenantCtx.run({ clientId, prisma }, () => next.handle()),
      ),
    );
  }
}
