"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
require("reflect-metadata");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const core_1 = require("@nestjs/core");
const swagger_1 = require("@nestjs/swagger");
const app_module_1 = require("../src/app.module");
require("../src/load-env");
async function main() {
    process.env.NODE_ENV = process.env.NODE_ENV ?? 'test';
    process.env.E2E_SKIP_DB = '1';
    process.env.E2E_SKIP_QUEUES = '1';
    process.env.SKIP_ENV_VALIDATION = '1';
    process.env.REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
    const app = await core_1.NestFactory.create(app_module_1.AppModule, { logger: false });
    app.setGlobalPrefix('api');
    const swaggerConfig = new swagger_1.DocumentBuilder()
        .setTitle('Portal360 API')
        .setDescription([
        'Production SaaS modular monolith for Portal360.',
        '',
        '- **Roles**: `ADMIN` (platform), `USER` (client owner), `CLIENT` (invited teammate).',
        '- **Tenants**: `Client` replaces legacy organization; data is isolated by `clientId`.',
        '- **Realtime**: Socket.IO — `/notifications` + `/chat`. With `REDIS_URL`, uses `@socket.io/redis-adapter` for horizontal scale.',
        '- **Chat REST**: `GET/POST /api/chat/messages` (persisted history + same Redis fan-out as socket).',
        '- **Rate limit**: global default via `RATE_LIMIT_TTL_MS` / `RATE_LIMIT_MAX` (see env example).',
        '- **Queues**: BullMQ on Redis (`email`, `notification`, `integration-sync` workers).',
    ].join('\n'))
        .setVersion('2.0')
        .addBearerAuth({
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        name: 'Authorization',
        description: 'Paste access token from /auth/login or /auth/register',
        in: 'header',
    }, 'access-token')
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
    const document = swagger_1.SwaggerModule.createDocument(app, swaggerConfig);
    const outPathRoot = (0, node_path_1.resolve)(process.cwd(), 'swagger.json');
    const outPathDocs = (0, node_path_1.resolve)(process.cwd(), 'docs', 'swagger.json');
    (0, node_fs_1.writeFileSync)(outPathRoot, JSON.stringify(document, null, 2), 'utf8');
    (0, node_fs_1.writeFileSync)(outPathDocs, JSON.stringify(document, null, 2), 'utf8');
    await app.close();
}
main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
});
//# sourceMappingURL=generate-swagger-json.js.map