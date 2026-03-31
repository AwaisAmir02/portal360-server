import './load-env';
import { Logger, RequestMethod, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { WINSTON_MODULE_NEST_PROVIDER } from 'nest-winston';
import { AppModule } from './app.module';
import { RedisIoAdapter } from './redis/redis-io.adapter';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(WINSTON_MODULE_NEST_PROVIDER));

  const config = app.get(ConfigService);
  const redisConn = config.get<string | Record<string, unknown>>(
    'redis.connection',
  );
  const redisUrl =
    typeof redisConn === 'string' && redisConn.startsWith('redis')
      ? redisConn
      : undefined;
  const wsAdapter = new RedisIoAdapter(app);
  if (redisUrl) {
    try {
      await wsAdapter.connectToRedis(redisUrl);
    } catch (e) {
      const log = new Logger('Bootstrap');
      log.warn(
        `Socket.IO Redis adapter disabled (${e instanceof Error ? e.message : String(e)}); single-node mode`,
      );
    }
  }
  app.useWebSocketAdapter(wsAdapter);

  /**
   * Xero pre-approved redirect URIs are often root paths (`/xero-callback`).
   * Raw Express registration after `init()` runs *after* Nest's 404 — use prefix exclude + controller instead.
   */
  app.setGlobalPrefix('api', {
    exclude: [
      { path: 'xero-callback', method: RequestMethod.GET },
      { path: 'xero/login-callback', method: RequestMethod.GET },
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

  // Enable CORS for browser calls from the frontend dev server (e.g. :3000).
  // Fixes: `No 'Access-Control-Allow-Origin' header ... blocked by CORS policy`.
  const corsOrigin =
    process.env.CORS_ORIGIN?.trim() ||
    'http://localhost:3000,http://127.0.0.1:3000';
  app.enableCors({
    origin: corsOrigin.split(',').map((s) => s.trim()),
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type'],
  });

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
    .addTag(
      'File Center',
      'Shared folders & file metadata (client workspace)',
    )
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
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);

  // Also serve the OpenAPI JSON at stable URLs (useful for clients that
  // expect `.../docs/swagger.json` rather than reading it only from Swagger UI).
  const expressInstance = app.getHttpAdapter().getInstance();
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

  const port = config.get<number>('port', { infer: true }) ?? 3000;

  await app.listen(port);
}

bootstrap().catch((err: unknown) => {
  const logger = new Logger('Bootstrap');
  if (err instanceof Error) {
    logger.error(err.message, err.stack);
  } else {
    logger.error(String(err));
  }
  process.exit(1);
});
