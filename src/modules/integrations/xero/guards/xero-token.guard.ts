import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { IntegrationProvider } from '@prisma/client';
import type { AuthenticatedUser } from '../../../../common/interfaces/authenticated-user.interface';
import { IntegrationsRepository } from '../../integrations.repository';
import { IntegrationTokenService } from '../../integration-token.service';

/**
 * Ensures the current user has a valid, non-expired Xero token.
 * Attaches the refreshed IntegrationConnection to `request.xeroConnection`.
 * Use @UseGuards(XeroTokenGuard) on routes that call the Xero API.
 */
@Injectable()
export class XeroTokenGuard implements CanActivate {
  constructor(
    private readonly repo: IntegrationsRepository,
    private readonly tokens: IntegrationTokenService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const request = ctx.switchToHttp().getRequest<{ user: AuthenticatedUser; xeroConnection?: unknown }>();
    const user = request.user;

    if (!user?.clientId) {
      throw new UnauthorizedException('Client owner context required');
    }

    const conn = await this.repo.findConnectionByClientProvider(
      user.clientId,
      IntegrationProvider.XERO,
    );

    if (!conn) {
      throw new UnauthorizedException(
        JSON.stringify({ success: false, message: 'Xero not connected', requiresConnect: true }),
      );
    }

    if (conn.status === 'needs_reauth' || conn.status === 'disconnected') {
      throw new UnauthorizedException(
        JSON.stringify({ success: false, message: 'Xero re-authentication required', requiresConnect: true }),
      );
    }

    // Refresh if expiring within 60 seconds
    const expiresAt = conn.tokenExpiresAt?.getTime() ?? 0;
    if (expiresAt - Date.now() < 60_000) {
      try {
        await this.tokens.ensureXeroAccessToken(conn);
      } catch {
        throw new UnauthorizedException(
          JSON.stringify({ success: false, message: 'Xero authentication session expired. Please reconnect.', requiresConnect: true }),
        );
      }
    }

    request.xeroConnection = conn;
    return true;
  }
}
