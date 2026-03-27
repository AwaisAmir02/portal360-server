import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';

const RETENTION_DAYS = 90;

@Injectable()
export class SoftDeletePurgeJob {
  private readonly logger = new Logger(SoftDeletePurgeJob.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Hard-delete tasks soft-deleted longer than {@link RETENTION_DAYS}. */
  @Cron(CronExpression.EVERY_WEEK)
  async purgeOldSoftDeletedTasks() {
    const cutoff = new Date();
    cutoff.setUTCDate(cutoff.getUTCDate() - RETENTION_DAYS);

    const result = await this.prisma.task.deleteMany({
      where: {
        isDeleted: true,
        deletedAt: { lt: cutoff },
      },
    });

    if (result.count > 0) {
      this.logger.log({
        msg: 'soft_deleted_tasks_purged',
        count: result.count,
        olderThanDays: RETENTION_DAYS,
      });
    }
  }
}
