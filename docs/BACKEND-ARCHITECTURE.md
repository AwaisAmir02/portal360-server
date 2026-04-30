# Portal360 Backend — Architecture Overview

Yeh document **pooray** `portal360-backend` NestJS app ko describe karta hai: entry point, shared infrastructure, aur `app.module` mein register har feature module ka role.

---

## 1. Stack aur shape

| Piece | Role |
|--------|------|
| **NestJS** | Modular monolith — har domain apna `*.module.ts` |
| **Prisma** | PostgreSQL ORM + migrations (`prisma/`) |
| **Redis** | Optional (`ENABLE_REDIS` unset / false by default): rate limits, Socket.IO adapter, BullMQ, tenant locks jab on ho |
| **BullMQ** | Background jobs (optional — Redis off par queues bhi off; `QueueFallbackModule` no-op) |
| **Winston** | Structured JSON logs to stdout |
| **Socket.IO** | Chat + notifications realtime (`main.ts` + adapters) |

**Entry:** `src/main.ts` — `AppModule` bootstrap, global `ValidationPipe`, CORS, Swagger (env-controlled), Socket.IO: **in-process** fan-out jab Redis off; **Redis adapter** jab `ENABLE_REDIS=1` (multi-instance).

**Config:** `src/config/configuration.ts` + `env.validation.ts` — `ConfigModule.forRoot` globally; env keys grouped under `database`, `redis`, `jwt`, `integrations`, `ai`, etc.

---

## 2. Har HTTP request par kya lagta hai (order)

Global providers in `app.module.ts`:

1. **`HttpExceptionFilter`** — errors → consistent HTTP responses  
2. **`RequestLoggingInterceptor`** — request logging  
3. **`TransformResponseInterceptor`** — optional response wrapping  
4. **`ThrottlerGuard`** — rate limit (`RATE_LIMIT_TTL_MS` / `RATE_LIMIT_MAX`)  
5. **`JwtAuthGuard`** — Bearer JWT; user `clientId` / role attach  
6. **`RolesGuard`** — `@Roles()` on controllers  

Controllers use `@CurrentUser()` for `AuthenticatedUser`.

---

## 3. Multi-tenancy aur database

- **Tenant:** `TenantModule` (global) — `TenantContextService` (AsyncLocalStorage) + `DistributedLockService` (Redis-backed jab `ENABLE_REDIS=1`; otherwise in-process / no distributed lock).  
- **Prisma:** `PrismaModule` (global) — `PrismaService` factory via `PrismaClientManager`; **`TenantPrismaInterceptor`** tenant context ko Prisma queries ke saath wire karta hai taake data **`clientId`** se isolate rahe.

Har “workspace” practically **`Client`** row + uske users/tasks/CRM waghera.

---

## 4. Infrastructure modules (app ke neeche)

| Module / area | Path | Kaam |
|----------------|------|------|
| **Redis** | `redis/` | ioredis client, Socket adapter helpers |
| **Queues** | `queue/` | BullMQ registration + workers; `queue-fallback` jab queues disabled |
| **Storage** | `storage/` | Azure Blob uploads, presigned URLs, encryption helpers |
| **Notifications** | `notifications/` | In-app / push style notification plumbing |
| **Email (legacy SMTP)** | `email/` | Separate from “Email Center” integrations |

---

## 5. Feature modules — `AppModule` ke hisaab se

Neeche wohi order hai jo `src/app.module.ts` mein `imports: []` mein hai (roughly boot / dependency order).

### 5.1 AI & copilot

| Module | Path | Kaam |
|--------|------|------|
| **AiAssistantModule** | `modules/ai-assistant/` | Workspace/page context ke saath chat; **AzureOpenAiService** (`common/services/azure-openai.module.ts`) |

### 5.2 Realtime & comms

| Module | Path | Kaam |
|--------|------|------|
| **ChatModule** | `chat/` | Tenant chat REST + socket fan-out |
| **CallsModule** | `calls/` | Call logs / telephony related APIs |
| **CommunicationModule** | `modules/communication/` | Broader comms (folders, files, etc. — domain-specific) |
| **EmailCenterModule** | `modules/email-center/` | Gmail/Outlook synced inbox, messages, shared mailboxes |

### 5.3 Identity, users, org

| Module | Path | Kaam |
|--------|------|------|
| **AuthModule** | `modules/auth/` | Register, login, refresh, invites, OAuth (Google), password reset |
| **UsersModule** | `modules/users/` | User profiles, directory (incl. admin views) |
| **ClientModule** | `modules/client/` | SaaS **Client** (tenant) CRUD / settings |
| **TeamModule** | `modules/team/` | Invites, membership, roles within client |

### 5.4 Core product — tasks & sheets

| Module | Path | Kaam |
|--------|------|------|
| **TasksModule** | `modules/tasks/` | Tasks, assignees, subtasks, logs; **imports WorkflowAutomationModule** for task-created triggers |
| **WorksheetsModule** | `modules/worksheets/` | Boards / worksheets |
| **ChecklistTemplatesModule** | `modules/checklist-templates/` | Reusable checklist definitions |
| **TaskTemplatesModule** | `modules/task-templates/` | Task blueprints |
| **RemindersModule** | `modules/reminders/` | Scheduled reminders |
| **MeetingsModule** | `modules/meetings/` | Meetings / calendar style entities |

### 5.5 CRM

| Module | Path | Kaam |
|--------|------|------|
| **CrmModule** | `modules/crm/` | Legacy leads / notes style CRM |
| **CrmV2Module** | `modules/crm-v2/` | Entities v2, contacts, ownership |
| **CrmActivitiesV2Module** | `modules/crm-activities-v2/` | Timeline activities (NOTE, TASK, MEETING, EMAIL_LOG) |
| **CrmSettingsV2Module** | `modules/crm-settings-v2/` | CRM v2 configuration |

### 5.6 Billing & platform admin

| Module | Path | Kaam |
|--------|------|------|
| **BillingModule** | `modules/billing/` | Stripe subscriptions, usage, webhooks |
| **AdminModule** | `modules/admin/` | Platform **ADMIN** tools (cross-tenant) |

### 5.7 Integrations & files

| Module | Path | Kaam |
|--------|------|------|
| **IntegrationsModule** | `modules/integrations/` | Xero, MYOB, QuickBooks, Gmail/Outlook OAuth, token crypto, sync jobs |
| **PiIntelligenceModule** | `modules/pi-intelligence/` | Intelligence / reporting helpers (domain-specific) |
| **ExternalAccountModule** | `modules/external-account/` | Linked external identities |
| **UserPersonalFilesModule** | `modules/user-personal-files/` | Per-user file storage |

### 5.8 Dashboard, reporting, feedback

| Module | Path | Kaam |
|--------|------|------|
| **DashboardModule** | `modules/dashboard/` | Aggregated dashboard APIs |
| **ReportsModule** | `modules/reports/` | Reports / exports |
| **FeedbackModule** | `modules/feedback/` | User feedback; optional forward to SaaS admin |

### 5.9 Workflow automation

| Module | Path | Kaam |
|--------|------|------|
| **WorkflowAutomationModule** | `modules/workflow-automation/` | Saved workflows (trigger + actions), **POST prompt-run** (one-shot interpret + execute), **POST draft-from-prompt** (AI/heuristic workflow JSON). **Redis required nahi** — execution Prisma + services (tasks, CRM, chat, send_email). Full AI parsing ke liye **`AZURE_OPENAI_*`** set karo; warna heuristics simple prompts par chal sakti hain. Depends: **AzureOpenAiModule**, **ChatModule**, **IntegrationsModule** (email send), **MeetingsModule** |

**REST prefixes:**

- ` /api/workflow-automation/*` — `WorkflowAutomationController`  
- ` /api/automation/*` — `AutomationFacadeController` (same service, spec-friendly aliases e.g. `manual-run`, `parse-prompt`)

---

## 6. Shared “common” layer

Path: `src/common/`

- **Guards:** `jwt-auth.guard.ts`, `roles.guard.ts`  
- **Decorators:** `current-user`, `roles`  
- **Filters:** `http-exception.filter.ts`  
- **Interceptors:** request logging, response transform  
- **Services:** `azure-openai.service.ts` (AI chat + workflow prompt interpretation jab configured ho)

---

## 7. Queues & cron (high level)

- **`@nestjs/schedule`** — `ScheduleModule.forRoot()` — cron-style jobs modules ke andar.  
- **BullMQ** — sirf jab **`ENABLE_REDIS=1`** aur **`ENABLE_QUEUES=1`** (ya equivalent): workers `queue/` tree mein (emails, notifications, integration-sync — exact names workers + registration files se dekho). Default local + prod templates mein Redis/queues **off** (`runtime-flags.ts`: `ENABLE_REDIS` unset ⇒ Redis disabled).

**Disable:** Redis off ya queues off par Bull imports skip, `QueueFallbackModule` no-op. **Workflow automation** is band hone par bhi DB-driven actions run karti hai (queues optional background ke liye).

---

## 8. API documentation

- Swagger: `main.ts` — production par default **band**; `ENABLE_SWAGGER_UI=true` se on.  
- Tags / bearer auth description `DocumentBuilder` mein defined.

---

## 9. Naya feature add karte waqt

1. Naya folder: `src/modules/<feature>/` — `*.module.ts`, `*.controller.ts`, `*.service.ts`, `dto/`.  
2. `AppModule` mein `imports` mein **FeatureModule** register karo.  
3. Agar DB change ho: `prisma/schema.prisma` + migration.  
4. Agar tenant-scoped data ho: queries **`clientId`** (actor se) se guard karo; global Prisma interceptor tenant context ke saath align rehta hai.

---

## 10. Har module kya karta hai — functionalities (detail)

Neeche har module ka **practical flow**: user / system kya trigger karta hai, service kya karti hai, kis data se baat hoti hai. HTTP global prefix: **`/api`** (`main.ts` → `setGlobalPrefix('api')`), isliye routes **`/api/<controller-path>`** form mein hain.

### 10.1 AiAssistantModule (`modules/ai-assistant/`)

- **Kya hai:** In-app copilot — current page + workspace context ke saath short answers.  
- **Kaise:** `POST` (chat) body mein question + optional page hints → `AzureOpenAiService.chat()` strict JSON `answer` + `suggestions`.  
- **Agar Azure configure na ho:** graceful fallback message (automation alag se heuristic se chal sakti hai).  
- **Related:** `common/services/azure-openai.service.ts` — same client workflow prompt interpretation bhi use karti hai.

### 10.2 NotificationsModule (`notifications/`)

- **Kya hai:** In-app notification inbox (per user + client-wide rows).  
- **Kaise:** `GET /notifications` list + pagination; `PATCH …/read` ek ko read; `POST read-all` sab.  
- **Data:** DB mein notification rows; realtime ke liye Socket.IO alag namespace (`main.ts` docs).

### 10.3 ChatModule (`chat/`)

- **Kya hai:** Tenant-wide team chat (default room `general`), persisted history.  
- **Kaise:** `GET /chat/messages` history; `POST /chat/messages` save + **Socket.IO** par `chat:message` fan-out — **Redis off:** same process mein `publishWs` → local handlers; **Redis on:** adapter + subscriber multi-instance.  
- **Roles:** `USER` + `CLIENT` dono read/post (policy service ke andar fine-grained checks ho sakti hain).

### 10.4 CallsModule (`calls/`)

- **Kya hai:** WebRTC / client call lifecycle se aane wale **call logs** (append + list).  
- **Kaise:** `GET /calls/logs` recent history (optional `entityId`); `POST /calls/logs` naya row.  
- **Use case:** CRM entity par calls track karna.

### 10.5 AuthModule (`modules/auth/`)

- **Kya hai:** Poori identity lifecycle — register, login, refresh, logout, password forgot/reset, change password, OTP signup flow, Google OAuth, 2FA enable/verify/disable.  
- **Kaise:** JWT access + refresh; invite tokens team flow se link.  
- **Controller:** `@Controller('auth')` — zyada tar `@Public()` routes phir guards baqi APIs par.

### 10.6 UsersModule (`modules/users/`)

- **Kya hai:** User profile, avatar, directory — **ADMIN** ko cross-tenant list jahan allow ho.  
- **Kaise:** Standard CRUD-style endpoints service layer se `User` + `Client` join.

### 10.7 ClientModule (`modules/client/`)

- **Kya hai:** **Tenant = `Client`** — company name, branding, subscription snapshot.  
- **Kaise:** `GET /client/me` current workspace; `PATCH` owner company update; logo upload storage par.  
- **Role:** `CLIENT` role bhi “me” dekh sakta hai; heavy updates sirf `USER` (owner).

### 10.8 TeamModule (`modules/team/`)

- **Kya hai:** Invites, members list, direct CLIENT user create, member remove.  
- **Kaise:** `POST /team/invite` email invite; `POST /team/members` direct account; `GET /team/members` list (portal policy se restrict).  
- **Note:** `CLIENT` JWT role = invited teammate; `CLIENT_PORTAL` alag policy (enumeration forbidden).

### 10.9 TasksModule (`modules/tasks/`)

- **Kya hai:** Core task system — worksheet par tasks, assignees, comments, attachments, checklist, timer, subtasks, logs.  
- **Kaise:** `POST /tasks` create; `GET` filter (status, worksheet, assignee, search); `PATCH` update; duplicate; comments; time entries; **create ke baad** `WorkflowAutomationService.handleTaskCreated` optional fire (saved automations).  
- **Data:** `Task`, `TaskAssignee`, `Comment`, `Attachment`, `ChecklistItem`, `TaskLog`, etc.

### 10.10 WorksheetsModule (`modules/worksheets/`)

- **Kya hai:** Boards / worksheets jahan tasks organize hote hain.  
- **Kaise:** `POST` create; `GET` list tenant/assignee ke hisaab se; `PATCH` / `DELETE`.  
- **Role:** create/update/delete zyada tar `USER`; list mein `CLIENT` bhi.

### 10.11 ChecklistTemplatesModule & TaskTemplatesModule

- **Kya hai:** Reusable **checklist lines** aur **task blueprints** (title/description/checklist seed).  
- **Kaise:** CRUD templates; tasks create karte waqt in templates ko reference kiya ja sakta hai (tasks module / DTO linkage).

### 10.12 RemindersModule (`modules/reminders/`)

- **Kya hai:** User reminders — due / follow-up style notifications ke liye data + triggers.  
- **Kaise:** CRUD + listing services; cron/queue agar module ne register ki ho to scheduled dispatch.

### 10.13 MeetingsModule (`modules/meetings/`)

- **Kya hai:** Client meetings (title, datetime, notes) — calendar-style rows.  
- **Kaise:** REST CRUD; **WorkflowAutomation** `schedule_meeting` action yahi service call karti hai.

### 10.14 CrmModule (`modules/crm/`) — legacy

- **Kya hai:** Pehle generation **leads** + lead notes/meetings JSON extended profile mein.  
- **Kaise:** Lead CRUD, notes add — naye features ke liye prefer **CrmV2** jahan possible.

### 10.15 CrmV2Module (`modules/crm-v2/`)

- **Kya hai:** **Entities** (companies/trusts), contacts, ownership links — modern CRM core.  
- **Kaise:** Entity search/create/update; contacts; permissions tenant-scoped.

### 10.16 CrmActivitiesV2Module (`modules/crm-activities-v2/`)

- **Kya hai:** Entity **timeline** — `NOTE`, `TASK`, `MEETING`, `EMAIL_LOG` activity types.  
- **Kaise:** `POST` create activity; list/filter by entity; UI timeline isi se paint hoti hai.  
- **Link:** Workflow prompt-run `crmTimelineNote` yahi table (`CrmActivityV2`) mein NOTE banata hai.

### 10.17 CrmSettingsV2Module (`modules/crm-settings-v2/`)

- **Kya hai:** CRM v2 configuration (custom fields attach points, labels, etc.).  
- **Kaise:** Settings read/update APIs — entities/contacts par custom field values alag module/tables.

### 10.18 BillingModule (`modules/billing/`)

- **Kya hai:** **Stripe** — plans, checkout, customer portal, webhooks se subscription sync.  
- **Kaise:** REST + webhook raw body verify; `Client` subscription fields update.

### 10.19 AdminModule (`modules/admin/`)

- **Kya hai:** Platform **ADMIN** only — cross-tenant support, user/client moderation style ops.  
- **Kaise:** `@Roles(ADMIN)` guards; sensitive lists/actions yahin centralized.

### 10.20 IntegrationsModule (`modules/integrations/`)

- **Kya hai:** Third-party **OAuth connections** + encrypted token storage + **sync jobs**.  
- **Providers (high level):** Xero, MYOB, QuickBooks (synced-data listing); Gmail/Outlook OAuth roots **email** send/receive ke liye; VerifyMY, etc. subfolders.  
- **Kaise:** `GET /integrations` connections; `GET /integrations/synced-data` paginated external cache (accounting providers); `POST` enqueue sync; disconnect.  
- **Workers:** Bull queues par heavy sync (queues on hon tab).

### 10.21 Email sub-routes (`integrations/email/` + `email-send`)

- **Kya hai:** Gmail/Outlook token-based **send**; inbox sync related controllers alag files.  
- **Kaise:** OAuth callback URLs env se; `EmailSendService` workflow automation bhi use karti hai jab action `send_email` ho.

### 10.22 EmailCenterModule (`modules/email-center/`)

- **Kya hai:** Synced **inbox** messages, threads, folders, shared mailboxes — client email hub.  
- **Kaise:** Import pipeline DB mein `EmailMessage`; optional auto CRM activity / task rules (mailbox settings).

### 10.23 CommunicationModule (`modules/communication/`)

- **Kya hai:** Communication center — folders/files/messages style domain (email center se overlap / complementary UI routes).  
- **Kaise:** Entity-scoped comms list/upload — exact endpoints controller se dekho.

### 10.24 DashboardModule (`modules/dashboard/`)

- **Kya hai:** Home dashboard aggregates — task counts, recent activity snippets, KPI-style bundles.  
- **Kaise:** Read-heavy services multiple Prisma queries combine karke ek response.

### 10.25 ReportsModule (`modules/reports/`)

- **Kya hai:** Exports / PDF-style / tabular reports (domain-specific report definitions).  
- **Kaise:** Parameterized `GET`/`POST` → async file generation ya direct buffer (report type ke hisaab se).

### 10.26 FeedbackModule (`modules/feedback/`)

- **Kya hai:** End-user feedback capture.  
- **Kaise:** `POST` feedback + optional image URLs; env par optional forward external SaaS admin.

### 10.27 ExternalAccountModule (`modules/external-account/`)

- **Kya hai:** User-linked **external** identities (OAuth provider accounts) management.  
- **Kaise:** Link/unlink flows integrations ke saath align.

### 10.28 UserPersonalFilesModule (`modules/user-personal-files/`)

- **Kya hai:** Per-user private files + **public share** links (tokenized download).  
- **Kaise:** Upload metadata DB + blob storage; public controller alag se token verify.

### 10.29 PiIntelligenceModule (`modules/pi-intelligence/`)

- **Kya hai:** Product-specific “intelligence” / scoring / suggestions APIs.  
- **Kaise:** Internal ML/rules — controller operations domain doc se align karo.

### 10.30 WorkflowAutomationModule (`modules/workflow-automation/`)

- **Kya hai:** (1) **Saved workflows** — trigger (`MANUAL`, `TASK_CREATED`, …) + action nodes (`create_task`, `send_email`, …). (2) **Prompt run** — natural language → AI/heuristic **single action plan** execute. (3) **Draft from prompt** — workflow JSON generate save/preview.  
- **Kaise:** `WorkflowAutomationService` — `runPrompt`: parallel AI plan + heuristic merge; `executeActionPlan` / graph executor saved defs par; task create par optional `crmTimelineNote` → `CrmActivityV2` NOTE.  
- **Env:** **`AZURE_OPENAI_*`** full AI + rich drafts; Redis **required nahi**. Gmail/Outlook **`send_email`** ke liye integrations OAuth; team chat actions Socket.IO par (Redis off par bhi same server clients ko events).  
- **Routes:** `/workflow-automation/*` aur mirror `/automation/*`.

### 10.31 StorageModule (`storage/`)

- **Kya hai:** Azure Blob — encrypted assets, presigned **opaque token** download.  
- **Kaise:** `GET /storage/assets/:assetId/:token` **public** route token verify karke stream (attachments, logos, etc.).

### 10.32 Redis, Queue, Prisma, Tenant (cross-cutting)

- **Redis:** optional — default **off** (`isRedisDisabled` in `src/config/runtime-flags.ts`). Jab on: caching, rate limit, socket adapter, Bull connection, distributed locks. Jab off: throttling / sockets / locks alternative paths (single-node friendly).  
- **Queues:** Bull jab Redis + queues enabled; warna `QueueFallbackModule` — background email/sync jobs queued nahi; **workflow automation** phir bhi synchronous paths se DB actions karti hai jahan design mein wired hai.  
- **Prisma:** saari persistent state; migrations `prisma/migrations`.  
- **Tenant ALS:** request-scoped context jo downstream Prisma / services use kar sakte hain.

---

## 11. Related docs (repo)

- `docs/PORTAL360-ANALYSIS-AND-PLAN.md`  
- `docs/LEGACY-SOLUTION-VS-PORTAL360-NEST.md`  

---

*Last updated: module-wise functionality section added; source of truth remains the codebase and Swagger.*
