import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  CrmLeadStatus,
  Prisma,
  TaskPriority,
  TaskStatus,
  UserRole,
} from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { isClientPortalUser } from '../../common/utils/tenant-member-policy.util';
import { PrismaService } from '../../prisma/prisma.service';
import type { DashboardOverviewQueryDto } from './dto/dashboard-overview-query.dto';

function computeTrend(recent: number, previous: number) {
  let percent = 0;
  let direction: 'up' | 'down' | 'neutral' = 'neutral';
  if (previous === 0 && recent > 0) {
    percent = 100;
    direction = 'up';
  } else if (previous > 0) {
    percent = Number((((recent - previous) / previous) * 100).toFixed(2));
    direction = percent > 0 ? 'up' : percent < 0 ? 'down' : 'neutral';
  }
  if (percent > 150) percent = 150;
  if (percent < -150) percent = -150;
  return { percent, direction, recent, previous };
}

function addUtcDays(d: Date, days: number): Date {
  const x = new Date(d);
  x.setUTCDate(x.getUTCDate() + days);
  return x;
}

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId) {
      throw new ForbiddenException('Client context required');
    }
    return actor.clientId;
  }

  private taskScope(
    actor: AuthenticatedUser,
    clientId: string,
  ): Prisma.TaskWhereInput {
    const base: Prisma.TaskWhereInput = { clientId, isDeleted: false };
    if (actor.role === UserRole.CLIENT) {
      return {
        ...base,
        OR: [
          { assignedTo: actor.userId },
          { assignees: { some: { userId: actor.userId } } },
        ],
      };
    }
    return base;
  }

  private rangeStart(
    range: DashboardOverviewQueryDto['range'],
  ): Date | undefined {
    if (!range || range === 'all') return undefined;
    const d = new Date();
    if (range === 'daily') d.setUTCDate(d.getUTCDate() - 1);
    else if (range === 'weekly') d.setUTCDate(d.getUTCDate() - 7);
    else if (range === 'monthly') d.setUTCMonth(d.getUTCMonth() - 1);
    return d;
  }

  async getOverview(
    actor: AuthenticatedUser,
    query?: DashboardOverviewQueryDto,
  ) {
    const clientId = this.requireClient(actor);
    const taskWhere = this.taskScope(actor, clientId);
    const since = this.rangeStart(query?.range);
    const metrics = query?.metrics ?? 'standard';

    const portal = await isClientPortalUser(actor, this.prisma);

    const [groups, worksheetsCount, recentTasks] = await Promise.all([
      this.prisma.task.groupBy({
        by: ['status'],
        where: taskWhere,
        _count: { _all: true },
      }),
      this.prisma.worksheet.count({
        where: {
          clientId,
          isDeleted: false,
          ...(actor.role === UserRole.CLIENT
            ? {
                tasks: {
                  some: {
                    assignedTo: actor.userId,
                    isDeleted: false,
                  },
                },
              }
            : {}),
        },
      }),
      this.prisma.task.findMany({
        where: {
          ...taskWhere,
          ...(since ? { updatedAt: { gte: since } } : {}),
        },
        orderBy: { updatedAt: 'desc' },
        take: 8,
        select: {
          id: true,
          title: true,
          status: true,
          priority: true,
          dueDate: true,
          updatedAt: true,
          worksheet: { select: { id: true, name: true } },
        },
      }),
    ]);

    const byStatus: Partial<Record<TaskStatus, number>> = {};
    let total = 0;
    for (const g of groups) {
      byStatus[g.status] = g._count._all;
      total += g._count._all;
    }

    const completed = byStatus[TaskStatus.COMPLETED] ?? 0;
    const active = total - completed;

    let leads: {
      total: number;
      byStatus: Partial<Record<CrmLeadStatus, number>>;
    } | null = null;

    if (!portal) {
      const leadGroups = await this.prisma.crmLead.groupBy({
        by: ['status'],
        where: { clientId },
        _count: { _all: true },
      });
      const byLead: Partial<Record<CrmLeadStatus, number>> = {};
      let leadTotal = 0;
      for (const g of leadGroups) {
        byLead[g.status] = g._count._all;
        leadTotal += g._count._all;
      }
      leads = { total: leadTotal, byStatus: byLead };
    }

    const base = {
      range: query?.range ?? 'all',
      metrics,
      tasks: {
        total,
        active,
        completed,
        byStatus,
      },
      worksheets: { total: worksheetsCount },
      leads,
      recentTasks,
    };

    if (metrics !== 'full') {
      return base;
    }

    const startOfToday = new Date();
    startOfToday.setUTCHours(0, 0, 0, 0);
    const endOfWeek = addUtcDays(startOfToday, 8);

    const [
      byPriority,
      overdue,
      dueInNext7Days,
      teamMembers,
      notificationsUnread,
      integrationConnections,
      periodNow,
      periodPrev,
    ] = await Promise.all([
      this.prisma.task.groupBy({
        by: ['priority'],
        where: taskWhere,
        _count: { _all: true },
      }),
      this.prisma.task.count({
        where: {
          ...taskWhere,
          status: { not: TaskStatus.COMPLETED },
          dueDate: { lt: startOfToday },
        },
      }),
      this.prisma.task.count({
        where: {
          ...taskWhere,
          status: { not: TaskStatus.COMPLETED },
          dueDate: {
            gte: startOfToday,
            lt: endOfWeek,
          },
        },
      }),
      this.prisma.user.count({
        where: { clientId, isActive: true },
      }),
      this.prisma.notification.count({
        where: {
          readAt: null,
          OR: [
            { userId: actor.userId },
            { userId: null, clientId },
          ],
        },
      }),
      this.prisma.integrationConnection.count({
        where: { clientId },
      }),
      (() => {
        const end = new Date();
        const start = new Date(end);
        start.setUTCDate(start.getUTCDate() - 7);
        return { start, end };
      })(),
      (() => {
        const end = new Date();
        end.setUTCDate(end.getUTCDate() - 7);
        const start = new Date(end);
        start.setUTCDate(start.getUTCDate() - 7);
        return { start, end };
      })(),
    ]);

    const byPriorityMap: Partial<Record<TaskPriority, number>> = {};
    for (const g of byPriority) {
      byPriorityMap[g.priority] = g._count._all;
    }

    const [
      tasksCreatedCur,
      tasksCreatedPrev,
      tasksCompletedCur,
      tasksCompletedPrev,
      commStats,
    ] = await Promise.all([
      this.prisma.task.count({
        where: {
          ...taskWhere,
          createdAt: { gte: periodNow.start, lte: periodNow.end },
        },
      }),
      this.prisma.task.count({
        where: {
          ...taskWhere,
          createdAt: { gte: periodPrev.start, lt: periodPrev.end },
        },
      }),
      this.prisma.task.count({
        where: {
          ...taskWhere,
          status: TaskStatus.COMPLETED,
          updatedAt: { gte: periodNow.start, lte: periodNow.end },
        },
      }),
      this.prisma.task.count({
        where: {
          ...taskWhere,
          status: TaskStatus.COMPLETED,
          updatedAt: { gte: periodPrev.start, lt: periodPrev.end },
        },
      }),
      this.communicationAggregate(actor, clientId),
    ]);

    return {
      ...base,
      tasks: {
        ...base.tasks,
        byPriority: byPriorityMap,
        overdue,
        dueInNext7Days,
      },
      team: { activeMembers: teamMembers },
      notifications: { unread: notificationsUnread },
      integrations: { connections: integrationConnections },
      communication: commStats,
      trends: {
        windowDays: 7,
        tasksCreated: computeTrend(tasksCreatedCur, tasksCreatedPrev),
        tasksCompleted: computeTrend(tasksCompletedCur, tasksCompletedPrev),
      },
    };
  }

  private async communicationAggregate(
    actor: AuthenticatedUser,
    clientId: string,
  ) {
    if (actor.role === UserRole.USER) {
      const [folders, agg] = await Promise.all([
        this.prisma.communicationFolder.count({
          where: { clientId, isActive: true },
        }),
        this.prisma.communicationFile.aggregate({
          where: { clientId },
          _count: true,
          _sum: { sizeBytes: true },
        }),
      ]);
      return {
        folders,
        files: agg._count,
        storageBytes: agg._sum.sizeBytes ?? 0,
      };
    }

    const accessible = await this.prisma.communicationFolder.findMany({
      where: {
        clientId,
        isActive: true,
        OR: [
          { createdById: actor.userId },
          { members: { some: { userId: actor.userId } } },
        ],
      },
      select: { id: true },
    });
    const ids = accessible.map((f) => f.id);
    if (ids.length === 0) {
      return { folders: 0, files: 0, storageBytes: 0 };
    }
    const agg = await this.prisma.communicationFile.aggregate({
      where: { folderId: { in: ids } },
      _count: true,
      _sum: { sizeBytes: true },
    });
    return {
      folders: ids.length,
      files: agg._count,
      storageBytes: agg._sum.sizeBytes ?? 0,
    };
  }
}
