import type { PrismaClient } from '@prisma/client';

export type EntityType =
  | 'client'
  | 'user'
  | 'worksheet'
  | 'task'
  | 'subtask'
  | 'organisation'
  | 'contact'
  | 'lead'
  | 'folder'
  | 'comment'
  | 'checklist'
  | string;

export class IdMap {
  private cache = new Map<string, string>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly legacyDb: string,
  ) {}

  private key(entityType: EntityType, legacyId: string): string {
    return `${this.legacyDb}:${entityType}:${legacyId}`;
  }

  async init(): Promise<void> {
    await this.prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "_MongoMigrationMap" (
        "legacyDb" TEXT NOT NULL,
        "entityType" TEXT NOT NULL,
        "legacyId" TEXT NOT NULL,
        "prismaId" TEXT NOT NULL,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY ("legacyDb", "entityType", "legacyId")
      );
    `);
    const rows = await this.prisma.$queryRawUnsafe<
      { entityType: string; legacyId: string; prismaId: string }[]
    >(
      `SELECT "entityType", "legacyId", "prismaId" FROM "_MongoMigrationMap" WHERE "legacyDb" = $1`,
      this.legacyDb,
    );
    for (const row of rows) {
      this.cache.set(this.key(row.entityType as EntityType, row.legacyId), row.prismaId);
    }
  }

  get(entityType: EntityType, legacyId: string | undefined | null): string | undefined {
    if (!legacyId) return undefined;
    const id = String(legacyId);
    return this.cache.get(this.key(entityType, id));
  }

  async set(entityType: EntityType, legacyId: string, prismaId: string): Promise<void> {
    const lid = String(legacyId);
    this.cache.set(this.key(entityType, lid), prismaId);
    await this.prisma.$executeRawUnsafe(
      `INSERT INTO "_MongoMigrationMap" ("legacyDb","entityType","legacyId","prismaId")
       VALUES ($1,$2,$3,$4)
       ON CONFLICT ("legacyDb","entityType","legacyId") DO UPDATE SET "prismaId" = EXCLUDED."prismaId"`,
      this.legacyDb,
      entityType,
      lid,
      prismaId,
    );
  }

  /** Bulk-write id mappings (much faster than per-row `set` for large task imports). */
  async setMany(
    entityType: EntityType,
    entries: Array<{ legacyId: string; prismaId: string }>,
  ): Promise<void> {
    if (!entries.length) return;
    const CHUNK = 250;
    for (let i = 0; i < entries.length; i += CHUNK) {
      const chunk = entries.slice(i, i + CHUNK);
      for (const { legacyId, prismaId } of chunk) {
        this.cache.set(this.key(entityType, legacyId), prismaId);
      }
      const legacyIds = chunk.map((e) => e.legacyId);
      const prismaIds = chunk.map((e) => e.prismaId);
      await this.prisma.$executeRawUnsafe(
        `INSERT INTO "_MongoMigrationMap" ("legacyDb","entityType","legacyId","prismaId")
         SELECT $1, $2, unnest($3::text[]), unnest($4::text[])
         ON CONFLICT ("legacyDb","entityType","legacyId") DO UPDATE SET "prismaId" = EXCLUDED."prismaId"`,
        this.legacyDb,
        entityType,
        legacyIds,
        prismaIds,
      );
    }
  }
}
