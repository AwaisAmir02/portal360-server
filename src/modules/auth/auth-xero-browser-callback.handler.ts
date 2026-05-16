import { BadRequestException } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthXeroService } from './auth-xero.service';

/**
 * Browser redirect from Xero after Sign in with Xero (`/xero/login-callback`).
 * Issues a one-time ticket; the Next.js app redeems it at GET /api/auth/xero/session.
 */
export async function handleXeroAuthBrowserCallback(
  res: Response,
  authXero: AuthXeroService,
  params: {
    code?: string;
    state?: string;
    oauthError?: string;
    oauthErrorDesc?: string;
  },
): Promise<void> {
  const browserBase = authXero.browserRedirectBase();

  const redirectErr = (message: string, code = 'oauth_callback_failed') => {
    res.redirect(
      302,
      `${browserBase}/auth/xero/callback?result=error&error_code=${encodeURIComponent(code)}&error=${encodeURIComponent(message)}`,
    );
  };

  if (params.oauthError) {
    const msg = params.oauthErrorDesc ?? params.oauthError;
    const code = /access_denied|denied/i.test(msg)
      ? 'oauth_access_denied'
      : 'oauth_callback_failed';
    redirectErr(msg, code);
    return;
  }

  if (!params.code?.trim() || !params.state?.trim()) {
    redirectErr('Missing authorization code from Xero', 'missing_code_or_state');
    return;
  }

  try {
    const { ticket, nextPath } = await authXero.completeOAuthCallback(
      params.code.trim(),
      params.state.trim(),
    );
    if (!ticket?.trim()) {
      const dest = nextPath?.startsWith('/') ? nextPath : '/get-started';
      res.redirect(302, `${browserBase}${dest}`);
      return;
    }
    const qs = new URLSearchParams({
      result: 'success',
      ticket: ticket.trim(),
    });
    if (nextPath) qs.set('next', nextPath);
    res.redirect(302, `${browserBase}/auth/xero/callback?${qs.toString()}`);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (err instanceof BadRequestException) {
      redirectErr(msg, 'xero_auth_failed');
      return;
    }
    redirectErr(msg);
  }
}
