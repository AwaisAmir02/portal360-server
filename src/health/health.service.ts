import {
  Injectable,
  ServiceUnavailableException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

export type HealthCheckResult = {
  status: 'ok' | 'degraded';
  service: string;
  timestamp: string;
  checks: {
    database: { status: 'up' | 'down' | 'skipped'; error?: string };
    redis: { status: 'up' | 'down'; error?: string };
  };
};

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async getDetailedHealth(): Promise<HealthCheckResult> {
    const timestamp = new Date().toISOString();
    const skipDb = process.env.E2E_SKIP_DB === '1';

    const [dbResult, redisResult] = await Promise.all([
      skipDb
        ? Promise.resolve<{ ok: true } | { ok: false; error: string }>({
            ok: true,
          })
        : this.checkDatabase(),
      this.checkRedis(),
    ]);

    const database = skipDb
      ? { status: 'skipped' as const }
      : dbResult.ok
        ? { status: 'up' as const }
        : {
            status: 'down' as const,
            error: dbResult.error,
          };

    const redis = redisResult.ok
      ? { status: 'up' as const }
      : {
          status: 'down' as const,
          error: redisResult.error,
        };

    const dbHealthy = skipDb || dbResult.ok;
    const healthy = dbHealthy && redisResult.ok;

    const body: HealthCheckResult = {
      status: healthy ? 'ok' : 'degraded',
      service: 'portal360-backend',
      timestamp,
      checks: {
        database,
        redis,
      },
    };

    if (!healthy) {
      this.logger.warn(
        `Health degraded: DB=${database.status} Redis=${redis.status}`,
      );
      throw new ServiceUnavailableException(body);
    }

    return body;
  }

  private async checkDatabase(): Promise<
    { ok: true } | { ok: false; error: string }
  > {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return { ok: true };
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      };
    }
  }

  private async checkRedis(): Promise<
    { ok: true } | { ok: false; error: string }
  > {
    try {
      await this.redis.client.ping();
      return { ok: true };
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      };
    }
  }
}
