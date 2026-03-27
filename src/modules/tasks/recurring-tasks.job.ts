import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma, TaskPriority, TaskStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

type RecurrenceRuleJson = {
  frequency?: 'daily' | 'weekly' | 'monthly' | 'yearly';
  remaining?: number;
  lastRecurredAt?: string;
};

function parseRule(raw: Prisma.JsonValue | null): RecurrenceRuleJson | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw as RecurrenceRuleJson;
}

const MS: Record<string, number> = {
  daily: 86400_000,
  weekly: 7 * 86400_000,
  monthly: 30 * 86400_000,
  yearly: 365 * 86400_000,
};

@Injectable()
export class RecurringTasksJob {
  private readonly logger = new Logger(RecurringTasksJob.name);

  constructor(private readonly prisma: PrismaService) {}

  @Cron(CronExpression.EVERY_HOUR)
  async handleRecurringTemplates() {
    const templates = await this.prisma.task.findMany({
      where: { isRecurring: true, isDeleted: false },
      include: { assignees: true },
    });

    const now = Date.now();
    let spawned = 0;

    for (const t of templates) {
      const rule = parseRule(t.recurrenceRule);
      if (!rule?.frequency) continue;
      const remaining = rule.remaining;
      const unlimited =
        remaining === undefined || remaining === null;
      if (!unlimited && remaining <= 0) continue;

      const intervalMs = MS[rule.frequency];
      if (!intervalMs) continue;

      const last = rule.lastRecurredAt
        ? new Date(rule.lastRecurredAt).getTime()
        : new Date(t.createdAt).getTime();
      if (now - last < intervalMs) continue;

      try {
        await this.prisma.$transaction(async (tx) => {
          const title = t.title.includes('(Recurring)')
            ? t.title
            : `${t.title} (Recurring)`;

          const created = await tx.task.create({
            data: {
              title,
              description: t.description ?? undefined,
              status: TaskStatus.TODO,
              priority: t.priority ?? TaskPriority.MEDIUM,
              worksheetId: t.worksheetId,
              clientId: t.clientId,
              createdBy: t.createdBy,
              assignedTo: t.assignedTo,
              assignedBy: t.assignedBy ?? undefined,
              dueDate: t.dueDate ?? undefined,
              isRecurring: false,
              isLodgement: t.isLodgement,
            },
          });

          if (t.assignees.length) {
            await tx.taskAssignee.createMany({
              data: t.assignees.map((a) => ({
                taskId: created.id,
                userId: a.userId,
              })),
              skipDuplicates: true,
            });
          }

          const nextRemaining =
            unlimited ? undefined : (remaining as number) - 1;
          const nextRule: RecurrenceRuleJson = {
            ...rule,
            lastRecurredAt: new Date().toISOString(),
          };
          if (!unlimited) {
            nextRule.remaining = nextRemaining;
          }

          if (!unlimited && nextRemaining !== undefined && nextRemaining <= 0) {
            await tx.task.update({
              where: { id: t.id },
              data: {
                isRecurring: false,
                recurrenceRule: nextRule as Prisma.InputJsonValue,
              },
            });
          } else {
            await tx.task.update({
              where: { id: t.id },
              data: { recurrenceRule: nextRule as Prisma.InputJsonValue },
            });
          }
        });
        spawned += 1;
      } catch (e) {
        this.logger.warn({
          msg: 'recurring_task_spawn_failed',
          taskId: t.id,
          err: String(e),
        });
      }
    }

    if (spawned > 0) {
      this.logger.log({ msg: 'recurring_tasks_spawned', count: spawned });
    }
  }
}
