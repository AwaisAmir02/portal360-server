# Portal360 rebuild — analysis, gaps, architecture, plan

## PHASE 1 — Legacy backend analysis

### Source availability

The **legacy Express–Mongo backend** is now in this repo as **`Our-Solution-Backend-main/`** (Express, Mongoose, `/api/V2`, Socket.IO). Use it for **behaviour reference** only; do **not** merge new features into that tree.

**Line-by-line mapping:** see **`docs/LEGACY-SOLUTION-VS-PORTAL360-NEST.md`** (CRM, tasks, worksheets, integrations, chat vs Nest, gaps).

**What we analyze:**

1. **`portal360-backend`** — NestJS + Prisma + PostgreSQL + Redis — **system of record** for new work.
2. **`Our-Solution-Backend-main`** — legacy routes/models and product behaviour to mirror where parity is required.
3. **Product requirements** — CRM, communication, integrations, tasks/kanban, roles, client portal.

### Current system — module-by-module (as implemented)

| Area | What exists today | Notes |
|------|-------------------|--------|
| **CRM** | `CrmLead` model + list/create; extended lead fields (name, email, tags, etc.) | No separate “Contact” entity; leads are tenant-scoped. No full activity timeline model beyond task logs / notifications. |
| **Communication** | `CommunicationFolder`, members, `CommunicationFile` (metadata + URL) | Not a full email inbox; file/folder sharing. Email transport: SendGrid (transactional), not threaded client email UI. |
| **Settings** | Env + `Client` / `User` profile fields; Stripe/billing config | No dedicated `OrganisationSettings` JSON table; permissions are coarse **role-based** (`ADMIN` / `USER` / `CLIENT`). |
| **Users & clients** | Register creates **owner `User` + `Client` + `Subscription`**; team **invites**; `CLIENT` role via invite | Client portal = JWT + `CLIENT` role + `clientId` scope. |
| **Accounting integrations** | **Xero / MYOB / QuickBooks**: OAuth, encrypted tokens, BullMQ sync, `SyncedExternalRecord` JSON store | **No** first-class `Invoice` / `Contact` tables mapped from Xero yet — sync stores **raw provider payloads** for replay/reporting; mapping to CRM/accounting domain is **Phase B** (see mapping layer). |
| **Tasks** | `Task` on `Worksheet`, assignee, checklist, comments, attachments, timer, time entries, `TaskLog` | Checklist items act as **lightweight sub-task** list; no nested `Subtask` model. |
| **Kanban** | Status enum drives columns | Statuses were `TODO` \| `IN_PROGRESS` \| `COMPLETED`; **`REVIEW` added** in migration for review column. Drag/drop is **frontend**; API PATCH `status`. |

---

## PHASE 2 — Issues & gaps (legacy-style product vs current backend)

### Architecture

- **Tight coupling** reduced vs monolith script, but **integrations → Prisma** still central; a **dedicated mapping layer** for Xero/MYOB → domain models is **not fully implemented** (sync writes JSON blobs).
- **Roles**: Product asks `SUPER_ADMIN`, `ORG_ADMIN`, `USER`, `CLIENT`; code has **`ADMIN`, `USER`, `CLIENT`** only — **naming and granularity differ** (platform admin vs org admin split missing).

### Data & validation

- **CRM**: No deduplicated “contact” entity; leads only.
- **Invoices**: No internal invoice table; Xero invoices only in `SyncedExternalRecord` if synced.
- **Permissions**: Feature-level flags (per org) **not** modeled (only roles).

### Security

- Tokens at rest: **AES-GCM** for integration tokens — good.
- Rate limits / audit log for admin actions — **partial** (task logs exist; not global audit stream).

### Performance

- Sync jobs are **queued** (BullMQ) — good for scale.
- Large JSON tables need **indexes** on query patterns (partially covered by `clientId, provider, resourceType`).

---

## PHASE 3 — Target architecture (NestJS)

```
src/
  modules/
    auth/ users/ client/ team/ billing/ admin/
    crm/ tasks/ worksheets/ communication/
    integrations/
      xero/ myob/ quickbooks/ verifymy/
      mapping/          # DTOs + mappers: XeroInvoice → InternalInvoiceView
    ...
  common/ guards/ interceptors/ filters/
  prisma/
  queue/ redis/
```

**Patterns:** controllers thin → services → repositories (where complexity warrants) → Prisma.  
**External APIs:** OAuth in provider services; HTTP/SDK behind a small client wrapper; **mapping** in `integrations/mapping`.

---

## PHASE 4 — Implementation plan (prioritised)

**Order:** **Tasks → Integrations → Communication** (then CRM polish, roles, etc.).

### Done / in progress (this repo)

- Auth (JWT, refresh, 2FA, 2-step login), team invites, billing/Stripe, tasks + logs + checklist, **multi-assignee** (`TaskAssignee`, `assignedToIds`), worksheets, CRM leads, communication folders/files, integration OAuth + sync + `SyncedExternalRecord`, Swagger, global error envelope.

### Phase A — Tasks (current focus)

1. Apply migrations: `task_status_review`, **`task_multi_assignees`** → `npx prisma migrate deploy` (or `migrate dev`).
2. Remaining parity (optional): **SubTask** model vs checklist-only; **per-worksheet custom statuses**; **billing fields** on task if required.

### Phase B — Integrations (after tasks)

1. **Mapping layer (incremental):** TypeScript types + functions: `mapXeroInvoiceToLedgerRow()` → store in `SyncedExternalRecord` or future `AccountingDocument` table.
2. Multi-org / primary company selection if product requires (legacy had `XeroCompanyConnection` patterns).

### Phase C — Communication (after integrations)

- **Email threads** (optional) vs transactional only; deepen folder/file flows as needed.

### Cross-cutting (schedule as needed)

- **CRM:** `CrmActivity` or notes timeline table if product needs audit trail beyond tasks.
- **Roles:** Decide: rename `ADMIN`→`SUPER_ADMIN`, add `ORG_ADMIN`, or keep three roles and map product language in UI.
- **Internal invoice / document** models if accounting firms need merged view.
- **Organisation settings** JSON + validation DTOs.

### Client portal (already supported in API shape)

- `CLIENT` can list/update assigned tasks (status); extend with invoice read when internal invoice model exists.

---

## PHASE 5 — Code added in this pass

- **`TaskStatus.REVIEW`** + SQL migration for PostgreSQL enum.
- **`TaskAssignee`** + `assignedToIds` on task create/update; client list/filter uses assignee membership.
- **`docs/LEGACY-SOLUTION-VS-PORTAL360-NEST.md`** for legacy vs Nest mapping (legacy tree in `Our-Solution-Backend-main/`).

---

## How to use the legacy backend next time

If you restore the legacy repo **into a sibling folder** (read-only), repeat Phase 1 by:

1. Listing routes and Mongo models.
2. Mapping each to Prisma models above.
3. Recording differences in a short appendix here.
