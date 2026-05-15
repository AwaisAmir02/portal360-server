import { plainToInstance } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
  validateSync,
} from 'class-validator';
import { isRedisDisabled } from './runtime-flags';

class EnvironmentVariables {
  @IsString()
  @IsNotEmpty()
  DATABASE_URL!: string;

  @IsString()
  @MinLength(32, {
    message: 'JWT_ACCESS_SECRET must be at least 32 characters',
  })
  JWT_ACCESS_SECRET!: string;

  @IsString()
  @MinLength(32, {
    message: 'JWT_REFRESH_SECRET must be at least 32 characters',
  })
  JWT_REFRESH_SECRET!: string;

  @IsOptional()
  @IsString()
  REDIS_URL?: string;

  @IsOptional()
  @IsString()
  REDIS_HOST?: string;

  @IsOptional()
  @IsString()
  REDIS_PORT?: string;

  @IsOptional()
  @IsString()
  REDIS_USERNAME?: string;

  @IsOptional()
  @IsString()
  REDIS_PASSWORD?: string;

  @IsOptional()
  @IsString()
  REDIS_TLS?: string;

  @IsOptional()
  @IsString()
  DISABLE_REDIS?: string;

  @IsOptional()
  @IsString()
  DISABLE_QUEUES?: string;

  @IsOptional()
  @IsString()
  ENABLE_REDIS?: string;

  @IsOptional()
  @IsString()
  ENABLE_QUEUES?: string;

  @IsOptional()
  @IsString()
  JWT_ACCESS_EXPIRES_IN?: string;

  @IsOptional()
  @IsString()
  JWT_REFRESH_EXPIRES_IN?: string;

  @IsOptional()
  @IsString()
  PORT?: string;

  @IsOptional()
  @IsString()
  NODE_ENV?: string;

  @IsOptional()
  @IsString()
  LOG_LEVEL?: string;

  @IsOptional()
  @IsString()
  SENDGRID_API_KEY?: string;

  @IsOptional()
  @IsString()
  SENDGRID_FROM_EMAIL?: string;

  @IsOptional()
  @IsString()
  GOOGLE_CLIENT_ID?: string;

  @IsOptional()
  @IsString()
  ENABLE_GOOGLE_AUTH?: string;

  @IsOptional()
  @IsString()
  RESET_PASSWORD_BASE_URL?: string;

  @IsOptional()
  @IsString()
  STRIPE_SECRET_KEY?: string;

  @IsOptional()
  @IsString()
  STRIPE_PUBLISHABLE_KEY?: string;

  @IsOptional()
  @IsString()
  STRIPE_WEBHOOK_SECRET?: string;

  @IsOptional()
  @IsString()
  STRIPE_MODE?: string;

  /**
   * Australian Business Register (ABR) web services authentication GUID.
   * Used for ABN lookup (ABRSearchByABN HTTP GET + JSON fallback). Same value as ABR_GUID.
   */
  @IsOptional()
  @IsString()
  ABR_AUTHENTICATION_GUID?: string;

  /** @deprecated Use ABR_AUTHENTICATION_GUID — kept for backward compatibility. */
  @IsOptional()
  @IsString()
  ABR_GUID?: string;

  /** 64 hex chars — encrypts Xero/MYOB/QBO tokens in DB */
  @IsOptional()
  @IsString()
  INTEGRATION_ENCRYPTION_KEY?: string;

  @IsOptional()
  @IsString()
  XERO_CLIENT_ID?: string;

  @IsOptional()
  @IsString()
  XERO_CLIENT_SECRET?: string;

  @IsOptional()
  @IsString()
  XERO_REDIRECT_URI?: string;

  @IsOptional()
  @IsString()
  MYOB_CLIENT_ID?: string;

  @IsOptional()
  @IsString()
  MYOB_CLIENT_SECRET?: string;

  @IsOptional()
  @IsString()
  MYOB_REDIRECT_URI?: string;

  @IsOptional()
  @IsString()
  QUICKBOOKS_CLIENT_ID?: string;

  @IsOptional()
  @IsString()
  QUICKBOOKS_CLIENT_SECRET?: string;

  @IsOptional()
  @IsString()
  QUICKBOOKS_REDIRECT_URI?: string;

  @IsOptional()
  @IsString()
  QUICKBOOKS_USE_SANDBOX?: string;

  @IsOptional()
  @IsString()
  GMAIL_OAUTH_CLIENT_ID?: string;

  @IsOptional()
  @IsString()
  GMAIL_OAUTH_CLIENT_SECRET?: string;

  @IsOptional()
  @IsString()
  GMAIL_OAUTH_REDIRECT_URI?: string;

  @IsOptional()
  @IsString()
  GMAIL_OAUTH_SCOPES?: string;

  @IsOptional()
  @IsString()
  OUTLOOK_OAUTH_CLIENT_ID?: string;

  @IsOptional()
  @IsString()
  OUTLOOK_OAUTH_CLIENT_SECRET?: string;

  @IsOptional()
  @IsString()
  OUTLOOK_OAUTH_REDIRECT_URI?: string;

  @IsOptional()
  @IsString()
  OUTLOOK_OAUTH_TENANT?: string;

  /** @deprecated Prefer OUTLOOK_OAUTH_TENANT — still accepted in configuration.ts */
  @IsOptional()
  @IsString()
  OUTLOOK_TENANT_ID?: string;

  @IsOptional()
  @IsString()
  OUTLOOK_OAUTH_SCOPES?: string;

  @IsOptional()
  @IsString()
  INTEGRATION_OAUTH_BROWSER_REDIRECT_BASE?: string;

  @IsOptional()
  @IsString()
  QUICKBOOKS_SCOPES?: string;

  @IsOptional()
  @IsString()
  AZURE_STORAGE_ACCOUNT?: string;

  @IsOptional()
  @IsString()
  AZURE_STORAGE_KEY?: string;

  @IsOptional()
  @IsString()
  AZURE_CONTAINER?: string;

  @IsOptional()
  @IsString()
  FILE_ENCRYPTION_KEY?: string;

  @IsOptional()
  @IsString()
  API_PUBLIC_URL?: string;

  @IsOptional()
  @IsString()
  AZURE_OPENAI_ENDPOINT?: string;

  @IsOptional()
  @IsString()
  AZURE_OPENAI_API_KEY?: string;

  @IsOptional()
  @IsString()
  AZURE_OPENAI_DEPLOYMENT?: string;

  @IsOptional()
  @IsString()
  AZURE_OPENAI_MODEL?: string;

  @IsOptional()
  @IsString()
  AZURE_OPENAI_API_VERSION?: string;
  @IsOptional()
  @IsString()
  TWILIO_ACCOUNT_SID?: string;

  @IsOptional()
  @IsString()
  TWILIO_AUTH_TOKEN?: string;

  @IsOptional()
  @IsString()
  TWILIO_FROM_NUMBER?: string;
}

export function validateEnv(
  config: Record<string, unknown>,
): EnvironmentVariables {
  const validated = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(validated, { skipMissingProperties: false });
  if (errors.length > 0) {
    const messages = errors
      .map((e) => Object.values(e.constraints ?? {}).join(', '))
      .join('; ');
    throw new Error(`Environment validation failed: ${messages}`);
  }

  if (
    process.env.NODE_ENV === 'production' &&
    process.env.SKIP_ENV_VALIDATION !== '1' &&
    !isRedisDisabled(process.env) &&
    !process.env.REDIS_URL?.trim() &&
    !(process.env.REDIS_HOST?.trim() && process.env.REDIS_PORT?.trim())
  ) {
    throw new Error(
      'Production requires REDIS_URL (recommended) or REDIS_HOST + REDIS_PORT (e.g. Azure Redis TLS)',
    );
  }

  return validated;
}
