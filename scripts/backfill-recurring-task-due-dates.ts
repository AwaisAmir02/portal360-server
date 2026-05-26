/**
 * Backfill `dueDate` on every materialized recurring-task instance that came
 * out of the new RecurrenceService with a NULL due date.
 *
 * Bug: `RecurrenceService.materializeSeries()` did not write `dueDate` when
 * inserting Task rows, so every instance the cron created on first login
 * after the Mongo migration showed up with no due date — most visibly for
 * Imelda (admin@djtaxation.com.au) and Denise (denisem@jimsbookkeeping.com.au).
 *
 * Fix:
 *   For every Task with `seriesId IS NOT NULL` AND `dueDate IS NULL`, set
 *   `dueDate = occurrenceDate`. The recurrence engine already stores the
 *   intended date there, so we just lift it onto `dueDate`.
 *
 * Usage:
 *   npx ts-node --compiler-options '{"module":"CommonJS"}' \
 *     scripts/backfill-recurring-task-due-dates.ts            # dry run
 *   npx ts-node --compiler-options '{"module":"CommonJS"}' \
 *     scripts/backfill-recurring-task-due-dates.ts --apply    # commit
 */
import 'dotenv/config';
import { createMigratePrisma } from './mongo-migrate/lib/prisma-client';

async function main() {
  const apply = process.argv.includes('--apply');
  const prisma = createMigratePrisma();

  try {
    const candidatesCount: Array<{ cnt: bigint }> = await prisma.$queryRawUnsafe(`
      SELECT COUNT(*)::bigint AS cnt
      FROM "Task"
      WHERE "seriesId" IS NOT NULL
        AND "dueDate" IS NULL
        AND "occurrenceDate" IS NOT NULL
    `);
    console.log(`Tasks needing dueDate backfill: ${candidatesCount[0]?.cnt}`);

    const perTenant: Array<{
      client_id: string;
      cnt: bigint;
      client_name: string | null;
    }> = await prisma.$queryRawUnsafe(`
      SELECT t."clientId" AS client_id,
             COUNT(*)::bigint AS cnt,
             c.name AS client_name
      FROM "Task" t
      LEFT JOIN "Client" c ON c.id = t."clientId"
      WHERE t."seriesId" IS NOT NULL
        AND t."dueDate" IS NULL
        AND t."occurrenceDate" IS NOT NULL
      GROUP BY t."clientId", c.name
      ORDER BY cnt DESC
      LIMIT 30
    `);
    console.log('\nTop tenants affected:');
    for (const r of perTenant) {
      console.log(`  ${r.cnt.toString().padStart(6)}  ${r.client_id}  ${r.client_name ?? '(no name)'}`);
    }

    if (!apply) {
      console.log('\nDRY RUN — pass --apply to commit.');
      return;
    }

    const result: Array<{ updated: bigint }> = await prisma.$queryRawUnsafe(`
      WITH updated AS (
        UPDATE "Task"
        SET "dueDate" = "occurrenceDate"
        WHERE "seriesId" IS NOT NULL
          AND "dueDate" IS NULL
          AND "occurrenceDate" IS NOT NULL
        RETURNING id
      )
      SELECT COUNT(*)::bigint AS updated FROM updated
    `);
    console.log(`\nApplied: dueDate populated for ${result[0]?.updated} task(s).`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
