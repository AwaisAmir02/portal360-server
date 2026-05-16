import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { XeroIntegrationService } from '../integrations/xero/xero-integration.service';
import { accountExistsMessage } from './auth-signup-provider';
import { AuthService } from './auth.service';
import { AuthXeroOAuthService } from './auth-xero-oauth.service';
import {
  AuthXeroOAuthStateService,
  type AuthXeroOAuthStatePayload,
} from './auth-xero-oauth-state.service';

export type XeroAuthorizeQuery = {
  mode?: string;
  next?: string;
  planId?: string;
  clientName?: string;
};

@Injectable()
export class AuthXeroService {
  private readonly logger = new Logger(AuthXeroService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly auth: AuthService,
    private readonly xeroOAuth: AuthXeroOAuthService,
    private readonly oauthState: AuthXeroOAuthStateService,
    private readonly xeroIntegration: XeroIntegrationService,
  ) {}

  isXeroAuthEnabled(): boolean {
    return this.config.get<boolean>('auth.xeroAuthEnabled') !== false;
  }

  async buildAuthorizeResponse(query: XeroAuthorizeQuery) {
    if (!this.isXeroAuthEnabled()) {
      throw new ServiceUnavailableException(
        'Sign in with Xero is temporarily disabled',
      );
    }
    const mode = query.mode?.trim().toLowerCase() === 'signup' ? 'signup' : 'login';
    const nextPath = this.safeInternalPath(query.next);
    const planId = query.planId?.trim() || undefined;
    const clientName = query.clientName?.trim() || undefined;

    if (mode === 'signup' && !planId) {
      throw new BadRequestException('planId is required for Xero sign-up');
    }

    const { codeVerifier, codeChallenge } = this.xeroOAuth.generatePkce();
    const state = await this.oauthState.createState({
      codeVerifier,
      mode,
      nextPath,
      planId,
      clientName,
    });
    const url = this.xeroOAuth.buildAuthorizeUrl(state, codeChallenge);
    return { url, state };
  }

  /**
   * Completes OAuth and returns a one-time ticket id for the frontend callback page.
   */
  async completeOAuthCallback(
    code: string,
    state: string,
  ): Promise<{ ticket: string; nextPath?: string }> {
    if (!this.isXeroAuthEnabled()) {
      throw new ServiceUnavailableException(
        'Sign in with Xero is temporarily disabled',
      );
    }
    const payload = await this.oauthState.consumeState(state);
    if (!payload?.codeVerifier) {
      throw new BadRequestException('Invalid or expired Xero sign-in session');
    }

    const tokenData = await this.xeroOAuth.exchangeCodeForTokens(
      code,
      payload.codeVerifier,
    );
    const idToken = tokenData.id_token?.trim();
    if (!idToken) {
      throw new BadRequestException(
        'Xero did not return an identity token. Ensure openid scope is enabled for this app.',
      );
    }

    const identity = this.xeroOAuth.parseIdToken(idToken);
    const isSignup = payload.mode === 'signup';
    const workspaceName =
      payload.clientName?.trim() ||
      identity.fullName?.trim() ||
      [identity.firstName, identity.lastName].filter(Boolean).join(' ').trim() ||
      'My Workspace';

    const loginResult = await this.auth.loginOrRegisterWithXeroIdentity({
      email: identity.email,
      firstName: identity.firstName,
      lastName: identity.lastName,
      fullName: identity.fullName,
      planId: isSignup ? payload.planId : undefined,
      clientName: isSignup ? workspaceName : undefined,
    });

    if (loginResult.kind === 'account_exists_other') {
      const qs = new URLSearchParams({
        auth_error: 'account_exists',
        linked_provider: loginResult.provider,
        email: loginResult.email,
        message: accountExistsMessage(loginResult.provider),
      });
      const base = isSignup ? '/get-started' : '/sign-in';
      return { ticket: '', nextPath: `${base}?${qs.toString()}` };
    }

    if (loginResult.kind === 'signup_required') {
      const qs = new URLSearchParams({ from: 'xero', email: identity.email });
      if (payload.planId) qs.set('plan', payload.planId);
      return { ticket: '', nextPath: `/get-started?${qs.toString()}` };
    }

    if (loginResult.kind !== 'session') {
      throw new BadRequestException('Xero sign-in could not be completed');
    }

    await this.tryConnectXeroMarketplace({
      clientId: loginResult.clientId,
      userId: loginResult.userId,
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token,
      expiresIn: tokenData.expires_in,
    });

    const ticket = await this.oauthState.createSessionTicket({
      accessToken: loginResult.accessToken,
      refreshToken: loginResult.refreshToken,
      user: loginResult.user,
      isNewUser: loginResult.isNewUser,
    });

    if (isSignup && payload.planId) {
      const qs = new URLSearchParams({
        xero_signup: '1',
        plan: payload.planId,
        email: identity.email,
      });
      if (identity.firstName) qs.set('firstName', identity.firstName);
      if (identity.lastName) qs.set('lastName', identity.lastName);
      return { ticket, nextPath: `/get-started?${qs.toString()}` };
    }

    return {
      ticket,
      nextPath: payload.nextPath ?? '/dashboard',
    };
  }

  async redeemSessionTicket(ticket: string) {
    const session = await this.oauthState.consumeSessionTicket(ticket);
    if (!session) {
      throw new BadRequestException('Invalid or expired sign-in ticket');
    }
    if (
      !session.accessToken &&
      session.user &&
      typeof session.user === 'object' &&
      session.user !== null &&
      'needsSignup' in session.user
    ) {
      throw new BadRequestException(
        'Complete sign-up with a plan before using Xero for a new account',
      );
    }
    if (!session.accessToken) {
      throw new BadRequestException('Invalid sign-in session');
    }
    return session;
  }

  browserRedirectBase(): string {
    return (
      this.config.get<string>('auth.xeroAuth.browserRedirectBase')?.trim() ||
      this.config.get<string>('auth.appPublicUrl')?.trim() ||
      'http://localhost:3000'
    ).replace(/\/$/, '');
  }

  private safeInternalPath(raw?: string): string | undefined {
    const v = raw?.trim();
    if (!v || !v.startsWith('/') || v.startsWith('//')) return undefined;
    return v;
  }

  private async tryConnectXeroMarketplace(opts: {
    clientId: string | null;
    userId: string;
    accessToken: string;
    refreshToken?: string;
    expiresIn?: number;
  }): Promise<void> {
    if (!opts.clientId?.trim()) {
      this.logger.warn({
        msg: 'xero_auth_marketplace_connect_skipped',
        reason: 'no_client_id',
        userId: opts.userId,
      });
      return;
    }
    try {
      await this.xeroIntegration.connectFromOAuthTokens({
        clientId: opts.clientId,
        userId: opts.userId,
        accessToken: opts.accessToken,
        refreshToken: opts.refreshToken,
        expiresIn: opts.expiresIn,
        connectNote: 'Connected via Sign in with Xero',
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn({
        msg: 'xero_auth_marketplace_connect_failed',
        clientId: opts.clientId,
        userId: opts.userId,
        message,
      });
    }
  }
}
