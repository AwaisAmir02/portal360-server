/**
 * Delta-import the things `migrate-tenant.ts` skipped. Mapping per actual
 * Mongo schema (see inspect output, May 2026):
 *
 *   1. `fileshares`        →  CommunicationFile      (linked to migrated folder)
 *   2. `fileurls`          →  Attachment             (linked to migrated task)
 *   3. `taskbillingitems`  →  TaskBillingItem        (links migrated tasks +
 *                                                    BillingItem catalog rows)
 *   4. `tasktimeentries`   →  TaskTimeEntry          (linked to migrated task)
 *   5. `tasklogs`          →  TaskLog                (action history; bonus —
 *                                                    helps populate the task
 *                                                    Activity tab the customer
 *                                                    expects to see)
 *
 * Idempotent: every row checks `_MongoMigrationMap` (entityType =
 *   comm_file / attachment / task_billing_item / time_entry / task_log)
 * before insert.
 *
 * Usage:
 *   # Inspect-only — list collection names & sample docs per tenant, no writes
 *   npx ts-node --compiler-options '{"module":"CommonJS"}' \
 *     scripts/mongo-delta-files-billing-time.ts --inspect
 *
 *   # Single tenant (legacyDb name from Mongo)
 *   npx ts-node --compiler-options '{"module":"CommonJS"}' \
 *     scripts/mongo-delta-files-billing-time.ts \
 *     --tenant=69b5e8b0f457a3980519bf57_jimsbookkeeping_com_au
 *
 *   # All tenants, dry-run (count only)
 *   npx ts-node --compiler-options '{"module":"CommonJS"}' \
 *     scripts/mongo-delta-files-billing-time.ts --dry-run
 *
 *   # Apply for all tenants
 *   npx ts-node --compiler-options '{"module":"CommonJS"}' \
 *     scripts/mongo-delta-files-billing-time.ts --apply
 *
 * Requires MONGO_MIGRATION_URI in .env (or env var).
 */
import 'dotenv/config';
import { MongoClient, ObjectId, type Db, type Document } from 'mongodb';
import { Prisma, type PrismaClient } from '@prisma/client';
import { IdMap } from './mongo-migrate/lib/id-map';
import { createMigratePrisma } from './mongo-migrate/lib/prisma-client';

function pickDate(v: unknown): Date | undefined {
  if (!v) return undefined;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function oid(v: unknown): string {
  if (!v) return '';
  if (v instanceof ObjectId) return v.toString();
  return String(v);
}

function decimal(v: unknown, fallback = 0): Prisma.Decimal {
  const n = typeof v === 'number' ? v : Number(String(v ?? fallback));
  return new Prisma.Decimal(Number.isFinite(n) ? n : fallback);
}

function int(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : parseInt(String(v ?? fallback), 10);
  return Number.isFinite(n) ? n : fallback;
}

type CliFlags = {
  inspect: boolean;
  apply: boolean;
  dryRun: boolean;
  tenantFilter?: string;
};

function parseFlags(): CliFlags {
  const argv = process.argv.slice(2);
  const tenantArg = argv.find((a) => a.startsWith('--tenant='));
  return {
    inspect: argv.includes('--inspect'),
    apply: argv.includes('--apply'),
    dryRun: argv.includes('--dry-run') || (!argv.includes('--apply') && !argv.includes('--inspect')),
    tenantFilter: tenantArg?.split('=')[1]?.trim() || undefined,
  };
}

type Stats = {
  filesScanned: number;
  filesCreated: number;
  filesSkipped: number;
  attachmentsScanned: number;
  attachmentsCreated: number;
  attachmentsSkipped: number;
  taskBillingScanned: number;
  taskBillingCreated: number;
  taskBillingSkipped: number;
  timeEntriesScanned: number;
  timeEntriesCreated: number;
  timeEntriesSkipped: number;
  taskLogsScanned: number;
  taskLogsCreated: number;
  taskLogsSkipped: number;
};

function newStats(): Stats {
  return {
    filesScanned: 0,
    filesCreated: 0,
    filesSkipped: 0,
    attachmentsScanned: 0,
    attachmentsCreated: 0,
    attachmentsSkipped: 0,
    taskBillingScanned: 0,
    taskBillingCreated: 0,
    taskBillingSkipped: 0,
    timeEntriesScanned: 0,
    timeEntriesCreated: 0,
    timeEntriesSkipped: 0,
    taskLogsScanned: 0,
    taskLogsCreated: 0,
    taskLogsSkipped: 0,
  };
}

async function inspectTenant(db: Db, legacyDb: string) {
  const colls = (await db.listCollections().toArray()).map((c) => c.name);
  const has = (n: string) => colls.includes(n);
  console.log(`\n[inspect] ${legacyDb}`);

  for (const name of [
    'fileshares',
    'fileurls',
    'tasktimeentries',
    'taskbillingitems',
    'tasklogs',
  ]) {
    if (!has(name)) {
      console.log(`  ${name}: (collection missing)`);
      continue;
    }
    const c = await db.collection(name).countDocuments({});
    console.log(`  ${name}: ${c}`);
  }
}

// `createMany` batch + `setMany` idmap = ~50x faster than per-row insert.
const BATCH = 400;

function newCuidLike(): string {
  // Minimal cuid-style id sufficient for our row uniqueness; the production
  // app issues real cuids itself for new rows it creates.
  return (
    'mig' +
    Date.now().toString(36) +
    Math.random().toString(36).slice(2, 10) +
    Math.random().toString(36).slice(2, 6)
  );
}

async function migrateFiles(
  prisma: PrismaClient,
  db: Db,
  idMap: IdMap,
  cid: string,
  ownerUserId: string,
  apply: boolean,
  stats: Stats,
) {
  const colls = (await db.listCollections().toArray()).map((c) => c.name);
  if (!colls.includes('fileshares')) return;

  const cur = db.collection('fileshares').find({ isDeleted: { $ne: true } });

  let rows: Prisma.CommunicationFileCreateManyInput[] = [];
  let mapEntries: { legacyId: string; prismaId: string }[] = [];

  const flush = async () => {
    if (!rows.length) return;
    if (apply) {
      await prisma.communicationFile.createMany({ data: rows, skipDuplicates: true });
      await idMap.setMany('comm_file', mapEntries);
    }
    stats.filesCreated += rows.length;
    rows = [];
    mapEntries = [];
  };

  while (await cur.hasNext()) {
    const doc = (await cur.next()) as Document | null;
    if (!doc) break;
    stats.filesScanned++;
    const lid = oid(doc._id);
    if (idMap.get('comm_file', lid)) {
      stats.filesSkipped++;
      continue;
    }
    const folderLegacyId = oid(doc.folderId);
    const folderId = folderLegacyId ? idMap.get('folder', folderLegacyId) : undefined;
    if (!folderId) {
      stats.filesSkipped++;
      continue;
    }
    const uploaderLegacyId = oid(doc.uploadedBy);
    const uploaderId =
      (uploaderLegacyId && idMap.get('user', uploaderLegacyId)) || ownerUserId;
    const fileName = String(doc.fileName ?? doc.title ?? 'file').slice(0, 500);
    const fileUrl = String(doc.fileUrl ?? '');
    if (!fileUrl) {
      stats.filesSkipped++;
      continue;
    }
    const newId = newCuidLike();
    rows.push({
      id: newId,
      clientId: cid,
      folderId,
      fileName,
      fileUrl,
      mimeType: doc.mimetype ? String(doc.mimetype) : doc.mimeType ? String(doc.mimeType) : null,
      sizeBytes: doc.fileSize != null ? int(doc.fileSize) : doc.size != null ? int(doc.size) : null,
      uploadedById: uploaderId,
      createdAt: pickDate(doc.createdAt) || new Date(),
    });
    mapEntries.push({ legacyId: lid, prismaId: newId });
    if (rows.length >= BATCH) await flush();
  }
  await flush();
}

async function migrateAttachments(
  prisma: PrismaClient,
  db: Db,
  idMap: IdMap,
  ownerUserId: string,
  apply: boolean,
  stats: Stats,
) {
  // Source: `fileurls` collection — ad-hoc files attached to a single task.
  const colls = (await db.listCollections().toArray()).map((c) => c.name);
  if (!colls.includes('fileurls')) return;

  const cur = db.collection('fileurls').find({ isDeleted: { $ne: true } });

  let rows: Prisma.AttachmentCreateManyInput[] = [];
  let mapEntries: { legacyId: string; prismaId: string }[] = [];

  const flush = async () => {
    if (!rows.length) return;
    if (apply) {
      await prisma.attachment.createMany({ data: rows, skipDuplicates: true });
      await idMap.setMany('attachment', mapEntries);
    }
    stats.attachmentsCreated += rows.length;
    rows = [];
    mapEntries = [];
  };

  while (await cur.hasNext()) {
    const doc = (await cur.next()) as Document | null;
    if (!doc) break;
    stats.attachmentsScanned++;
    const lid = oid(doc._id);
    if (idMap.get('attachment', lid)) {
      stats.attachmentsSkipped++;
      continue;
    }
    const taskMongoId = oid(doc.taskId);
    const taskId = taskMongoId ? idMap.get('task', taskMongoId) : undefined;
    if (!taskId) {
      stats.attachmentsSkipped++;
      continue;
    }
    const fileUrl = String(doc.fileUrl ?? '');
    const fileName = String(doc.fileName ?? 'attachment').slice(0, 500);
    if (!fileUrl) {
      stats.attachmentsSkipped++;
      continue;
    }
    const uploaderLegacyId = oid(doc.uploadedBy);
    const uploaderId =
      (uploaderLegacyId && idMap.get('user', uploaderLegacyId)) || ownerUserId;
    const newId = newCuidLike();
    rows.push({
      id: newId,
      taskId,
      fileUrl,
      fileName,
      mimeType: doc.mimetype ? String(doc.mimetype) : null,
      sizeBytes: doc.fileSize != null ? int(doc.fileSize) : null,
      uploadedBy: uploaderId,
      createdAt: pickDate(doc.createdAt) || new Date(),
    });
    mapEntries.push({ legacyId: lid, prismaId: newId });
    if (rows.length >= BATCH) await flush();
  }
  await flush();
}

async function migrateTaskBillingItems(
  prisma: PrismaClient,
  db: Db,
  idMap: IdMap,
  apply: boolean,
  stats: Stats,
) {
  // Source: `taskbillingitems` collection (per inspect; both Imelda and
  // Denise have count=0, but other tenants like B&M Parrino, etc. may have
  // entries).
  const colls = (await db.listCollections().toArray()).map((c) => c.name);
  if (!colls.includes('taskbillingitems')) return;

  const cur = db.collection('taskbillingitems').find({ isDeleted: { $ne: true } });

  let rows: Prisma.TaskBillingItemCreateManyInput[] = [];
  let mapEntries: { legacyId: string; prismaId: string }[] = [];

  const flush = async () => {
    if (!rows.length) return;
    if (apply) {
      await prisma.taskBillingItem.createMany({ data: rows, skipDuplicates: true });
      await idMap.setMany('task_billing_item', mapEntries);
    }
    stats.taskBillingCreated += rows.length;
    rows = [];
    mapEntries = [];
  };

  while (await cur.hasNext()) {
    const doc = (await cur.next()) as Document | null;
    if (!doc) break;
    stats.taskBillingScanned++;
    const lid = oid(doc._id);
    if (idMap.get('task_billing_item', lid)) {
      stats.taskBillingSkipped++;
      continue;
    }
    const taskMongoId = oid(doc.taskId);
    const taskId = taskMongoId ? idMap.get('task', taskMongoId) : undefined;
    if (!taskId) {
      stats.taskBillingSkipped++;
      continue;
    }
    const billingItemLegacyId = oid(doc.billingItemId ?? doc.itemId);
    const billingItemId =
      billingItemLegacyId && idMap.get('billing_item', billingItemLegacyId);
    if (!billingItemId) {
      stats.taskBillingSkipped++;
      continue;
    }

    const quantity = int(doc.quantity ?? 1, 1);
    const unitPrice = decimal(doc.unitPrice ?? doc.price ?? 0);
    const discount = decimal(doc.discount ?? 0);
    const tax = decimal(doc.tax ?? 0);
    const subtotalRaw =
      doc.subtotal ?? Number(unitPrice) * quantity - Number(discount);
    const subtotal = decimal(subtotalRaw);
    const total = decimal(doc.total ?? Number(subtotal) + Number(tax));

    const newId = newCuidLike();
    rows.push({
      id: newId,
      taskId,
      billingItemId,
      quantity,
      unitPrice,
      discount,
      subtotal,
      tax,
      total,
      description: doc.description ? String(doc.description) : null,
      accountCode: doc.accountCode ? String(doc.accountCode) : null,
      taxType: doc.taxType ? String(doc.taxType) : null,
      isBilled: Boolean(doc.isBilled),
      createdAt: pickDate(doc.createdAt) || new Date(),
    });
    mapEntries.push({ legacyId: lid, prismaId: newId });
    if (rows.length >= BATCH) await flush();
  }
  await flush();
}

async function migrateTimeEntries(
  prisma: PrismaClient,
  db: Db,
  idMap: IdMap,
  ownerUserId: string,
  apply: boolean,
  stats: Stats,
) {
  // Source: `tasktimeentries` collection.
  const colls = (await db.listCollections().toArray()).map((c) => c.name);
  if (!colls.includes('tasktimeentries')) return;

  const cur = db.collection('tasktimeentries').find({ isDeleted: { $ne: true } });

  let rows: Prisma.TaskTimeEntryCreateManyInput[] = [];
  let mapEntries: { legacyId: string; prismaId: string }[] = [];

  const flush = async () => {
    if (!rows.length) return;
    if (apply) {
      await prisma.taskTimeEntry.createMany({ data: rows, skipDuplicates: true });
      await idMap.setMany('time_entry', mapEntries);
    }
    stats.timeEntriesCreated += rows.length;
    rows = [];
    mapEntries = [];
  };

  while (await cur.hasNext()) {
    const doc = (await cur.next()) as Document | null;
    if (!doc) break;
    stats.timeEntriesScanned++;
    const lid = oid(doc._id);
    if (idMap.get('time_entry', lid)) {
      stats.timeEntriesSkipped++;
      continue;
    }
    const taskMongoId = oid(doc.taskId);
    const taskId = taskMongoId ? idMap.get('task', taskMongoId) : undefined;
    if (!taskId) {
      stats.timeEntriesSkipped++;
      continue;
    }
    const startTime = pickDate(doc.startTime) ?? new Date();
    const endTime = pickDate(doc.endTime);
    let durationSeconds = int(doc.duration ?? 0);
    if (!durationSeconds && endTime) {
      durationSeconds = Math.max(
        0,
        Math.round((endTime.getTime() - startTime.getTime()) / 1000),
      );
    }
    const userLegacyId = oid(doc.userId);
    const userId =
      (userLegacyId && idMap.get('user', userLegacyId)) || ownerUserId;

    const newId = newCuidLike();
    rows.push({
      id: newId,
      taskId,
      userId,
      startTime,
      endTime: endTime ?? null,
      durationSeconds,
      isManualEntry: Boolean(doc.isManualEntry),
      createdAt: pickDate(doc.createdAt) || startTime,
    });
    mapEntries.push({ legacyId: lid, prismaId: newId });
    if (rows.length >= BATCH) await flush();
  }
  await flush();
}

async function migrateTaskLogs(
  prisma: PrismaClient,
  db: Db,
  idMap: IdMap,
  ownerUserId: string,
  apply: boolean,
  stats: Stats,
) {
  // Source: `tasklogs` — task action history (assign, status change, etc.).
  const colls = (await db.listCollections().toArray()).map((c) => c.name);
  if (!colls.includes('tasklogs')) return;

  const cur = db.collection('tasklogs').find({ isDeleted: { $ne: true } });

  let rows: Prisma.TaskLogCreateManyInput[] = [];
  let mapEntries: { legacyId: string; prismaId: string }[] = [];

  const flush = async () => {
    if (!rows.length) return;
    if (apply) {
      await prisma.taskLog.createMany({ data: rows, skipDuplicates: true });
      await idMap.setMany('task_log', mapEntries);
    }
    stats.taskLogsCreated += rows.length;
    rows = [];
    mapEntries = [];
  };

  while (await cur.hasNext()) {
    const doc = (await cur.next()) as Document | null;
    if (!doc) break;
    stats.taskLogsScanned++;
    const lid = oid(doc._id);
    if (idMap.get('task_log', lid)) {
      stats.taskLogsSkipped++;
      continue;
    }
    const taskMongoId = oid(doc.taskId);
    const taskId = taskMongoId ? idMap.get('task', taskMongoId) : undefined;
    if (!taskId) {
      stats.taskLogsSkipped++;
      continue;
    }
    const performerLegacyId = oid(doc.performedBy);
    const performedBy =
      (performerLegacyId && idMap.get('user', performerLegacyId)) || ownerUserId;

    const newId = newCuidLike();
    rows.push({
      id: newId,
      taskId,
      action: String(doc.action ?? 'unknown').slice(0, 80),
      performedBy,
      notes: doc.notes ? String(doc.notes) : null,
      changes: (doc.changes ?? undefined) as Prisma.InputJsonValue | undefined,
      createdAt: pickDate(doc.createdAt) || new Date(),
    });
    mapEntries.push({ legacyId: lid, prismaId: newId });
    if (rows.length >= BATCH) await flush();
  }
  await flush();
}

async function loadOwnerUserId(prisma: PrismaClient, cid: string): Promise<string | null> {
  // Prefer the tenant owner if set; else first STAFF / USER member.
  const c = await prisma.client.findUnique({ where: { id: cid }, select: { ownerId: true } });
  if (c?.ownerId) return c.ownerId;
  const u = await prisma.user.findFirst({
    where: { clientId: cid, OR: [{ role: 'USER' }, { role: 'ADMIN' }] },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
  });
  return u?.id ?? null;
}

async function main() {
  const flags = parseFlags();
  const mongoUri =
    process.env.MONGO_MIGRATION_URI?.trim() ||
    process.env.MONGO_URI?.trim() ||
    process.env.AZURE_COSMOS_CONNECTIONSTRING?.trim();
  if (!mongoUri) {
    throw new Error('Set MONGO_MIGRATION_URI in .env (or .env.migrate).');
  }

  const prisma = createMigratePrisma();
  const mongo = new MongoClient(mongoUri);
  await mongo.connect();

  const tenants = await prisma.$queryRaw<Array<{ legacyDb: string; clientId: string }>>`
    SELECT "legacyDb", "prismaId" AS "clientId"
    FROM "_MongoMigrationMap"
    WHERE "entityType" = 'client'
    ORDER BY "legacyDb"
  `;
  const filtered = flags.tenantFilter
    ? tenants.filter((t) => t.legacyDb === flags.tenantFilter)
    : tenants;

  console.log(
    `\nMongo delta-import (files / attachments / task-billing / time-entries): ${filtered.length} tenant(s)` +
      `${flags.inspect ? ' (inspect-only)' : flags.apply ? ' (APPLY)' : ' (dry-run)'}\n`,
  );

  const totals = newStats();
  const perTenant: Array<{ legacyDb: string; clientId: string; stats: Stats }> = [];

  for (const { legacyDb, clientId } of filtered) {
    process.stdout.write(`→ ${legacyDb}  `);
    const db = mongo.db(legacyDb);

    if (flags.inspect) {
      await inspectTenant(db, legacyDb);
      continue;
    }

    const idMap = new IdMap(prisma, legacyDb);
    await idMap.init();
    const ownerId = await loadOwnerUserId(prisma, clientId);
    if (!ownerId) {
      console.log('SKIP (no owner)');
      continue;
    }

    const stats = newStats();
    try {
      await migrateFiles(prisma, db, idMap, clientId, ownerId, flags.apply, stats);
      await migrateAttachments(prisma, db, idMap, ownerId, flags.apply, stats);
      await migrateTaskBillingItems(prisma, db, idMap, flags.apply, stats);
      await migrateTimeEntries(prisma, db, idMap, ownerId, flags.apply, stats);
      await migrateTaskLogs(prisma, db, idMap, ownerId, flags.apply, stats);
    } catch (err) {
      console.log('FAILED');
      console.error(err);
      continue;
    }

    for (const k of Object.keys(stats) as (keyof Stats)[]) {
      totals[k] += stats[k];
    }
    perTenant.push({ legacyDb, clientId, stats });
    console.log(
      `files +${stats.filesCreated}/${stats.filesScanned}  ` +
        `att +${stats.attachmentsCreated}/${stats.attachmentsScanned}  ` +
        `tbi +${stats.taskBillingCreated}/${stats.taskBillingScanned}  ` +
        `time +${stats.timeEntriesCreated}/${stats.timeEntriesScanned}  ` +
        `logs +${stats.taskLogsCreated}/${stats.taskLogsScanned}`,
    );
  }

  if (!flags.inspect) {
    console.log('\n=== Totals ===');
    console.log(totals);
    if (perTenant.length) {
      console.log('\nPer-tenant top contributors:');
      const total = (s: Stats) =>
        s.filesCreated + s.attachmentsCreated + s.taskBillingCreated + s.timeEntriesCreated + s.taskLogsCreated;
      perTenant
        .sort((a, b) => total(b.stats) - total(a.stats))
        .slice(0, 15)
        .forEach((r) =>
          console.log(
            `  ${r.legacyDb}: files=${r.stats.filesCreated} att=${r.stats.attachmentsCreated} tbi=${r.stats.taskBillingCreated} time=${r.stats.timeEntriesCreated} logs=${r.stats.taskLogsCreated}`,
          ),
        );
    }
  }

  await mongo.close();
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  process.exit(1);
});
