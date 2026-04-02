import { BadRequestException } from '@nestjs/common';
import type { Response } from 'express';
import { ConfigService } from '@nestjs/config';

/**
 * Browser redirect after Gmail / Outlook OAuth (same pattern as Xero).
 */
export async function handleEmailOAuthBrowserCallback(
  res: Response,
  config: ConfigService,
  provider: 'GMAIL' | 'OUTLOOK',
  complete: (code: string, state: string) => Promise<unknown>,
  params: {
    code?: string;
    state?: string;
    oauthError?: string;
    oauthErrorDesc?: string;
  },
): Promise<void> {
  const browserBase =
    config.get<string>('oauthBrowserRedirectBase')?.replace(/\/$/, '') ||
    process.env.XERO_OAUTH_BROWSER_REDIRECT_BASE?.replace(/\/$/, '') ||
    '';

  const redirectErr = (message: string) => {
    if (!browserBase) return;
    res.redirect(
      302,
      `${browserBase}/marketplace?connect_result=${provider}&result=error&error=${encodeURIComponent(message)}`,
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
    const data = await complete(params.code.trim(), params.state.trim());
    if (browserBase) {
      res.redirect(
        302,
        `${browserBase}/marketplace?connect_result=${provider}&result=success`,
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
