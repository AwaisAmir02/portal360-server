import { randomBytes } from 'crypto';
import type { Db, Document } from 'mongodb';
import { ObjectId } from 'mongodb';
import type { Prisma, PrismaClient } from '@prisma/client';
import { IntegrationProvider, UserRole } from '@prisma/client';
import type { MigrateConfig } from './lib/config';
import { IdMap } from './lib/id-map';
import { migrateTokenToV2 } from './lib/legacy-crypto';
import {
  billingCycleFromPeriod,
  mapEntityStatus,
  mapPlanCode,
  mapEntityType,
  mapLeadStatus,
  mapSignupProvider,
  mapSubscriptionStatus,
  mapTaskPriority,
  mapTaskStatus,
  mapUserRole,
  slugFromDbName,
  xeroCollectionToProvider,
} from './lib/mappers';

export type TenantStats = Record<string, number>;

function oid(v: unknown): string {
  if (!v) return '';
  if (v instanceof ObjectId) return v.toString();
  return String(v);
}

function pickDate(v: unknown): Date | undefined {
  if (!v) return undefined;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function newCuid(): string {
  return `cm${Date.now().toString(36)}${randomBytes(6).toString('hex')}`;
}

const TASK_BATCH_SIZE = 250;

async function loadRoleMap(db: Db): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const roles = await db.collection('roles').find({}).toArray();
  for (const r of roles) {
    map.set(oid(r._id), String(r.role || ''));
  }
  return map;
}

async function loadStatusMap(db: Db): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const statuses = await db.collection('status').find({}).toArray();
  for (const s of statuses) {
    map.set(oid(s._id), String(s.name || s.status || ''));
  }
  return map;
}

async function loadPriorityMap(db: Db): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const rows = await db.collection('priorities').find({}).toArray();
  for (const p of rows) {
    map.set(oid(p._id), String(p.name || p.priority || ''));
  }
  return map;
}

function entityAddress(org: Document) {
  const addr = (org.registeredAddress || {}) as Document;
  return {
    street: addr.streetAddress ? String(addr.streetAddress) : undefined,
    suburb: addr.suburb ? String(addr.suburb) : undefined,
    state: addr.state ? String(addr.state) : undefined,
    postcode: addr.postcode ? String(addr.postcode) : undefined,
    country: addr.country ? String(addr.country) : 'Australia',
  };
}

async function resolveUniqueEmail(
  prisma: PrismaClient,
  email: string,
  tenantSlug: string,
): Promise<string> {
  const normalized = email.toLowerCase().trim();
  const existing = await prisma.user.findUnique({ where: { email: normalized } });
  if (!existing) return normalized;
  const [local, domain] = normalized.split('@');
  if (!domain) return `${local}+${tenantSlug}@migration.local`;
  return `${local}+${tenantSlug}@${domain}`;
}

export async function migrateTenant(
  prisma: PrismaClient,
  db: Db,
  dbName: string,
  config: MigrateConfig,
): Promise<TenantStats> {
  const stats: TenantStats = {};
  const inc = (k: string, n = 1) => {
    stats[k] = (stats[k] || 0) + n;
  };

  const idMap = new IdMap(prisma, dbName);
  if (!config.dryRun) await idMap.init();

  const roleMap = await loadRoleMap(db);
  const statusMap = await loadStatusMap(db);
  const priorityMap = await loadPriorityMap(db);

  const slug = slugFromDbName(dbName);
  let clientId = idMap.get('client', dbName);
  if (!clientId && !config.dryRun) {
    const existing = await prisma.client.findUnique({ where: { slug } });
    if (existing) {
      clientId = existing.id;
      await idMap.set('client', dbName, clientId);
    }
  }

  if (
    config.skipCompleted &&
    idMap.get('migration_status', 'core') === 'complete' &&
    !config.xeroOnly
  ) {
    inc('skipped_already_migrated');
    return stats;
  }

  if (config.xeroOnly) {
    if (!clientId) {
      inc('skipped_no_client');
      return stats;
    }
    if (idMap.get('migration_status', 'xero') === 'complete') {
      inc('skipped_xero_already_done');
      return stats;
    }
    const client = await prisma.client.findUnique({
      where: { id: clientId },
      select: { ownerId: true },
    });
    if (!client?.ownerId) {
      inc('skipped_no_owner');
      return stats;
    }
    return migrateIntegrationsAndCache(
      prisma,
      db,
      dbName,
      config,
      stats,
      inc,
      clientId,
      client.ownerId,
    );
  }

  const users = await db
    .collection('users')
    .find({ isDeleted: { $ne: true } })
    .toArray();
  if (!users.length) {
    inc('skipped_empty_tenant');
    return stats;
  }

  const ownerCandidate =
    users.find((u) => roleMap.get(oid(u.role)) === 'superadmin') || users[0];
  const ownerLegacyId = oid(ownerCandidate._id);
  const tenantLabel =
    String(ownerCandidate.company || ownerCandidate.email || dbName).slice(0, 80) ||
    dbName;

  // ── Client + owner user ───────────────────────────────────────────────────
  let ownerUserId = idMap.get('user', ownerLegacyId);
  if (!ownerUserId && !config.dryRun) {
    const email = await resolveUniqueEmail(
      prisma,
      String(ownerCandidate.email),
      slug,
    );
    const { role, memberKind } = mapUserRole(
      roleMap.get(oid(ownerCandidate.role)),
      ownerCandidate.isInternal as boolean | undefined,
    );
    const created = await prisma.user.create({
      data: {
        email,
        passwordHash: String(ownerCandidate.password || ''),
        firstName: String(ownerCandidate.firstName || ''),
        lastName: String(ownerCandidate.lastName || ''),
        fullName: `${ownerCandidate.firstName || ''} ${ownerCandidate.lastName || ''}`.trim(),
        phone: ownerCandidate.phone ? String(ownerCandidate.phone) : null,
        profileImage: ownerCandidate.avatar ? String(ownerCandidate.avatar) : null,
        role,
        memberKind,
        signupAuthProvider: mapSignupProvider(
          ownerCandidate.signup_source as string | undefined,
        ),
        isActive: ownerCandidate.isActive !== false,
        profileCompleted: true,
        createdAt: pickDate(ownerCandidate.createdAt) || new Date(),
      },
    });
    ownerUserId = created.id;
    await idMap.set('user', ownerLegacyId, ownerUserId);
    inc('users');
  } else if (ownerUserId) {
    inc('users_skipped');
  } else {
    inc('users_dry');
  }

  if (!clientId && ownerUserId && !config.dryRun) {
    const client = await prisma.client.create({
      data: {
        name: tenantLabel,
        slug,
        ownerId: ownerUserId,
        companyPhone: ownerCandidate.phone ? String(ownerCandidate.phone) : null,
        tradingName: ownerCandidate.company ? String(ownerCandidate.company) : null,
        onboardingCompletedAt: new Date(),
      },
    });
    clientId = client.id;
    await idMap.set('client', dbName, clientId);
    await prisma.user.update({
      where: { id: ownerUserId },
      data: { clientId },
    });
    inc('clients');
  } else if (clientId) {
    inc('clients_skipped');
  }

  if (!clientId) {
    inc('dry_run_no_client');
    return stats;
  }
  const cid = clientId;

  // Remaining users
  for (const u of users) {
    const lid = oid(u._id);
    if (lid === ownerLegacyId) {
      if (!config.dryRun) {
        await prisma.user.update({
          where: { id: ownerUserId! },
          data: { clientId: cid },
        });
      }
      continue;
    }
    if (idMap.get('user', lid)) {
      inc('users_skipped');
      continue;
    }
    if (config.dryRun) {
      inc('users_dry');
      continue;
    }
    const email = await resolveUniqueEmail(prisma, String(u.email), slug);
    const { role, memberKind } = mapUserRole(
      roleMap.get(oid(u.role)),
      u.isInternal as boolean | undefined,
    );
    const created = await prisma.user.create({
      data: {
        email,
        passwordHash: String(u.password || ''),
        firstName: String(u.firstName || ''),
        lastName: String(u.lastName || ''),
        role,
        memberKind,
        clientId: role === UserRole.ADMIN ? null : cid,
        signupAuthProvider: mapSignupProvider(u.signup_source as string | undefined),
        isActive: u.isActive !== false,
        createdAt: pickDate(u.createdAt) || new Date(),
      },
    });
    await idMap.set('user', lid, created.id);
    inc('users');
  }

  // ── Subscription ──────────────────────────────────────────────────────────
  const sub = await db.collection('subscriptions').findOne({});
  if (sub && !config.dryRun) {
    const planDetails = sub.planDetails as Document | undefined;
    const planCode = mapPlanCode(
      planDetails?.name as string | undefined,
      planDetails?.period as string | undefined,
    );
    const plan = await prisma.plan.findUnique({
      where: { code: planCode },
    });
    if (plan) {
      const end =
        pickDate(sub.currentPeriodEnd) ||
        pickDate(sub.trialEndsAt) ||
        new Date(Date.now() + 30 * 86400000);
      const start = pickDate(sub.createdAt) || new Date();
      await prisma.subscription.upsert({
        where: { clientId: cid },
        create: {
          clientId: cid,
          planId: plan.id,
          status: mapSubscriptionStatus(sub.status as string | undefined),
          billingCycle: billingCycleFromPeriod(
            (sub.planDetails as Document | undefined)?.period as string | undefined,
          ),
          stripeSubscriptionId:
            sub.stripeSubscriptionId
              ? String(sub.stripeSubscriptionId)
              : ['active', 'trialing', 'past_due'].includes(
                    String(sub.status || '').toLowerCase(),
                  )
                ? 'legacy:migrated'
                : null,
          startDate: start,
          endDate: end,
          currentPeriodStart: start,
          currentPeriodEnd: end,
        },
        update: {
          planId: plan.id,
          status: mapSubscriptionStatus(sub.status as string | undefined),
          billingCycle: billingCycleFromPeriod(
            (sub.planDetails as Document | undefined)?.period as string | undefined,
          ),
          stripeSubscriptionId:
            sub.stripeSubscriptionId
              ? String(sub.stripeSubscriptionId)
              : ['active', 'trialing', 'past_due'].includes(
                    String(sub.status || '').toLowerCase(),
                  )
                ? 'legacy:migrated'
                : null,
          currentPeriodEnd: end,
        },
      });
      inc('subscriptions');
    }
  }

  // ── Worksheets ──────────────────────────────────────────────────────────────
  const worksheets = await db
    .collection('worksheets')
    .find({ isDeleted: { $ne: true } })
    .toArray();
  for (const ws of worksheets) {
    const lid = oid(ws._id);
    if (idMap.get('worksheet', lid)) {
      inc('worksheets_skipped');
      continue;
    }
    if (config.dryRun) {
      inc('worksheets_dry');
      continue;
    }
    const created = await prisma.worksheet.create({
      data: {
        name: String(ws.worksheetName || ws.name || 'Worksheet'),
        description: ws.description ? String(ws.description) : null,
        clientId: cid,
        createdBy: ownerUserId!,
        createdAt: pickDate(ws.createdAt) || new Date(),
      },
    });
    await idMap.set('worksheet', lid, created.id);
    inc('worksheets');
  }

  let defaultWorksheetId = worksheets.length
    ? idMap.get('worksheet', oid(worksheets[0]._id))
    : undefined;
  if (!defaultWorksheetId && !config.dryRun) {
    const created = await prisma.worksheet.create({
      data: {
        name: 'Migrated Worksheet',
        clientId: cid,
        createdBy: ownerUserId!,
      },
    });
    defaultWorksheetId = created.id;
    inc('worksheets');
  }

  // ── CRM entities (organisations) ────────────────────────────────────────────
  const orgs = await db
    .collection('organisations')
    .find({ isDeleted: { $ne: true } })
    .toArray();

  async function migrateOrg(org: Document, parentId?: string) {
    const lid = oid(org._id);
    if (idMap.get('organisation', lid)) {
      inc('entities_skipped');
      return;
    }
    if (config.dryRun) {
      inc('entities_dry');
      return;
    }
    const addr = entityAddress(org);
    const created = await prisma.crmEntityV2.create({
      data: {
        clientId: cid,
        entityName: String(org.entityName || 'Unnamed'),
        tradingName: org.tradingName ? String(org.tradingName) : null,
        entityType: mapEntityType(org.entityType as string | undefined),
        status: mapEntityStatus(org.clientStatus as string | undefined),
        email: org.email ? String(org.email) : null,
        abn: org.abn ? String(org.abn) : null,
        acn: org.acn ? String(org.acn) : null,
        tfn: org.tfn ? String(org.tfn) : null,
        xeroContactId: org.xeroContactId ? String(org.xeroContactId) : null,
        street: addr.street,
        suburb: addr.suburb,
        state: addr.state,
        postcode: addr.postcode,
        country: addr.country,
        createdById: ownerUserId!,
        createdAt: pickDate(org.createdAt) || new Date(),
      },
    });
    await idMap.set('organisation', lid, created.id);
    inc('entities');

    const children = (org.childCompanies || []) as Document[];
    for (const child of children) {
      await migrateOrg(child, created.id);
    }
  }

  for (const org of orgs) {
    await migrateOrg(org);
  }

  // ── Contacts ────────────────────────────────────────────────────────────────
  const contacts = await db
    .collection('contacts')
    .find({ isDeleted: { $ne: true } })
    .toArray()
    .catch(() => []);
  for (const c of contacts) {
    const lid = oid(c._id);
    if (idMap.get('contact', lid)) {
      inc('contacts_skipped');
      continue;
    }
    if (config.dryRun) {
      inc('contacts_dry');
      continue;
    }
    const entityId = c.organisation
      ? idMap.get('organisation', oid(c.organisation))
      : (await prisma.crmEntityV2.findFirst({ where: { clientId: cid } }))?.id;
    const email = c.email ? String(c.email) : `contact+${lid}@migration.local`;
    const createdContact = await prisma.crmContactV2.create({
      data: {
        clientId: cid,
        entityId: entityId ?? null,
        firstName: c.firstName ? String(c.firstName) : 'Contact',
        lastName: c.lastName ? String(c.lastName) : '',
        email,
        phone: c.phoneNumber ? String(c.phoneNumber) : '',
        createdById: ownerUserId!,
        createdAt: pickDate(c.createdAt) || new Date(),
      },
    });
    await idMap.set('contact', lid, createdContact.id);
    inc('contacts');
  }

  // ── Leads ───────────────────────────────────────────────────────────────────
  const leads = await db
    .collection('leads')
    .find({ isDeleted: { $ne: true } })
    .toArray()
    .catch(() => []);
  for (const lead of leads) {
    const lid = oid(lead._id);
    if (idMap.get('lead', lid)) {
      inc('leads_skipped');
      continue;
    }
    if (config.dryRun) {
      inc('leads_dry');
      continue;
    }
    const title =
      `${lead.firstName || ''} ${lead.lastName || ''}`.trim() ||
      String(lead.companyName || 'Lead');
    const created = await prisma.crmLead.create({
      data: {
        clientId: cid,
        title,
        status: mapLeadStatus(lead.status as string | undefined),
        firstName: lead.firstName ? String(lead.firstName) : null,
        lastName: lead.lastName ? String(lead.lastName) : null,
        email: lead.email ? String(lead.email) : null,
        phone: lead.phone ? String(lead.phone) : null,
        companyName: lead.companyName ? String(lead.companyName) : null,
        source: lead.source ? String(lead.source) : null,
        notes: lead.notes ? String(lead.notes) : null,
        nextFollowUpAt: pickDate(lead.nextFollowUp),
        lastContactedAt: pickDate(lead.lastContacted),
        statusHistory: lead.statusHistory ?? undefined,
        createdAt: pickDate(lead.createdAt) || new Date(),
      },
    });
    await idMap.set('lead', lid, created.id);
    inc('leads');
  }

  // ── Tasks (batched createMany for speed) ────────────────────────────────────
  const tasks = await db
    .collection('tasks')
    .find({ isDeleted: { $ne: true } })
    .toArray();

  const tasksToMigrate = tasks.filter((task) => !idMap.get('task', oid(task._id)));
  inc('tasks_skipped', tasks.length - tasksToMigrate.length);

  if (config.dryRun) {
    inc('tasks_dry', tasksToMigrate.length);
  } else {
    for (let i = 0; i < tasksToMigrate.length; i += TASK_BATCH_SIZE) {
      const slice = tasksToMigrate.slice(i, i + TASK_BATCH_SIZE);
      const taskRows: Prisma.TaskCreateManyInput[] = [];
      const mapEntries: Array<{ legacyId: string; prismaId: string }> = [];
      const assigneeRows: Array<{ taskId: string; userId: string }> = [];
      const checklistRows: Array<{
        taskId: string;
        text: string;
        isCompleted: boolean;
      }> = [];

      for (const task of slice) {
        const lid = oid(task._id);
        const wsId =
          idMap.get('worksheet', oid(task.worksheetId)) || defaultWorksheetId;
        if (!wsId) continue;

        const statusDoc = task.status as Document | undefined;
        const statusName = statusDoc?.id
          ? statusMap.get(String(statusDoc.id))
          : statusDoc?.name
            ? String(statusDoc.name)
            : undefined;

        const assigneeIds = Array.isArray(task.assignedTo)
          ? (task.assignedTo as unknown[])
              .map((a) => idMap.get('user', oid(a)))
              .filter((x): x is string => Boolean(x))
          : [];

        const newId = newCuid();
        mapEntries.push({ legacyId: lid, prismaId: newId });

        taskRows.push({
          id: newId,
          title: String(task.taskName || 'Task').slice(0, 500),
          description: task.description ? String(task.description) : null,
          status: mapTaskStatus(statusName),
          priority: mapTaskPriority(
            priorityMap.get(oid(task.priority)) ||
              (task.priority as Document | undefined)?.name,
          ),
          dueDate: pickDate(task.endDate),
          startDate: pickDate(task.startDate),
          endDate: pickDate(task.endDate),
          assignedTo: assigneeIds[0] || null,
          worksheetId: wsId,
          createdBy: ownerUserId!,
          clientId: cid,
          isLodgement: Boolean(task.isLodgement),
          isRecurring: Boolean(task.isRecurring),
          recurrenceRule: task.isRecurring
            ? {
                frequency: task.recurringFrequency,
                remaining: task.recurringRemaining,
                lastRecurredAt: task.lastRecurredAt,
              }
            : undefined,
          billingMode: task.billingMode ? String(task.billingMode) : 'time',
          isBillingFinalized: Boolean(task.isBillingFinalized),
          isDeleted: false,
          createdAt: pickDate(task.createdAt) || new Date(),
        });

        for (const userId of assigneeIds) {
          assigneeRows.push({ taskId: newId, userId });
        }
        if (Array.isArray(task.taskChecklistItems)) {
          for (const item of task.taskChecklistItems as Document[]) {
            checklistRows.push({
              taskId: newId,
              text: String(item.itemName || item.text || 'Item').slice(0, 500),
              isCompleted: Boolean(item.isCompleted),
            });
          }
        }
      }

      if (taskRows.length) {
        await prisma.task.createMany({ data: taskRows, skipDuplicates: true });
        await idMap.setMany('task', mapEntries);
        inc('tasks', taskRows.length);
      }
      if (assigneeRows.length) {
        await prisma.taskAssignee.createMany({
          data: assigneeRows,
          skipDuplicates: true,
        });
      }
      if (checklistRows.length) {
        await prisma.checklistItem.createMany({
          data: checklistRows,
        });
      }
    }
  }

  // ── Subtasks ────────────────────────────────────────────────────────────────
  const subtasks = await db
    .collection('subtasks')
    .find({ isDeleted: { $ne: true } })
    .toArray()
    .catch(() => []);
  for (const st of subtasks) {
    const taskId = idMap.get('task', oid(st.taskId));
    if (!taskId || config.dryRun) continue;
    await prisma.taskSubtask.create({
      data: {
        taskId,
        title: String(st.subTask || st.title || 'Subtask'),
        dueDate: pickDate(st.dueDate),
        isComplete: Boolean(st.isComplete),
        orderIndex: Number(st.order || 0),
      },
    });
    inc('subtasks');
  }

  await migrateIntegrationsAndCache(
    prisma,
    db,
    dbName,
    config,
    stats,
    inc,
    cid,
    ownerUserId!,
  );

  // ── Task comments ─────────────────────────────────────────────────────────
  const comments = await db
    .collection('comments')
    .find({ isDeleted: { $ne: true } })
    .toArray()
    .catch(() => []);
  for (const c of comments) {
    const taskId = idMap.get('task', oid(c.taskId));
    const userId = idMap.get('user', oid(c.userId)) || ownerUserId;
    if (!taskId || !userId || config.dryRun) continue;
    try {
      await prisma.comment.create({
        data: {
          taskId,
          userId,
          content: String(c.content || c.comment || c.text || ''),
          createdAt: pickDate(c.createdAt) || new Date(),
        },
      });
      inc('comments');
    } catch {
      inc('comments_skipped');
    }
  }

  // ── Communication folders ───────────────────────────────────────────────────
  const folders = await db
    .collection('folders')
    .find({ isDeleted: { $ne: true } })
    .toArray()
    .catch(() => []);
  for (const folder of folders) {
    const lid = oid(folder._id);
    if (idMap.get('folder', lid)) continue;
    if (config.dryRun) {
      inc('folders_dry');
      continue;
    }
    const created = await prisma.communicationFolder.create({
      data: {
        clientId: cid,
        name: String(folder.name || folder.folderName || 'Folder'),
        description: folder.description ? String(folder.description) : null,
        createdById: ownerUserId!,
        createdAt: pickDate(folder.createdAt) || new Date(),
      },
    });
    await idMap.set('folder', lid, created.id);
    inc('folders');
  }

  if (!config.dryRun && !config.xeroOnly) {
    await idMap.set('migration_status', 'core', 'complete');
  }

  return stats;
}

async function flushSyncedBatch(
  prisma: PrismaClient,
  batch: Array<{
    clientId: string;
    provider: IntegrationProvider;
    resourceType: string;
    externalId: string;
    payload: Document;
    syncedAt: Date;
  }>,
): Promise<void> {
  const INSERT_CHUNK = 400;
  for (let i = 0; i < batch.length; i += INSERT_CHUNK) {
    const slice = batch.slice(i, i + INSERT_CHUNK);
    await prisma.syncedExternalRecord.createMany({
      data: slice,
      skipDuplicates: true,
    });
  }
}

async function migrateIntegrationsAndCache(
  prisma: PrismaClient,
  db: Db,
  dbName: string,
  config: MigrateConfig,
  stats: TenantStats,
  inc: (k: string, n?: number) => void,
  cid: string,
  ownerUserId: string,
): Promise<TenantStats> {
  // ── Xero / MYOB / QB integration tokens ───────────────────────────────────
  const v2EncKey = process.env.INTEGRATION_ENCRYPTION_KEY?.trim();
  const legacyEncKey = process.env.FILE_ENCRYPTION_KEY?.trim();

  const xeroCompanies = await db
    .collection('xero_company_connections')
    .find({ isDeleted: { $ne: true } })
    .toArray()
    .catch(() => []);

  if (xeroCompanies.length && v2EncKey && !config.dryRun) {
    const primary = (xeroCompanies as any[]).find((x) => x.isPrimary) || xeroCompanies[0];
    const accessEnc = migrateTokenToV2(
      primary.accessToken as string,
      legacyEncKey,
      v2EncKey,
    );
    const refreshEnc = migrateTokenToV2(
      primary.refreshToken as string,
      legacyEncKey,
      v2EncKey,
    );
    if (accessEnc) {
      await prisma.integrationConnection.upsert({
        where: {
          clientId_provider: { clientId: cid, provider: 'XERO' },
        },
        create: {
          clientId: cid,
          provider: 'XERO',
          connectedByUserId: ownerUserId,
          accessTokenEnc: accessEnc,
          refreshTokenEnc: refreshEnc,
          tokenExpiresAt: pickDate(primary.tokenExpiry),
          externalOrgId: primary.tenantId ? String(primary.tenantId) : null,
          externalOrgName: primary.tenantName ? String(primary.tenantName) : null,
          metadata: { migratedFrom: dbName },
        },
        update: {
          accessTokenEnc: accessEnc,
          refreshTokenEnc: refreshEnc,
          tokenExpiresAt: pickDate(primary.tokenExpiry),
        },
      });
      inc('integration_connections');
    }

    for (const xc of xeroCompanies) {
      await prisma.xeroCompanyConnection.upsert({
        where: {
          clientId_tenantId: {
            clientId: cid,
            tenantId: String(xc.tenantId),
          },
        },
        create: {
          clientId: cid,
          userId: ownerUserId,
          tenantId: String(xc.tenantId),
          tenantName: xc.tenantName ? String(xc.tenantName) : null,
          tenantType: xc.tenantType ? String(xc.tenantType) : null,
          isActive: xc.isActive !== false,
          isPrimary: Boolean(xc.isPrimary),
          isIgnored: Boolean(xc.isIgnored),
          lastSyncAt: pickDate(xc.lastSynced),
          syncErrors: xc.syncErrors ?? undefined,
        },
        update: {
          isActive: xc.isActive !== false,
          isPrimary: Boolean(xc.isPrimary),
          lastSyncAt: pickDate(xc.lastSynced),
        },
      });
      inc('xero_company_connections');
    }
  }

  // ── Synced external records (xero_* / myob_* / quickbooks_* collections) ──
  if (!config.skipXeroCache && !config.dryRun) {
    const collections = (await db.listCollections().toArray())
      .map((c) => c.name)
      .filter((name) => xeroCollectionToProvider(name) !== null);

    for (const colName of collections) {
      const provider = xeroCollectionToProvider(colName)!;
      const colCount = await db.collection(colName).countDocuments();
      if (!colCount) continue;
      process.stdout.write(`\n    ${colName} (${colCount}) `);
      const cursor = db.collection(colName).find({});
      let colImported = 0;
      let batch: {
        clientId: string;
        provider: typeof provider;
        resourceType: string;
        externalId: string;
        payload: Document;
        syncedAt: Date;
      }[] = [];

      while (await cursor.hasNext()) {
        const doc = (await cursor.next()) as Document | null;
        if (!doc) break;
        const externalId = oid(doc._id) || oid(doc.id) || oid(doc.Id);
        if (!externalId) continue;
        batch.push({
          clientId: cid,
          provider,
          resourceType: colName,
          externalId,
          payload: doc,
          syncedAt: pickDate(doc.updatedAt) || pickDate(doc.createdAt) || new Date(),
        });
        if (batch.length >= config.batchSize) {
          await flushSyncedBatch(prisma, batch);
          colImported += batch.length;
          inc(colName, batch.length);
          batch = [];
        }
      }
      if (batch.length) {
        await flushSyncedBatch(prisma, batch);
        colImported += batch.length;
        inc(colName, batch.length);
      }
      process.stdout.write(`+${colImported}`);
    }
  }

  if (config.xeroOnly && !config.dryRun) {
    const idMap = new IdMap(prisma, dbName);
    await idMap.init();
    await idMap.set('migration_status', 'xero', 'complete');
  }

  return stats;
}
