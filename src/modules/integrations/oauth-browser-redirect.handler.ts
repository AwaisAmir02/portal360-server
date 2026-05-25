import { BadRequestException } from '@nestjs/common';
import type { Response } from 'express';
import { resolveTenantPortalBrowserOrigin } from '../../config/portal-domains';

/**
 * Generic OAuth browser callback for QuickBooks, MYOB, XPM (and any future provider).
 * Reads OAUTH_BROWSER_REDIRECT_BASE from env; when set, issues a 302 to:
 *   <base>/marketplace?connect_result=<PROVIDER>&result=success   (on success)
 *   <base>/marketplace?connect_result=<PROVIDER>&result=error&…   (on failure)
 * When the env var is absent, falls back to JSON (for API/programmatic callers).
 */
export async function handleOAuthBrowserCallback(
  res: Response,
  provider: string,
  params: { code?: string; state?: string; oauthError?: string },
  completeOAuth: () => Promise<unknown>,
): Promise<void> {
  const browserBase = resolveTenantPortalBrowserOrigin(process.env);

  const redirectErr = (message: string) => {
    if (!browserBase) return;
    const errorCode = /missing_code_or_state/i.test(message)
      ? 'missing_code_or_state'
      : /invalid|expired|state/i.test(message)
        ? 'oauth_state_invalid'
        : /access_denied|denied/i.test(message)
          ? 'oauth_access_denied'
          : 'oauth_callback_failed';
    res.redirect(
      302,
      `${browserBase}/marketplace?connect_result=${provider}&result=error&error_code=${encodeURIComponent(errorCode)}&error=${encodeURIComponent(message)}`,
    );
  };

  if (params.oauthError) {
    if (browserBase) { redirectErr(params.oauthError); return; }
    throw new BadRequestException(params.oauthError);
  }

  if (!params.code?.trim() || !params.state?.trim()) {
    if (browserBase) { redirectErr('missing_code_or_state'); return; }
    throw new BadRequestException('Missing code or state');
  }

  try {
    const data = await completeOAuth();
    if (browserBase) {
      res.redirect(302, `${browserBase}/marketplace?connect_result=${provider}&result=success`);
      return;
    }
    res.status(200).json(data);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (browserBase) { redirectErr(msg); return; }
    throw err;
  }
}
