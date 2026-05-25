/** Live customer portal — browser redirects after OAuth, email links, etc. */
export const PROD_TENANT_PORTAL_ORIGIN = 'https://au1.portal360.ai';

/** Live reset-password page — always rendered by the live tenant frontend. */
export const PROD_RESET_PASSWORD_BASE_URL = `${PROD_TENANT_PORTAL_ORIGIN}/reset-password`;

type EnvLike = NodeJS.ProcessEnv | Record<string, string | undefined>;

/**
 * Tenant web app origin for post-OAuth redirects and email links.
 *
 * Production always uses `au1.portal360.ai` and **deliberately ignores** any
 * env override (APP_PUBLIC_URL, OAUTH_BROWSER_REDIRECT_BASE, etc.). Otherwise
 * a stale Azure App Setting pointing at the long azurewebsites.net subdomain
 * or `localhost` would leak into customer emails / OAuth callbacks.
 */
export function resolveTenantPortalBrowserOrigin(
  env: EnvLike = process.env,
): string {
  if ((env.NODE_ENV ?? 'development') === 'production') {
    return PROD_TENANT_PORTAL_ORIGIN;
  }
  const fromEnv =
    env.APP_PUBLIC_URL?.trim() ||
    env.OAUTH_BROWSER_REDIRECT_BASE?.trim() ||
    env.XERO_OAUTH_BROWSER_REDIRECT_BASE?.trim() ||
    env.INTEGRATION_OAUTH_BROWSER_REDIRECT_BASE?.trim() ||
    env.XERO_AUTH_BROWSER_REDIRECT_BASE?.trim() ||
    '';
  return fromEnv.replace(/\/+$/, '') || 'http://localhost:3000';
}

/**
 * Public link sent in forgot-password emails.
 *
 * Same hardening as {@link resolveTenantPortalBrowserOrigin}: production is
 * hardcoded to `${PROD_TENANT_PORTAL_ORIGIN}/reset-password` so a stale
 * `RESET_PASSWORD_BASE_URL` Azure App Setting (e.g. localhost from a copied
 * dev .env) can never reach the customer's inbox.
 */
export function resolveResetPasswordBaseUrl(
  env: EnvLike = process.env,
): string {
  if ((env.NODE_ENV ?? 'development') === 'production') {
    return PROD_RESET_PASSWORD_BASE_URL;
  }
  const explicit = env.RESET_PASSWORD_BASE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');
  return `${resolveTenantPortalBrowserOrigin(env)}/reset-password`;
}
