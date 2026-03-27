# Legacy (`Our-Solution-Backend-main`) vs Portal360 Nest — mapping & gaps

**Source:** `Our-Solution-Backend-main/` (Express, MongoDB, Mongoose, `/api/V2`, Socket.IO).  
**Target:** `src/` (NestJS, Prisma, PostgreSQL, Redis, `/api`).

### Delivery order (agreed)

1. **Tasks** — parity and task-domain features first.  
2. **Integrations** — OAuth, sync, mapping to domain where needed.  
3. **Communication** — folders/files, then richer comms if required.  
4. **CRM, roles, etc.** — follow after the above unless a release forces a hotfix.

---

## 1. Stack & routing

| | Legacy | Nest (current) |
|---|--------|----------------|
| API prefix | `/api/V2` | `/api` |
| DB | Mongo (tenant connections) | PostgreSQL + `clientId` tenant |
| Realtime | Socket.IO (chat + notifications) | Socket.IO `/notifications` + BullMQ |
| Docs | Markdown in `documentation/` | Swagger `/api/docs` (`useGlobalPrefix: true`) |

---

## 2. CRM & leads

| Legacy (`Lead.model.js`) | Nest |
|--------------------------|------|
| firstName, lastName, email, phone, companyName | `CrmLead` — aligned |
| Status enum: NEW → CLOSED_WON / CLOSED_LOST | **`CrmLeadStatus`** Prisma enum + DTOs; **`statusHistory`** JSON + **`nextFollowUpAt`** / **`lastContactedAt`** |
| `statusHistory[]`, `nextFollowUp`, `lastContacted`, `turnover`, `financialNotes` | **Status history + follow-up dates** on `CrmLead`; `turnover` / `financialNotes` not modeled yet |
| `entities[]` (enrichment) | **Not in Nest** — add if product needs |
| Soft delete (`isDeleted`) | Can align with soft-delete pattern if required |

**Contacts:** Legacy has `contactModule` (separate from Lead). Nest has **CRM leads only** — no separate **Contact** collection yet.

---

## 3. Tasks & worksheets

| Legacy (`task.model.js`) | Nest (`Task`) |
|--------------------------|---------------|
| `taskName` | `title` |
| `status`: `{ id, name }` (flexible / worksheet-driven) | `TaskStatus` enum (TODO, IN_PROGRESS, REVIEW, COMPLETED) |
| **`assignedTo` — array** (multiple assignees) | **`TaskAssignee`** + `assignedToIds` on create/update; **`assignedTo`** = primary (first id) |
| **`subtasks`** → `SubTask` refs | **No** `SubTask` model — **ChecklistItem** only |
| `taskChecklistItems` embedded | `ChecklistItem` table — same idea |
| `billingMode`, `totalBillableHours`, `billingItems`, `isBillingFinalized` | **Not** on Nest `Task` — **gap** if billing-on-task is required |
| `endDateHistory[]` | Not in Nest — use `TaskLog` / audit if needed |
| `emailId`, `fileUrl` on task | Nest uses **Attachment** / separate fields — similar capability, different shape |

**Worksheets:** Legacy has `wsStatus` / custom statuses per worksheet (`statusWithWksheet.model.js`). Nest has `Worksheet` but **no per-worksheet status config** — kanban columns may need this for parity.

---

## 4. Communication center

| Legacy | Nest |
|--------|------|
| `communicationCenterModule` + Azure file storage | `CommunicationFolder` / `CommunicationFile` (URL metadata) |
| `chat-appModule` — rooms, messages | **Not** ported — only **notifications** + comm folders |
| Outlook / Gmail modules | **Not** in Nest (SendGrid transactional only) |

**File center (legacy):** Legacy tree may expose a dedicated **file center** module (uploads, folders) distinct from chat. Nest today uses **`CommunicationFolder` / `CommunicationFile`** for client-visible file sharing — **not** a one-to-one copy of legacy file center. After **Tasks → CRM → Communication** parity passes, diff legacy file-center routes/models against `src/modules/communication/` and decide merge vs separate **FileCenter** module.

---

## 5. Integrations (accounting)

| Legacy | Nest |
|--------|------|
| `xero-apiModule`, `Controller/xero.controller.js`, MYOB docs | `integrations/xero`, `myob`, `quickbooks` — OAuth + sync + `SyncedExternalRecord` |
| Multi company / primary Xero org (`XeroCompanyConnection`, `setFileStatus`) | Single connection per provider per client — **multi-org selection** = product decision |
| Email + Xero in `Email/xero.controller.js` | Not merged — Nest keeps accounting sync separate from email |

**Mapping:** Nest keeps **raw JSON** in `SyncedExternalRecord` and exposes **`summary`** + **`detail`** (typed projections: Xero invoice/contact, MYOB customer/supplier, QuickBooks company/customer/invoice) via `src/modules/integrations/mapping/`. First-class **Invoice/Contact tables** in Postgres remain a **product decision** if you need SQL reporting beyond synced JSON.

---

## 6. Other legacy modules (not in Nest yet)

- **Outlook** (`outlookModule`) — OAuth, calendar, sync  
- **Google** (`googleModule`) — Gmail, etc.  
- **Verifime** (`verifimeModule`) — Nest has **VerifyMy status stub** only  
- **Signature / eSign** (`Signature/`)  
- **AI** (`AI/`, `email-ai-client-detection/`)  
- **ABN bulk import** (`abn-bulk-import/`)  
- **Notes** (`notesModule`) — separate from task comments?  
- **Permissions** (`permission.controller.js`, `Acess.middleware.js`) — **granular** vs Nest **role guards** |

---

## 7. Auth & roles

| Legacy | Nest |
|--------|------|
| JWT + org context | JWT + `clientId` + roles |
| Fine-grained permission API | `ADMIN` / `USER` / `CLIENT` |

Product asks **SUPER_ADMIN / ORG_ADMIN** — **not** in either enum literally; Nest uses **ADMIN** as platform.

---

## 8. Prioritised “proper” work (Nest side)

**Sequence:** tasks → integrations → communication (see top of this doc).

1. **Tasks (remaining):** **SubTask** model vs checklist-only; **billing fields** on task if needed; **per-worksheet custom statuses** if Kanban must match legacy. (**Multiple assignees** — done via `TaskAssignee` + `assignedToIds`.)  
2. **Integrations:** Xero/MYOB **mapping layer** from `SyncedExternalRecord` → read models / future `AccountingDocument` table.  
3. **Communication:** Deepen folder/file flows; email threads only if product needs.  
4. **CRM:** Align `CrmLead` status with legacy enum + optional `statusHistory` / follow-up fields if needed.  
5. **Worksheets / Kanban:** Document fixed enum + **REVIEW** vs worksheet-driven columns.  
6. **Chat / Outlook / Google:** Only if product requires — after core integrations.

---

## 9. How to use this doc

When implementing a feature, **open the matching legacy file** under `Our-Solution-Backend-main/src/` for behaviour, then implement in Nest with **Prisma + DTOs + tests**, not copy-paste.
