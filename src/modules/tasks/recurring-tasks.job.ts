import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { RecurrenceService } from './recurrence.service';

@Injectable()
export class RecurringTasksJob implements OnModuleInit {
  private readonly logger = new Logger(RecurringTasksJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly recurrence: RecurrenceService,
  ) {}

  async onModuleInit() {
    // Run migration on startup
    const result = await this.recurrence.migrateLegacyTasks();
    if (result.migrated > 0) {
      this.logger.log(`Migrated ${result.migrated} legacy recurring tasks on startup.`);
    }
  }

  @Cron(CronExpression.EVERY_HOUR)
  async handleRecurringTemplates() {
    // We now use the horizon rolling job (RecurrenceProcessor), 
    // but we can also trigger a roll here for extra safety.
    await this.recurrence.rollAllHorizons();
  }
}
