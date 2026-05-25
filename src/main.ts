import './load-env';
import { assertProductionEnvOrExit } from './bootstrap-env';
import { Logger, RequestMethod, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { INestApplication } from '@nestjs/common';
import { WINSTON_MODULE_NEST_PROVIDER } from 'nest-winston';
import { AppModule } from './app.module';
import { isRedisDisabled } from './config/runtime-flags';
import { RedisIoAdapter } from './redis/redis-io.adapter';

/** Azure Log Stream / container logs — always stdout so probes and crashes are visible. */
function logStartup(message: string, data?: Record<string, unknown>): void {
  const payload =
    data !== undefined
      ? `[portal360-backend] ${message} ${JSON.stringify(data)}`
      : `[portal360-backend] ${message}`;
  console.log(payload);
}

process.on('unhandledRejection', (reason: unknown) => {
  console.error(
    '[portal360-backend] unhandledRejection',
    reason instanceof Error ? reason.stack ?? reason.message : reason,
  );
});
process.on('uncaughtException', (err: Error) => {
  console.error('[portal360-backend] uncaughtException', err?.stack ?? err);
});

/**
 * Swagger/OpenAPI is expensive (deep route scan). In production it is off by default so the HTTP
 * server binds quickly — Azure App Service / containers often allow ~230s before the port must listen.
 * Set ENABLE_SWAGGER_UI=true to enable in production.
 */
function shouldExposeSwaggerUi(): boolean {
  const raw = process.env.ENABLE_SWAGGER_UI?.trim().toLowerCase();
  if (raw === 'true' || raw === '1' || raw === 'yes') return true;
  if (raw === 'false' || raw === '0' || raw === 'no') return false;
  return process.env.NODE_ENV !== 'production';
}

async function mountSwaggerDocumentation(
  app: INestApplication,
  boot: Logger,
  apiPublicUrl: string,
  port: number,
): Promise<void> {
  const localSwaggerPort =
    process.env.SWAGGER_LOCAL_PORT?.trim() || String(port);

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Portal360 API')
    .setDescription(
      [
        'Production SaaS modular monolith for Portal360.',
        '',
        '- **Roles**: `ADMIN` (platform), `USER` (client owner), `CLIENT` (invited teammate).',
        '- **Tenants**: `Client` replaces legacy organization; data is isolated by `clientId`.',
        '- **Realtime**: Socket.IO — `/notifications` + `/chat`. With `REDIS_URL`, uses `@socket.io/redis-adapter` for horizontal scale.',
        '- **Chat REST**: `GET/POST /api/chat/messages` (persisted history + same Redis fan-out as socket).',
        '- **Rate limit**: global default via `RATE_LIMIT_TTL_MS` / `RATE_LIMIT_MAX` (see env example).',
        '- **Queues**: BullMQ on Redis (`email`, `notification`, `integration-sync` workers).',
      ].join('\n'),
    )
    .setVersion('2.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        name: 'Authorization',
        description: 'Paste access token from /auth/login or /auth/register',
        in: 'header',
      },
      'access-token',
    )
    .addTag('Auth', 'Registration, invites, JWT lifecycle')
    .addTag('Users', 'Profiles & platform directory (ADMIN)')
    .addTag('Client', 'Tenant record, company PATCH, recovery create')
    .addTag('Team', 'Invites & membership (USER owner)')
    .addTag('CRM', 'Leads scoped to current client')
    .addTag('Dashboard', 'Aggregates & trends (`metrics=full`)')
    .addTag('Feedback', 'In-app feedback + optional SaaS forward')
    .addTag('File Center', 'Shared folders & file metadata (client workspace)')
    .addTag('Billing', 'Plans catalog & subscription / usage')
    .addTag('Admin', 'Platform-wide management APIs')
    .addTag(
      'Integrations',
      'Catalog: list, synced data, disconnect, enqueue sync',
    )
    .addTag('Integrations — Xero', 'Xero OAuth & connection')
    .addTag('Integrations — MYOB', 'MYOB OAuth & connection')
    .addTag(
      'Integrations — QuickBooks',
      'QuickBooks Online OAuth, CompanyInfo sync',
    )
    .addTag('Integrations — VerifyMy', 'VerifyMy configuration status')
    .addTag('Chat', 'Tenant chat history & posts')
    .addTag('Health', 'Operations & probes')
    .addTag('CRM V2', 'Entities, contacts, ownership (v2 pipeline)')
    .addTag('CRM Activities V2', 'Activities & tasks (v2)')
    .addTag('CRM Settings V2', 'Custom fields & field protection (v2)')
    .addTag('PI Intelligence', 'External accounting → CRM mapping')
    .addTag('Reports', 'Exports & reporting')
    .addTag('Calls', 'Portal call logs')
    .addTag('Tasks', 'Work items & recurring jobs')
    .addTag('Worksheets', 'Structured worksheets')
    .addTag('Integrations — Gmail', 'Gmail OAuth & send')
    .addTag('Integrations — Outlook / Microsoft 365', 'Outlook OAuth & send')
    .addTag('Integrations — Email inbox', 'Unified inbox')
    .addTag('Integrations — Email send', 'Send via connected mailbox')
    .addTag(
      'App Version',
      'Mobile app minimum / latest build policy + force-update enforcement (X-Platform / X-App-Build)',
    )
    .addServer('/', 'Current origin')
    .addServer(apiPublicUrl, 'Configured public URL')
    .addServer(`http://127.0.0.1:${localSwaggerPort}`, 'Local API')
    .build();

  const expressInstance = app.getHttpAdapter().getInstance();
  const document = SwaggerModule.createDocument(app, swaggerConfig, {
    deepScanRoutes: true,
  });

  expressInstance.get('/api/swagger.json', (_req: unknown, res: any) =>
    res.json(document),
  );
  expressInstance.get('/api/docs/swagger.json', (_req: unknown, res: any) =>
    res.json(document),
  );

  SwaggerModule.setup('docs', app, document, {
    useGlobalPrefix: true,
    swaggerOptions: {
      persistAuthorization: true,
      docExpansion: 'list',
      filter: true,
      showRequestDuration: true,
    },
  });

  boot.log(`OpenAPI docs available at /api/docs`);
}

function resolveListenPort(config: ConfigService): number {
  const raw = process.env.PORT?.trim();
  if (raw) {
    const n = Number.parseInt(raw, 10);
    if (Number.isFinite(n) && n > 0) {
      return n;
    }
    logStartup('Invalid PORT env; using default', { PORT: raw });
  }
  /** Azure App Service injects PORT (often 8080). */
  return process.env.NODE_ENV === 'production'
    ? 8080
    : (config.get<number>('port', { infer: true }) ?? 3000);
}

async function bootstrap() {
  const bootStartedAt = Date.now();
  logStartup('Process starting', {
    node: process.version,
    cwd: process.cwd(),
    NODE_ENV: process.env.NODE_ENV ?? 'undefined',
    PORT: process.env.PORT ?? 'unset',
  });
  assertProductionEnvOrExit();

  const boot = new Logger('Bootstrap');
  boot.log(
    `Booting NestJS (NODE_ENV=${process.env.NODE_ENV ?? 'undefined'}, PORT=${process.env.PORT ?? 'unset'})`,
  );

  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
    rawBody: true,
  });

  // Confirm rawBody is enabled — required for Xero webhook HMAC verification.
  // NestFactory.create() sets this globally when rawBody:true is passed above.
  boot.log('rawBody middleware: enabled (required for /integrations/xero/webhook HMAC)');
  app.useLogger(app.get(WINSTON_MODULE_NEST_PROVIDER));
  app.enableShutdownHooks();

  const config = app.get(ConfigService);
  const redisDisabled = isRedisDisabled();
  const redisConn = config.get<string | Record<string, unknown>>(
    'redis.connection',
  );
  const redisUrl =
    typeof redisConn === 'string' && redisConn.startsWith('redis')
      ? redisConn
      : undefined;
  const wsAdapter = new RedisIoAdapter(app);
  app.useWebSocketAdapter(wsAdapter);

  app.setGlobalPrefix('api', {
    exclude: [
      { path: 'health', method: RequestMethod.GET },
      { path: 'livez', method: RequestMethod.GET },
      { path: 'readyz', method: RequestMethod.GET },
      { path: 'xero-callback', method: RequestMethod.GET },
      { path: 'xero/login-callback', method: RequestMethod.GET }, // Sign in with Xero (auth)
    ],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  const isProd = process.env.NODE_ENV === 'production';
  const corsOriginEnv = process.env.CORS_ORIGIN?.trim();
  const devOrigins = ['http://localhost:3000', 'http://127.0.0.1:3000'];
  const corsLogger = new Logger('Bootstrap');
  if (isProd && !corsOriginEnv) {
    corsLogger.warn(
      'CORS_ORIGIN is unset — browser cross-origin API calls may fail until you set it to your frontend URL(s).',
    );
  }
  app.enableCors({
    origin: corsOriginEnv
      ? corsOriginEnv.split(',').map((s) => s.trim())
      : isProd
        ? false
        : devOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'X-Platform',
      'X-App-Build',
      'X-App-Version',
    ],
  });

  const apiPublicUrl =
    process.env.API_PUBLIC_URL?.trim().replace(/\/$/, '') ||
    'https://portal360v2backend-chhyc3dccdcug6d9.australiaeast-01.azurewebsites.net';

  const PORT = resolveListenPort(config);
  // WEBSITE_HOSTNAME is injected automatically by Azure App Service.
  // Bind to 0.0.0.0 when running on Azure even if NODE_ENV is misconfigured.
  const HOST =
    process.env.HOST?.trim() ||
    (process.env.NODE_ENV === 'production' || process.env.WEBSITE_HOSTNAME
      ? '0.0.0.0'
      : '127.0.0.1');

  const expressInstance = app.getHttpAdapter().getInstance();
  /** Warmup / root probe — must respond before heavy init completes elsewhere. */
  expressInstance.get('/', (_req: unknown, res: any) => res.status(200).send('OK'));
  expressInstance.get('/health', (_req: unknown, res: any) =>
    res.status(200).json({ status: 'ok' }),
  );

  /* ── Swagger must be mounted BEFORE listen so routes are registered ── */
  if (shouldExposeSwaggerUi()) {
    try {
      await mountSwaggerDocumentation(app, boot, apiPublicUrl, PORT);
    } catch (e: unknown) {
      boot.warn(
        `Swagger setup failed (${e instanceof Error ? e.message : String(e)}); API still running`,
      );
    }
  } else {
    boot.log(
      'Swagger UI disabled (production default). Set ENABLE_SWAGGER_UI=true to enable.',
    );
  }

  logStartup('Binding HTTP server', {
    host: HOST,
    resolvedPort: PORT,
    processEnvPORT: process.env.PORT ?? 'unset',
  });

  /** Bind TCP locally in dev; production can override with HOST=0.0.0.0. */
  await app.listen(PORT, HOST, () => {
    console.log(`Server running on port ${PORT}`);
  });
  const listenMs = Date.now() - bootStartedAt;
  boot.log(
    `HTTP server listening on http://${HOST}:${PORT} (process.env.PORT=${process.env.PORT ?? 'unset'}, resolved=${PORT}, ${listenMs}ms since process start)`,
  );
  boot.log(
    `Probes: GET / (OK), GET /health, GET /livez, GET /readyz (DB+Redis), API prefix: /api`,
  );

  if (redisUrl && !redisDisabled) {
    void wsAdapter.connectToRedis(redisUrl).catch((e: unknown) => {
      boot.warn(
        `Socket.IO Redis adapter disabled (${e instanceof Error ? e.message : String(e)}); single-node mode`,
      );
    });
  } else if (redisDisabled) {
    const message =
      'Redis disabled by configuration; single-node realtime mode';
    if (process.env.NODE_ENV === 'production') {
      boot.warn(message);
    } else {
      boot.log(message);
    }
  }
}

bootstrap().catch((err: unknown) => {
  const logger = new Logger('Bootstrap');
  if (err instanceof Error) {
    logger.error(err.message, err.stack);
    console.error('[portal360-backend] Bootstrap failed:', err.message, err.stack);
  } else {
    logger.error(String(err));
    console.error('[portal360-backend] Bootstrap failed:', String(err));
  }
  process.exit(1);
});
