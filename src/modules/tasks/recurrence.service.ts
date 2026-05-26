import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { RRule, rrulestr } from 'rrule';
import { DateTime } from 'luxon';
import { Prisma, TaskStatus } from '@prisma/client';

@Injectable()
export class RecurrenceService {
  private readonly logger = new Logger(RecurrenceService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Creates a new recurring series and materializes initial tasks.
   */
  async createSeries(params: {
    clientId: string;
    templateData: any;
    rrule: string;
    timezone: string;
    startDate: Date | string;
    endCondition: any;
  }): Promise<string> {
    // Interpret the provided startDate as a wall-time in the series timezone.
    // This preserves the user-intended local time across DST transitions.
    let normalizedStart: Date;
    try {
      if (typeof params.startDate === 'string') {
        normalizedStart = DateTime.fromISO(params.startDate, { zone: params.timezone })
          .toUTC()
          .toJSDate();
      } else {
        // If a JS Date was passed (possibly constructed without timezone info),
        // treat its local fields as wall time in the target zone.
        normalizedStart = DateTime.fromJSDate(params.startDate)
          .setZone(params.timezone, { keepLocalTime: true })
          .toUTC()
          .toJSDate();
      }
    } catch (err) {
      this.logger.warn(`Failed to normalize startDate for timezone ${params.timezone}: ${err?.message ?? err}`);
      normalizedStart = typeof params.startDate === 'string' ? new Date(params.startDate) : params.startDate as Date;
    }

    const series = await this.prisma.recurringTaskSeries.create({
      data: {
        clientId: params.clientId,
        templateData: params.templateData,
        rrule: params.rrule,
        timezone: params.timezone,
        startDate: normalizedStart,
        endCondition: params.endCondition,
      },
    });

    // Materialize the first horizon immediately
    await this.materializeSeries(series.id);

    return series.id;
  }

  /**
   * Materializes tasks for a given series within the horizon.
   * This is designed to be idempotent.
   */
  async materializeSeries(seriesId: string, horizonDays = 90): Promise<number> {
    const series = await this.prisma.recurringTaskSeries.findUnique({
      where: { id: seriesId },
      include: { exceptions: true },
    });

    if (!series || series.status !== 'active') return 0;

    const now = new Date();
    const horizonDate = new Date();
    horizonDate.setDate(now.getDate() + horizonDays);

    // Ensure a dtstart is provided to the RRULE expansion so occurrences
    // are expanded relative to the series start date. Parse options and
    // supply a timezone-aware dtstart when a timezone is configured.
    const ruleOptions = RRule.parseString(series.rrule);

    // Determine dtstart: prefer series.startDate adjusted into the series timezone
    // so expansions preserve the intended local wall time as closely as possible.
    let dtstart = series.startDate;
    if (series.timezone) {
      try {
        dtstart = DateTime.fromJSDate(series.startDate)
          .setZone(series.timezone)
          .toJSDate();
      } catch (err) {
        this.logger.warn(`Invalid timezone for series ${series.id}: ${series.timezone}`);
      }
    }

    if (!ruleOptions.dtstart) {
      ruleOptions.dtstart = dtstart;
    }
    const rule = new RRule(ruleOptions as any);
    const occurrences = rule.between(dtstart, horizonDate, true);

    const templateData = series.templateData as any;
    let createdCount = 0;

    for (const occurrenceDate of occurrences) {
      // Check if there is an exception for this date
      const exception = series.exceptions.find(
        (e) => e.occurrenceDate.getTime() === occurrenceDate.getTime(),
      );

      if (exception?.isDeleted) continue;

      try {
        // Attempt to create the task. The @@unique([seriesId, occurrenceDate]) 
        // constraint will prevent duplicates if we use skipDuplicates or handle the error.
        // Prisma's createMany with skipDuplicates is efficient for this.
        
        await this.prisma.task.upsert({
          where: {
            seriesId_occurrenceDate: {
              seriesId: series.id,
              occurrenceDate: occurrenceDate,
            },
          },
          // Don't overwrite user edits on already-materialized tasks. New
          // rows below pick up dueDate from `create:`. Existing rows missing
          // dueDate from a prior buggy build are repaired by
          // `scripts/backfill-recurring-task-due-dates.ts`.
          update: {},
          create: {
            clientId: series.clientId,
            seriesId: series.id,
            occurrenceDate: occurrenceDate,
            // The visible due date for a materialized instance equals its
            // occurrenceDate. Without this the task list shows "no due date"
            // and customers think their dates have disappeared.
            dueDate: occurrenceDate,
            title: exception?.overrides?.['title'] || templateData.title,
            description: exception?.overrides?.['description'] || templateData.description,
            status: TaskStatus.TODO,
            priority: templateData.priority || 'MEDIUM',
            worksheetId: templateData.worksheetId,
            createdBy: templateData.createdBy,
            assignedTo: templateData.assignedTo,
            isMaterialized: true,
            isRecurring: false, // Individual tasks are not "the" recurring record anymore
            billingMode: templateData.billingMode || 'time',
            isLodgement: Boolean(templateData.isLodgement),
          },
        });
        createdCount++;
      } catch (error) {
        // If it fails due to unique constraint, we just skip it (it's already materialized)
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
          this.logger.error(`Failed to materialize occurrence ${occurrenceDate} for series ${seriesId}: ${error.message}`);
        }
      }
    }

    // Update the lastMaterializedUntil field
    await this.prisma.recurringTaskSeries.update({
      where: { id: seriesId },
      data: { lastMaterializedUntil: horizonDate },
    });

    return createdCount;
  }

  /**
   * Creates an exception for a specific occurrence date.
   */
  async createException(params: {
    seriesId: string;
    occurrenceDate: Date;
    isDeleted?: boolean;
    overrides?: any;
  }): Promise<void> {
    await this.prisma.recurrenceException.upsert({
      where: {
        seriesId_occurrenceDate: {
          seriesId: params.seriesId,
          occurrenceDate: params.occurrenceDate,
        },
      },
      update: {
        isDeleted: params.isDeleted ?? false,
        overrides: params.overrides ?? Prisma.JsonNull,
      },
      create: {
        seriesId: params.seriesId,
        occurrenceDate: params.occurrenceDate,
        isDeleted: params.isDeleted ?? false,
        overrides: params.overrides ?? Prisma.JsonNull,
      },
    });
  }

  /**
   * Ends a series at a given date and creates a new one for the future.
   */
  async splitSeries(params: {
    oldSeriesId: string;
    splitDate: Date;
    newTemplateData: any;
    newRRule: string;
    clientId: string;
  }): Promise<string> {
    // 1. End the old series
    await this.prisma.recurringTaskSeries.update({
      where: { id: params.oldSeriesId },
      data: { status: 'ended' }, // Or update the rrule to have an UNTIL date
    });

    // 2. Create the new series
    return this.createSeries({
      clientId: params.clientId,
      templateData: params.newTemplateData,
      rrule: params.newRRule,
      timezone: 'UTC', // Should be passed from series
      startDate: params.splitDate,
      endCondition: { type: 'never' },
    });
  }

  /**
   * Nightly job to roll the horizon forward for all active series.
   */
  async rollAllHorizons(): Promise<void> {
    const activeSeries = await this.prisma.recurringTaskSeries.findMany({
      where: { status: 'active' },
    });

    this.logger.log(`Rolling horizons for ${activeSeries.length} active recurring series...`);

    for (const series of activeSeries) {
      try {
        const count = await this.materializeSeries(series.id, series.materializeAheadDays);
        if (count > 0) {
          this.logger.debug(`Materialized ${count} new tasks for series ${series.id}`);
        }
      } catch (error) {
        this.logger.error(`Error materializing series ${series.id}: ${error.message}`);
      }
    }
  }

  /**
   * Migrates legacy recurring tasks to the new model.
   */
  async migrateLegacyTasks(): Promise<{ migrated: number; errors: number }> {
    const legacyTasks = await this.prisma.task.findMany({
      where: { isRecurring: true, isDeleted: false },
    });

    this.logger.log(`Migrating ${legacyTasks.length} legacy recurring tasks...`);
    let migrated = 0;
    let errors = 0;

    for (const task of legacyTasks) {
      try {
        const rule = task.recurrenceRule as any;
        if (!rule || !rule.frequency) continue;

        // Convert legacy rule to RRULE string
        const freqMap: Record<string, string> = {
          daily: 'DAILY',
          weekly: 'WEEKLY',
          monthly: 'MONTHLY',
          yearly: 'YEARLY',
        };
        const rruleString = `FREQ=${freqMap[rule.frequency]};INTERVAL=${rule.interval || 1}${
          rule.remaining ? `;COUNT=${rule.remaining}` : ''
        }`;

        await this.prisma.$transaction(async (tx) => {
          const series = await tx.recurringTaskSeries.create({
            data: {
              clientId: task.clientId,
              rrule: rruleString,
              timezone: rule.timezone || 'UTC',
              startDate: task.startDate || task.createdAt,
              templateData: {
                title: task.title,
                description: task.description,
                priority: task.priority,
                worksheetId: task.worksheetId,
                createdBy: task.createdBy,
                assignedTo: task.assignedTo,
                billingMode: task.billingMode,
                isLodgement: task.isLodgement,
              },
              endCondition: rule.endCondition || { type: 'never' },
            },
          });

          await tx.task.update({
            where: { id: task.id },
            data: {
              seriesId: series.id,
              occurrenceDate: task.startDate || task.createdAt,
              isRecurring: false,
              recurrenceRule: Prisma.JsonNull,
            },
          });
        });
        migrated++;
      } catch (error) {
        this.logger.error(`Failed to migrate task ${task.id}: ${error.message}`);
        errors++;
      }
    }

    return { migrated, errors };
  }
}
