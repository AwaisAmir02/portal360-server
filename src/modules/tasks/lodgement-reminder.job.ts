import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { TaskStatus } from '@prisma/client';
import { RedisService } from '../../redis/redis.service';
import { PrismaService } from '../../prisma/prisma.service';

function startOfUtcDay(d: Date): Date {
  return new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
  );
}

function addUtcDays(d: Date, days: number): Date {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + days);
  return x;
}

@Injectable()
export class LodgementReminderJob {
  private readonly logger = new Logger(LodgementReminderJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_8AM)
  async publishLodgementSummaries() {
    const tasks = await this.prisma.task.findMany({
      where: {
        isLodgement: true,
        isDeleted: false,
        status: { not: TaskStatus.COMPLETED },
        dueDate: { not: null },
      },
      select: { clientId: true, dueDate: true },
    });

    const today = startOfUtcDay(new Date());
    const in3 = addUtcDays(today, 3);

    const byClient = new Map<string, { overdue: number; dueSoon: number }>();
    for (const t of tasks) {
      const d = t.dueDate!;
      const cur = byClient.get(t.clientId) ?? { overdue: 0, dueSoon: 0 };
      if (d < today) {
        cur.overdue += 1;
      } else if (d >= today && d < in3) {
        cur.dueSoon += 1;
      }
      byClient.set(t.clientId, cur);
    }

    for (const [clientId, v] of byClient) {
      if (v.overdue === 0 && v.dueSoon === 0) continue;
      await this.redis.publishWs({
        event: 'lodgement:reminder',
        clientId,
        payload: {
          overdue: v.overdue,
          dueIn3Days: v.dueSoon,
          at: new Date().toISOString(),
        },
      });
    }

    if (byClient.size) {
      this.logger.log({
        msg: 'lodgement_reminder_published',
        clients: byClient.size,
      });
    }
  }
}
