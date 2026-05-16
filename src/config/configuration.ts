import { resolveRedisConnection } from './redis-connection.util';

export default () => {
  const redisConnection = resolveRedisConnection(process.env);
  return {
    port: parseInt(process.env.PORT ?? '3000', 10),
    nodeEnv: process.env.NODE_ENV ?? 'development',
    database: {
      url: process.env.DATABASE_URL ?? '',
    },
    redis: {
      /** Pre-resolved for ioredis / BullMQ (URL string or options object). */
      connection: redisConnection,
    },
    rateLimit: {
      ttlMs: parseInt(process.env.RATE_LIMIT_TTL_MS ?? '60000', 10),
      max: parseInt(process.env.RATE_LIMIT_MAX ?? '200', 10),
    },
    jwt: {
      accessSecret: process.env.JWT_ACCESS_SECRET ?? '',
      refreshSecret: process.env.JWT_REFRESH_SECRET ?? '',
      accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN ?? '7d',
      refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? '7d',
    },
    auth: {
      googleClientId: process.env.GOOGLE_CLIENT_ID ?? '',
      googleAuthEnabled:
        process.env.ENABLE_GOOGLE_AUTH !== 'false' &&
        process.env.ENABLE_GOOGLE_AUTH !== '0',
      xeroAuthEnabled:
        process.env.ENABLE_XERO_AUTH !== 'false' &&
        process.env.ENABLE_XERO_AUTH !== '0',
      xeroAuth: {
        clientId: process.env.XERO_CLIENT_ID ?? '',
        clientSecret: process.env.XERO_CLIENT_SECRET ?? '',
        redirectUri:
          process.env.XERO_AUTH_REDIRECT_URI?.trim() ||
          'http://localhost:8080/xero/login-callback',
        browserRedirectBase:
          process.env.XERO_AUTH_BROWSER_REDIRECT_BASE?.trim() ||
          process.env.XERO_OAUTH_BROWSER_REDIRECT_BASE?.trim() ||
          process.env.APP_PUBLIC_URL?.trim() ||
          'http://localhost:3000',
      },
      resetPasswordBaseUrl: process.env.RESET_PASSWORD_BASE_URL ?? '',
      /** When false, POST /auth/register (without invite) skips prior signup OTP. Default is true (secure); set REQUIRE_SIGNUP_EMAIL_VERIFICATION=false for local dev only. */
      requireSignupEmailVerification: (() => {
        const v = process.env.REQUIRE_SIGNUP_EMAIL_VERIFICATION?.trim().toLowerCase();
        if (v === 'false' || v === '0' || v === 'no' || v === 'off') return false;
        return true;
      })(),
      /** Public URL for invite links in emails (e.g. https://app.example.com). */
      appPublicUrl: (process.env.APP_PUBLIC_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? '').replace(
        /\/+$/,
        '',
      ),
    },
    log: {
      level: process.env.LOG_LEVEL ?? 'info',
    },
    sendgrid: {
      apiKey: process.env.SENDGRID_API_KEY ?? '',
      fromEmail: process.env.SENDGRID_FROM_EMAIL ?? 'no-reply@portal360.local',
    },
    /** PNG logo for email headers (SVG is unreliable in many clients). Override with PORTAL360_EMAIL_LOGO_URL. */
    email: {
      portalLogoUrl:
        process.env.PORTAL360_EMAIL_LOGO_URL?.trim() ||
        'https://res.cloudinary.com/dpz0exww7/image/upload/v1778464172/b3n4jj4hrzycpv915e4e.png',
    },
    /** Optional: forward feedback to external SaaS admin (legacy parity). */
    saasAdmin: {
      url: process.env.SAAS_ADMIN_URL ?? '',
      apiKey: process.env.SAAS_ADMIN_API_KEY ?? '',
    },
    stripe: {
      secretKey: process.env.STRIPE_SECRET_KEY ?? '',
      webhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? '',
      publishableKey: process.env.STRIPE_PUBLISHABLE_KEY ?? '',
      mode: process.env.STRIPE_MODE ?? 'test',
    },
    /** AES-256-GCM key for OAuth tokens at rest (64 hex chars = 32 bytes). */
    integrations: {
      encryptionKey: process.env.INTEGRATION_ENCRYPTION_KEY ?? '',
      xero: {
        clientId: process.env.XERO_CLIENT_ID ?? '',
        clientSecret: process.env.XERO_CLIENT_SECRET ?? '',
        redirectUri: process.env.XERO_REDIRECT_URI ?? '',
      },
      myob: {
        clientId: process.env.MYOB_CLIENT_ID ?? '',
        clientSecret: process.env.MYOB_CLIENT_SECRET ?? '',
        redirectUri: process.env.MYOB_REDIRECT_URI ?? '',
      },
      quickbooks: {
        clientId: process.env.QUICKBOOKS_CLIENT_ID ?? '',
        clientSecret: process.env.QUICKBOOKS_CLIENT_SECRET ?? '',
        redirectUri: process.env.QUICKBOOKS_REDIRECT_URI ?? '',
        /** When true (default), API host is sandbox-quickbooks.api.intuit.com. Set QUICKBOOKS_USE_SANDBOX=0 for production. */
        useSandbox: process.env.QUICKBOOKS_USE_SANDBOX !== '0',
        scopes: process.env.QUICKBOOKS_SCOPES ?? '',
      },
      xpm: {
        clientId: process.env.XPM_CLIENT_ID?.trim() || process.env.XERO_CLIENT_ID?.trim() || '',
        clientSecret: process.env.XPM_CLIENT_SECRET?.trim() || process.env.XERO_CLIENT_SECRET?.trim() || '',
        redirectUri: process.env.XPM_REDIRECT_URI ?? '',
        browserRedirectBase:
          process.env.XPM_BROWSER_REDIRECT_BASE?.trim() ||
          process.env.XERO_OAUTH_BROWSER_REDIRECT_BASE?.trim() ||
          '',
      },
      verifymy: {
        apiKey: process.env.VERIFYMY_API_KEY ?? '',
        clientId: process.env.VERIFYMY_CLIENT_ID ?? '',
      },
      gmail: {
        clientId:
          process.env.GMAIL_OAUTH_CLIENT_ID?.trim() ||
          process.env.GOOGLE_CLIENT_ID?.trim() ||
          '',
        clientSecret:
          process.env.GMAIL_OAUTH_CLIENT_SECRET?.trim() ||
          process.env.GOOGLE_CLIENT_SECRET?.trim() ||
          '',
        redirectUri: process.env.GMAIL_OAUTH_REDIRECT_URI ?? '',
        /** Space-separated scopes; default includes send + read profile. */
        scopes: process.env.GMAIL_OAUTH_SCOPES ?? '',
      },
      outlook: {
        clientId: process.env.OUTLOOK_OAUTH_CLIENT_ID ?? '',
        clientSecret: process.env.OUTLOOK_OAUTH_CLIENT_SECRET ?? '',
        redirectUri: process.env.OUTLOOK_OAUTH_REDIRECT_URI ?? '',
        /** `OUTLOOK_OAUTH_TENANT` (preferred) or legacy `OUTLOOK_TENANT_ID`. */
        tenant:
          process.env.OUTLOOK_OAUTH_TENANT?.trim() ||
          process.env.OUTLOOK_TENANT_ID?.trim() ||
          'common',
        scopes: process.env.OUTLOOK_OAUTH_SCOPES ?? '',
      },
    },
    /** After Gmail/Outlook OAuth, browser redirect (e.g. `https://app.example.com`). */
    oauthBrowserRedirectBase:
      process.env.INTEGRATION_OAUTH_BROWSER_REDIRECT_BASE?.trim() ||
      process.env.OAUTH_BROWSER_REDIRECT_BASE?.trim() ||
      process.env.XERO_OAUTH_BROWSER_REDIRECT_BASE?.trim() ||
      process.env.APP_PUBLIC_URL?.trim() ||
      '',
    storage: {
      accountName: process.env.AZURE_STORAGE_ACCOUNT ?? '',
      accountKey: process.env.AZURE_STORAGE_KEY ?? '',
      container: process.env.AZURE_CONTAINER ?? '',
      publicBaseUrl:
        process.env.API_PUBLIC_URL?.trim().replace(/\/$/, '') || '',
      encryptionKey:
        process.env.FILE_ENCRYPTION_KEY?.trim() ||
        process.env.INTEGRATION_ENCRYPTION_KEY?.trim() ||
        '',
    },
    twilio: {
      accountSid: process.env.TWILIO_ACCOUNT_SID ?? '',
      authToken: process.env.TWILIO_AUTH_TOKEN ?? '',
      fromNumber: process.env.TWILIO_FROM_NUMBER ?? '',
    },
    ai: {
      azureOpenAi: {
        endpoint: process.env.AZURE_OPENAI_ENDPOINT?.trim() ?? '',
        apiKey: process.env.AZURE_OPENAI_API_KEY?.trim() ?? '',
        deployment: process.env.AZURE_OPENAI_DEPLOYMENT?.trim() ?? '',
        model: process.env.AZURE_OPENAI_MODEL?.trim() ?? '',
        apiVersion: process.env.AZURE_OPENAI_API_VERSION?.trim() ?? '',
      },
    },
  };
};
