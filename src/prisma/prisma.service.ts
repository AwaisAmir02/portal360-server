import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

/**
 * Prisma 7+ with `adapter-pg` (see `prisma/schema.prisma` + `prisma.config.ts`).
 * Run `npx prisma generate` after schema changes; CI/Azure should run `postinstall` / `prebuild`.
 * `this.user`, `this.client`, etc. come from generated `@prisma/client` — not from hand-written types.
 */
@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);
  private connectStarted = false;

  constructor(private readonly config: ConfigService) {
    const connectionString = config.getOrThrow<string>('database.url');
    super({ adapter: new PrismaPg({ connectionString }) });
  }

  async onModuleInit(): Promise<void> {
    if (process.env.E2E_SKIP_DB === '1') {
      this.logger.log('Database: connect skipped (E2E_SKIP_DB=1)');
      return;
    }
    if (this.connectStarted) {
      return;
    }
    this.connectStarted = true;
    setTimeout(() => {
      void this.$connect()
        .then(() => {
          this.logger.log('Database connected');
        })
        .catch((e: unknown) => {
          this.logger.error(
            `Database connection failed: ${e instanceof Error ? e.message : String(e)}`,
          );
        });
    }, 0);
  }

  async onModuleDestroy(): Promise<void> {
    if (process.env.E2E_SKIP_DB === '1') {
      return;
    }
    await this.$disconnect();
    this.logger.log('Database disconnected');
  }
}
