import { BadRequestException } from '@nestjs/common';
import type { Response } from 'express';
import { ConfigService } from '@nestjs/config';

export async function handleEmailOAuthBrowserCallback(
  res: Response,
  config: ConfigService,
  provider: 'GMAIL' | 'OUTLOOK',
  complete: (code: string, state: string) => Promise<{ redirectPath?: string } | unknown>,
  params: {
    code?: string;
    state?: string;
    oauthError?: string;
    oauthErrorDesc?: string;
  },
): Promise<void> {
  const browserBase =
    config.get<string>('oauthBrowserRedirectBase')?.replace(/\/$/, '') ||
    process.env.INTEGRATION_OAUTH_BROWSER_REDIRECT_BASE?.replace(/\/$/, '') ||
    process.env.OAUTH_BROWSER_REDIRECT_BASE?.replace(/\/$/, '') ||
    process.env.XERO_OAUTH_BROWSER_REDIRECT_BASE?.replace(/\/$/, '') ||
    process.env.APP_PUBLIC_URL?.replace(/\/$/, '') ||
    '';

  const redirectErr = (message: string, redirectPath?: string) => {
    if (!browserBase) return;
    const basePath = redirectPath ?? '/marketplace';
    res.redirect(
      302,
      `${browserBase}${basePath}?connect_result=${provider}&result=error&error=${encodeURIComponent(message)}`,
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
    const result = await complete(params.code.trim(), params.state.trim());
    if (browserBase) {
      const redirectPath =
        result != null &&
        typeof result === 'object' &&
        'redirectPath' in (result as object) &&
        typeof (result as { redirectPath?: string }).redirectPath === 'string'
          ? (result as { redirectPath: string }).redirectPath
          : '/marketplace';
      res.redirect(
        302,
        `${browserBase}${redirectPath}?connect_result=${provider}&result=success`,
      );
      return;
    }
    res.status(200).json(result);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (browserBase) {
      redirectErr(msg);
      return;
    }
    throw err;
  }
}
