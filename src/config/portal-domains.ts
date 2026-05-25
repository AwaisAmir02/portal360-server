/** Live customer portal — browser redirects after OAuth, email links, etc. */
export const PROD_TENANT_PORTAL_ORIGIN = 'https://au1.portal360.ai';

/** Live reset-password page — always rendered by the live tenant frontend. */
export const PROD_RESET_PASSWORD_BASE_URL = `${PROD_TENANT_PORTAL_ORIGIN}/reset-password`;

type EnvLike = NodeJS.ProcessEnv | Record<string, string | undefined>;

/**
 * True only when the process is running on a developer's laptop. We do NOT
 * trust `NODE_ENV === 'production'` alone, because some Azure App Service
 * boots have shown the variable arriving empty for the first few seconds
 * (race between the platform setting env and the Node process reading it),
 * which used to leak the env-driven `localhost` URL into the very first
 * email a worker sent after a cold start.
 *
 * `NODE_ENV` must be _explicitly_ `'development'` for us to honour local
 * overrides. Anything else (production, test, staging, undefined, blank) is
 * treated as live and gets the hardcoded `au1.portal360.ai` URL.
 */
function isLocalDevelopment(env: EnvLike): boolean {
  return (env.NODE_ENV ?? '').trim().toLowerCase() === 'development';
}

/** Strips any URL that smells like a local / Azure scratch origin. */
function isLeakyOrigin(url: string): boolean {
  if (!url) return true;
  const lower = url.toLowerCase();
  return (
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.includes('::1') ||
    lower.includes('.azurewebsites.net') ||
    lower.includes('0.0.0.0')
  );
}

/**
 * Tenant web app origin for post-OAuth redirects and email links.
 *
 * Anything that isn't an explicit local-dev process gets the hardcoded
 * production origin. This protects against:
 *  - Stale Azure App Settings (e.g. someone left `APP_PUBLIC_URL=localhost`)
 *  - Workers that booted before App Settings finished propagating
 *  - The old `*.azurewebsites.net` URL leaking after the custom domain swap
 */
export function resolveTenantPortalBrowserOrigin(
  env: EnvLike = process.env,
): string {
  if (!isLocalDevelopment(env)) {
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
 * Public link sent in forgot-password emails. Same hardening as
 * {@link resolveTenantPortalBrowserOrigin}: anything that isn't an explicit
 * local-dev process gets the hardcoded production URL, and we also reject any
 * env override that contains `localhost` / `azurewebsites.net` so a
 * misconfigured worker can never put one of those in a customer email.
 */
export function resolveResetPasswordBaseUrl(
  env: EnvLike = process.env,
): string {
  if (!isLocalDevelopment(env)) {
    return PROD_RESET_PASSWORD_BASE_URL;
  }
  const explicit = env.RESET_PASSWORD_BASE_URL?.trim();
  if (explicit && !isLeakyOrigin(explicit)) {
    return explicit.replace(/\/+$/, '');
  }
  return `${resolveTenantPortalBrowserOrigin(env)}/reset-password`;
}
