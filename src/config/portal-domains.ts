/** Live customer portal — browser redirects after OAuth, email links, etc. */
export const PROD_TENANT_PORTAL_ORIGIN = 'https://au1.portal360.ai';

type EnvLike = NodeJS.ProcessEnv | Record<string, string | undefined>;

/**
 * Tenant web app origin for post-OAuth redirects and email links.
 * Production always uses au1.portal360.ai (ignores stale Azure APP_PUBLIC_URL).
 */
export function resolveTenantPortalBrowserOrigin(
  env: EnvLike = process.env,
): string {
  if ((env.NODE_ENV ?? 'development') !== 'production') {
    const fromEnv =
      env.APP_PUBLIC_URL?.trim() ||
      env.OAUTH_BROWSER_REDIRECT_BASE?.trim() ||
      env.XERO_OAUTH_BROWSER_REDIRECT_BASE?.trim() ||
      env.INTEGRATION_OAUTH_BROWSER_REDIRECT_BASE?.trim() ||
      env.XERO_AUTH_BROWSER_REDIRECT_BASE?.trim() ||
      '';
    return fromEnv.replace(/\/+$/, '') || 'http://localhost:3000';
  }
  return PROD_TENANT_PORTAL_ORIGIN;
}

export function resolveResetPasswordBaseUrl(
  env: EnvLike = process.env,
): string {
  const explicit = env.RESET_PASSWORD_BASE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');
  return `${resolveTenantPortalBrowserOrigin(env)}/reset-password`;
}
