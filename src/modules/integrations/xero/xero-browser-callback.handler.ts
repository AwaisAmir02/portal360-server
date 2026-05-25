import { BadRequestException } from '@nestjs/common';
import type { Response } from 'express';
import type { XeroIntegrationService } from './xero-integration.service';
import { resolveTenantPortalBrowserOrigin } from '../../../config/portal-domains';

/**
 * Shared browser OAuth callback for Xero (used by `/api/integrations/xero/callback`
 * and root paths `/xero-callback` / `/xero/login-callback` via `XeroOAuthRootController`).
 */
export async function handleXeroOAuthBrowserCallback(
  res: Response,
  xero: XeroIntegrationService,
  params: {
    code?: string;
    state?: string;
    oauthError?: string;
    oauthErrorDesc?: string;
  },
): Promise<void> {
  const browserBase = resolveTenantPortalBrowserOrigin(process.env);

  const redirectErr = (message: string) => {
    const code = /missing_code_or_state/i.test(message)
      ? 'missing_code_or_state'
      : /invalid|expired|state/i.test(message)
        ? 'oauth_state_invalid'
        : /access_denied|denied/i.test(message)
          ? 'oauth_access_denied'
          : 'oauth_callback_failed';
    if (!browserBase) return;
    res.redirect(
      302,
      `${browserBase}/marketplace?connect_result=XERO&result=error&error_code=${encodeURIComponent(code)}&error=${encodeURIComponent(message)}`,
    );
  };

  if (params.oauthError) {
    const msg = params.oauthErrorDesc ?? params.oauthError;
    if (browserBase) {
      redirectErr(msg);
      return;
    }
    throw new BadRequestException(msg);
  }

  if (!params.code?.trim() || !params.state?.trim()) {
    if (browserBase) {
      redirectErr('missing_code_or_state');
      return;
    }
    throw new BadRequestException('Missing code or state');
  }

  try {
    const data = await xero.completeOAuth(
      params.code.trim(),
      params.state.trim(),
    );
    if (browserBase) {
      res.redirect(
        302,
        `${browserBase}/marketplace?connect_result=XERO&result=success`,
      );
      return;
    }
    res.status(200).json(data);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (browserBase) {
      redirectErr(msg);
      return;
    }
    throw err;
  }
}
