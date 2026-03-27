import 'reflect-metadata';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from '../src/app.module';
import '../src/load-env';

async function main() {
  // Keep startup side-effects minimal for swagger generation.
  // Note: `src/load-env` uses dotenv override, so set these after importing it.
  process.env.NODE_ENV = process.env.NODE_ENV ?? 'test';
  process.env.E2E_SKIP_DB = '1';
  process.env.E2E_SKIP_QUEUES = '1';
  process.env.SKIP_ENV_VALIDATION = '1';
  // Avoid cloud Redis DNS lookups during swagger generation.
  process.env.REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';

  const app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api');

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
    .addTag('Integrations', 'Catalog: list, synced data, disconnect, enqueue sync')
    .addTag('Integrations — Xero', 'Xero OAuth & connection')
    .addTag('Integrations — MYOB', 'MYOB OAuth & connection')
    .addTag('Integrations — QuickBooks', 'QuickBooks Online OAuth, CompanyInfo sync')
    .addTag('Integrations — VerifyMy', 'VerifyMy configuration status')
    .addTag('Chat', 'Tenant chat history & posts')
    .addTag('Health', 'Operations & probes')
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);

  // Write to repo root so consumers can just fetch `swagger.json`.
  const outPathRoot = resolve(process.cwd(), 'swagger.json');
  const outPathDocs = resolve(process.cwd(), 'docs', 'swagger.json');

  writeFileSync(outPathRoot, JSON.stringify(document, null, 2), 'utf8');
  writeFileSync(outPathDocs, JSON.stringify(document, null, 2), 'utf8');

  await app.close();
}

main().catch((err: unknown) => {
  // eslint-disable-next-line no-console
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});

