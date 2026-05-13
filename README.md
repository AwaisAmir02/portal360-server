# Portal360 — API (Server)

NestJS REST API for Portal360: auth, multi-tenant CRM (v2), tasks, files, integrations (Xero, Gmail, etc.), billing, notifications, and transactional email (SendGrid). Uses **PostgreSQL** via **Prisma**.

## Stack

- **NestJS** 11, **TypeScript**
- **Prisma** 7 + PostgreSQL
- **JWT** auth, optional Redis/queues (see env flags)
- **SendGrid** for email; **Stripe** and other integrations as configured

## Requirements

- **Node.js** 20+
- **PostgreSQL** database and valid `DATABASE_URL`

## Local setup

1. Copy environment template and fill values:

   ```bash
   cp .env.example .env
   ```

   Required highlights: `DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` (min 32 chars). See `.env.example` for SendGrid, `APP_PUBLIC_URL`, CORS, OAuth apps, etc.

2. Install and generate Prisma client:

   ```bash
   npm install
   ```

3. Apply migrations (dev):

   ```bash
   npm run prisma:migrate
   ```

   Production / CI: `npm run prisma:migrate:deploy`

4. Run the API:

   ```bash
   npm run start:dev
   ```

   Default **PORT** in `.env.example` is **8080** (useful alongside Next.js on 3000).

## Scripts

| Command | Description |
|---------|-------------|
| `npm run start:dev` | Watch mode |
| `npm run build` | Compile (`prebuild` runs Prisma generate) |
| `npm run start` | Run compiled `dist/main.js` |
| `npm run prisma:generate` | Generate Prisma Client |
| `npm run prisma:migrate` | Dev migrations |
| `npm run prisma:migrate:deploy` | Deploy migrations (prod) |
| `npm run prisma:studio` | Prisma Studio |
| `npm run test` | Jest unit tests |
| `npm run test:e2e` | E2E tests |
| `npm run lint` | ESLint |

## Email & public URLs

- **`SENDGRID_API_KEY`** / **`SENDGRID_FROM_EMAIL`** — transactional mail (OTP, invites, etc.).
- **`APP_PUBLIC_URL`** — public browser base URL **without** trailing slash; used to build links in emails (e.g. CRM client/entity invite: `/crm/client-invite?token=...`). If SendGrid is set but this is empty, startup logs a warning.

## Related repositories

- **Client:** [portal360-client](https://github.com/360SaaS/portal360-client) (Next.js)
- **SaaS admin API:** may live in a separate deployment; shares patterns with this codebase where applicable.

## Deployment notes

- Set all secrets in the host (e.g. Azure **Application settings**), not in git.
- Run **`prisma migrate deploy`** as part of release when schema changes.
- **`CORS_ORIGIN`**: comma-separated frontend origins in production.

## License

UNLICENSED — private / internal.
