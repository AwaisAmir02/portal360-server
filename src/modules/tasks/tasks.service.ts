import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import {
  Prisma,
  StoredAssetResourceType,
  TaskStatus,
  TenantMemberKind,
  UserRole,
} from '@prisma/client';
import { RRule } from 'rrule';
import { DateTime } from 'luxon';
import { RealtimeEventsService } from '../../common/services/realtime-events.service';
import { assertNotClientPortal } from '../../common/utils/tenant-member-policy.util';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PlanLimitsService } from '../billing/plan-limits.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { StorageService } from '../../storage/storage.service';
import { WorkflowAutomationService } from '../workflow-automation/workflow-automation.service';
import { CreateTaskDto } from './dto/create-task.dto';
import { UpdateTaskDto } from './dto/update-task.dto';
import { AddCommentDto } from './dto/add-comment.dto';
import { AddAttachmentDto } from './dto/add-attachment.dto';
import { AddChecklistItemDto } from './dto/add-checklist-item.dto';
import { UpdateChecklistItemDto } from './dto/update-checklist-item.dto';
import { ListTasksQueryDto } from './dto/list-tasks-query.dto';
import { CreateSubtaskDto } from './dto/create-subtask.dto';
import { CreateSubtaskItemDto } from './dto/create-subtask-item.dto';
import { UpdateSubtaskDto } from './dto/update-subtask.dto';
import { RecurrenceService } from './recurrence.service';

const taskWithAssigneesInclude = {
  assignees: {
    include: {
      user: {
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          fullName: true,
        },
      },
    },
  },
} satisfies Prisma.TaskInclude;

const subtasksInclude = {
  subtasks: {
    where: { isDeleted: false },
    orderBy: { orderIndex: 'asc' as const },
    include: {
      assignees: {
        include: {
          user: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
              fullName: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.TaskInclude;

const customStatusSelect = {
  select: { id: true, name: true, color: true, awaitingClientApproval: true, awaitingInternalApproval: true },
} as const;

const taskListInclude = {
  worksheet: { select: { id: true, name: true } },
  customStatus: customStatusSelect,
  ...taskWithAssigneesInclude,
  tagsRelation: {
    select: {
      tag: true,
    },
  },
} satisfies Prisma.TaskInclude;

const taskReturnInclude = {
  customStatus: customStatusSelect,
  checklistTemplate: { select: { id: true, name: true } },
  subtaskTemplate: { select: { id: true, name: true } },
  ...taskWithAssigneesInclude,
  ...subtasksInclude,
  tagsRelation: {
    select: {
      tag: true,
    },
  },
} satisfies Prisma.TaskInclude;

const taskDetailInclude = {
  worksheet: true,
  customStatus: customStatusSelect,
  checklistTemplate: { select: { id: true, name: true } },
  subtaskTemplate: { select: { id: true, name: true } },
  assignees: taskWithAssigneesInclude.assignees,
  comments: {
    orderBy: { createdAt: 'desc' as const },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          fullName: true,
        },
      },
    },
  },
  attachments: true,
  checklistItems: true,
  timeEntries: { orderBy: { startTime: 'desc' as const } },
  taskBillingItems: {
    include: {
      billingItem: true,
    },
  },
  creator: {
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      fullName: true,
    },
  },
  assignee: {
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      fullName: true,
    },
  },
  ...subtasksInclude,
  tagsRelation: {
    select: {
      tag: true,
    },
  },
} satisfies Prisma.TaskInclude;

@Injectable()
export class TasksService {
  private readonly logger = new Logger(TasksService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeEventsService,
    private readonly redis: RedisService,
    private readonly storage: StorageService,
    private readonly planLimits: PlanLimitsService,
    private readonly workflowAutomation: WorkflowAutomationService,
    private readonly recurrence: RecurrenceService,
  ) {}

  private async createImmediateRecurringInstances(
    tx: Prisma.TransactionClient,
    templateTask: any,
    assigneeIds: string[],
    createdBy: string,
  ): Promise<void> {
    const rule = templateTask.recurrenceRule as any;
    if (!rule || !rule.frequency || !rule.startDate) {
      console.log('[RECURRING] No valid recurrence rule found');
      return;
    }

    const now = new Date();
    const startDate = new Date(rule.startDate);
    
    // Only create immediate instances if start date is today or in the past
    if (startDate > now) {
      console.log('[RECURRING] Start date is in future, skipping immediate creation');
      return;
    }

    const frequency = rule.frequency;
    const interval = rule.interval || 1;
    const remaining = rule.remaining;
    const endCondition = rule.endCondition || 'after_occurrences';
    
    console.log('[RECURRING] Processing recurring task:', {
      frequency,
      interval,
      remaining,
      endCondition,
      startDate: startDate.toISOString(),
    });

    // Calculate how many instances to create immediately
    let instancesToCreate = 0;
    
    if (endCondition === 'after_occurrences' && remaining !== undefined && remaining !== null) {
      // For "after N occurrences", create exactly N tasks
      // But also respect end date if provided
      instancesToCreate = remaining;
      console.log(`[RECURRING] After occurrences mode: will create ${instancesToCreate} tasks`);
      
      // If end date is also provided, calculate max tasks that fit within date range
      if (rule.endDate) {
        const endDate = new Date(rule.endDate);
        const diffMs = endDate.getTime() - startDate.getTime();
        
        let intervalMs = 0;
        switch (frequency) {
          case 'daily':
            intervalMs = interval * 24 * 60 * 60 * 1000;
            break;
          case 'weekly':
            intervalMs = interval * 7 * 24 * 60 * 60 * 1000;
            break;
          case 'monthly':
            intervalMs = interval * 30 * 24 * 60 * 60 * 1000;
            break;
          case 'yearly':
            intervalMs = interval * 365 * 24 * 60 * 60 * 1000;
            break;
        }
        
        if (intervalMs > 0) {
          const maxByDate = Math.floor(diffMs / intervalMs) + 1;
          // Use whichever is smaller - occurrence limit or date limit
          instancesToCreate = Math.min(instancesToCreate, maxByDate);
          console.log(`[RECURRING] End date also set: limiting to ${instancesToCreate} tasks (min of ${remaining} occurrences and ${maxByDate} by date)`);
        }
      }
    } else if (endCondition === 'by_date' && rule.endDate) {
      // For "by date", calculate how many instances fit between start and end date
      const endDate = new Date(rule.endDate);
      const diffMs = endDate.getTime() - startDate.getTime();
      
      let intervalMs = 0;
      switch (frequency) {
        case 'daily':
          intervalMs = interval * 24 * 60 * 60 * 1000;
          break;
        case 'weekly':
          intervalMs = interval * 7 * 24 * 60 * 60 * 1000;
          break;
        case 'monthly':
          intervalMs = interval * 30 * 24 * 60 * 60 * 1000; // Approximate
          break;
        case 'yearly':
          intervalMs = interval * 365 * 24 * 60 * 60 * 1000; // Approximate
          break;
      }
      
      if (intervalMs > 0) {
        instancesToCreate = Math.floor(diffMs / intervalMs) + 1; // +1 to include start date
      }
      console.log(`[RECURRING] By date mode: will create ${instancesToCreate} tasks until ${endDate.toISOString()}`);
    } else if (endCondition === 'no_end') {
      // For unlimited, create just a few initial instances
      // The cron job will handle future instances
      instancesToCreate = 5; // Create 5 initial instances
      console.log(`[RECURRING] No end mode: will create ${instancesToCreate} initial tasks`);
    }

    // Limit to reasonable number to avoid creating too many tasks at once
    instancesToCreate = Math.min(instancesToCreate, 50);

    console.log(`[RECURRING] Final count: will create ${instancesToCreate} instances`);

    // Create the recurring instances
    for (let i = 0; i < instancesToCreate; i++) {
      try {
        let instanceDate = new Date(startDate);
        
        switch (frequency) {
          case 'daily':
            instanceDate.setDate(instanceDate.getDate() + (i * interval));
            break;
          case 'weekly':
            instanceDate.setDate(instanceDate.getDate() + (i * interval * 7));
            break;
          case 'monthly':
            instanceDate.setMonth(instanceDate.getMonth() + (i * interval));
            break;
          case 'yearly':
            instanceDate.setFullYear(instanceDate.getFullYear() + (i * interval));
            break;
        }

        // Use the same title for all tasks (no "(Recurring)" suffix)
        const title = templateTask.title;

        // Calculate due date based on the original due date offset from start date
        let instanceDueDate = templateTask.dueDate;
        if (templateTask.dueDate) {
          const originalDueDate = new Date(templateTask.dueDate);
          const startDateTime = new Date(startDate);
          const daysDiff = Math.floor((originalDueDate.getTime() - startDateTime.getTime()) / (24 * 60 * 60 * 1000));
          
          // Apply the same offset to each instance date
          instanceDueDate = new Date(instanceDate);
          instanceDueDate.setDate(instanceDueDate.getDate() + daysDiff);
        }

        console.log(`[RECURRING] Creating instance ${i + 1}/${instancesToCreate}: ${title}, due: ${instanceDueDate?.toISOString()}`);

        const instanceTask = await tx.task.create({
          data: {
            title,
            description: templateTask.description ?? undefined,
            status: TaskStatus.TODO,
            priority: templateTask.priority ?? 'MEDIUM',
            worksheetId: templateTask.worksheetId,
            clientId: templateTask.clientId,
            createdBy,
            assignedTo: templateTask.assignedTo,
            assignedBy: templateTask.assignedBy ?? undefined,
            dueDate: instanceDueDate,
            isRecurring: false,
            isLodgement: templateTask.isLodgement,
            // Add a flag to identify this as a recurring instance
            recurrenceRule: { isRecurringInstance: true } as Prisma.InputJsonValue,
          },
        });

        console.log(`[RECURRING] Successfully created instance ${i + 1} with ID: ${instanceTask.id}`);

        if (assigneeIds.length) {
          await tx.taskAssignee.createMany({
            data: assigneeIds.map((userId) => ({
              taskId: instanceTask.id,
              userId,
            })),
            skipDuplicates: true,
          });
        }
      } catch (error) {
        console.error(`[RECURRING] Error creating instance ${i + 1}:`, error);
        throw error; // Re-throw to fail the transaction
      }
    }
    
    console.log(`[RECURRING] Completed creating ${instancesToCreate} instances`);
  }

  private statsPulse(clientId: string) {
    this.realtime.emitDashboardStatsUpdated(clientId, 'tasks');
  }

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId)
      throw new ForbiddenException('Client scope is required');
    return actor.clientId;
  }

  private async getTaskForActor(actor: AuthenticatedUser, id: string) {
    const clientId = this.requireClient(actor);
    const task = await this.prisma.task.findFirst({
      where: { id, clientId, isDeleted: false },
      include: { worksheet: true, assignees: { select: { userId: true } } },
    });
    if (!task) throw new NotFoundException('Task not found');
    if (actor.role === UserRole.CLIENT) {
      const allowed =
        task.assignedTo === actor.userId ||
        task.assignees.some((a) => a.userId === actor.userId);
      if (!allowed) {
        throw new ForbiddenException(
          'You can only access tasks assigned to you',
        );
      }
    }
    return task;
  }

  private sanitizeJsonValue(value: unknown): unknown {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      return value;
    }
    if (value instanceof Date) {
      return value.toISOString();
    }
    if (Array.isArray(value)) {
      return value
        .map((item) => this.sanitizeJsonValue(item))
        .filter((item) => item !== undefined);
    }
    if (typeof value === 'object') {
      const entries = Object.entries(value as Record<string, unknown>)
        .map(([key, item]) => [key, this.sanitizeJsonValue(item)] as const)
        .filter(([, item]) => item !== undefined);
      return Object.fromEntries(entries) as Prisma.InputJsonObject;
    }
    return String(value);
  }

  private resolveCreateAssigneeIds(dto: CreateTaskDto): string[] {
    if (dto.assignedToIds !== undefined) {
      return [
        ...new Set(dto.assignedToIds.map((id) => id.trim()).filter(Boolean)),
      ];
    }
    if (dto.assignedTo?.trim()) {
      return [dto.assignedTo.trim()];
    }
    return [];
  }

  private resolveUpdateAssigneePatch(dto: UpdateTaskDto): {
    shouldUpdate: boolean;
    ids?: string[];
  } {
    if (dto.assignedToIds !== undefined) {
      const ids = [
        ...new Set(dto.assignedToIds.map((id) => id.trim()).filter(Boolean)),
      ];
      return { shouldUpdate: true, ids };
    }
    if (dto.assignedTo !== undefined) {
      const t = dto.assignedTo.trim();
      return { shouldUpdate: true, ids: t ? [t] : [] };
    }
    return { shouldUpdate: false };
  }

  private async validateAssigneeUsers(clientId: string, ids: string[]) {
    if (ids.length === 0) return;
    /** Tenant owner uses USER; team invites use CLIENT + STAFF (see TeamService.createMember). */
    const found = await this.prisma.user.findMany({
      where: {
        id: { in: ids },
        clientId,
        isActive: true,
        OR: [
          {
            role: UserRole.USER,
            OR: [{ memberKind: null }, { memberKind: TenantMemberKind.STAFF }],
          },
          {
            role: UserRole.CLIENT,
            memberKind: TenantMemberKind.STAFF,
          },
        ],
      },
      select: { id: true },
    });
    if (found.length !== ids.length) {
      throw new NotFoundException(
        'One or more assignees are invalid (must be active staff users in this workspace)',
      );
    }
  }

  private async syncTaskAssignees(
    tx: Prisma.TransactionClient,
    taskId: string,
    userIds: string[],
  ) {
    await tx.taskAssignee.deleteMany({ where: { taskId } });
    if (userIds.length > 0) {
      await tx.taskAssignee.createMany({
        data: userIds.map((userId) => ({ taskId, userId })),
      });
    }
  }

  private async syncSubtaskAssigneesInTx(
    tx: Prisma.TransactionClient,
    subtaskId: string,
    userIds: string[],
  ) {
    await tx.taskSubtaskAssignee.deleteMany({ where: { subtaskId } });
    if (userIds.length > 0) {
      await tx.taskSubtaskAssignee.createMany({
        data: userIds.map((userId) => ({ subtaskId, userId })),
      });
    }
  }

  private async createSubtasksForTaskInTx(
    tx: Prisma.TransactionClient,
    clientId: string,
    taskId: string,
    items: CreateSubtaskItemDto[],
  ) {
    if (!items?.length) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const ids = [
        ...new Set(
          (item.assignedToIds ?? []).map((x) => x.trim()).filter(Boolean),
        ),
      ];
      if (ids.length) await this.validateAssigneeUsers(clientId, ids);
      const sub = await tx.taskSubtask.create({
        data: {
          taskId,
          title: item.title.trim(),
          dueDate: item.dueDate ? new Date(item.dueDate) : undefined,
          priority: item.priority ?? 'MEDIUM',
          orderIndex: item.orderIndex ?? i,
        },
      });
      if (ids.length) {
        await this.syncSubtaskAssigneesInTx(tx, sub.id, ids);
      }
    }
  }

  private assigneeUserIdsFromTask(task: {
    assignedTo: string | null;
    assignees?: { userId: string }[];
  }): string[] {
    const fromJoin = task.assignees?.map((a) => a.userId) ?? [];
    const merged = [...fromJoin];
    if (task.assignedTo && !merged.includes(task.assignedTo)) {
      merged.unshift(task.assignedTo);
    }
    return [...new Set(merged.filter(Boolean))] as string[];
  }

  private async createLog(params: {
    taskId: string;
    action: string;
    performedBy: string;
    notes?: string;
    changes?: Record<string, unknown>;
  }) {
    const changes =
      (this.sanitizeJsonValue(params.changes ?? {}) as Prisma.InputJsonObject) || {};
    await this.prisma.taskLog.create({
      data: {
        taskId: params.taskId,
        action: params.action,
        performedBy: params.performedBy,
        notes: params.notes,
        changes,
      },
    });
  }

  private async attachStoredAsset(
    fileUrl: string,
    resourceId: string,
  ): Promise<void> {
    const assetId = this.storage.assetIdFromUrl(fileUrl);
    if (!assetId) return;
    await this.storage.attachResource(assetId, resourceId);
  }

  private async pushNotification(data: {
    event: string;
    title: string;
    body: string;
    clientId?: string | null;
    userId?: string | null;
    meta?: Record<string, unknown>;
  }) {
    const meta =
      (this.sanitizeJsonValue(data.meta ?? {}) as Prisma.InputJsonObject) || {};
    await this.prisma.notification.create({
      data: {
        event: data.event,
        title: data.title,
        body: data.body,
        clientId: data.clientId ?? null,
        userId: data.userId ?? null,
        meta,
      },
    });
    const wsPayload = {
      title: data.title,
      body: data.body,
      event: data.event,
      meta,
    };
    /** Always publish — task notifications must not depend on a Bull worker process. */
    await this.redis.publishWs({
      event: data.event,
      clientId: data.clientId,
      userId: data.userId,
      payload: wsPayload,
    });
  }

  private async notifyUsers(
    event: string,
    title: string,
    body: string,
    clientId: string,
    userIds: string[],
    meta: Record<string, unknown>,
    excludeUserId?: string,
  ) {
    const targets = [
      ...new Set(userIds.filter((id) => id && id !== excludeUserId)),
    ];
    for (const userId of targets) {
      await this.pushNotification({
        event,
        title,
        body,
        clientId,
        userId,
        meta,
      });
    }
  }

  async create(actor: AuthenticatedUser, dto: CreateTaskDto) {
    console.log('[CREATE_TASK] Starting task creation with recurring:', dto.isRecurring, 'rule:', dto.recurrenceRule);
    const clientId = this.requireClient(actor);
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only USER can create tasks');
    }
    await this.planLimits.assertCanCreateTask(clientId);
    const worksheet = await this.prisma.worksheet.findFirst({
      where: { id: dto.worksheetId.trim(), clientId, isDeleted: false },
    });
    if (!worksheet) throw new NotFoundException('Worksheet not found');

    const assigneeIds = this.resolveCreateAssigneeIds(dto);
    await this.validateAssigneeUsers(clientId, assigneeIds);

    let description = dto.description?.trim();
    let templateIdForChecklist = dto.checklistTemplateId?.trim();
    let templateIdForSubtasks = dto.subtaskTemplateId?.trim();

    if (dto.taskTemplateId?.trim()) {
      console.log(`[CREATE_TASK] Using legacy taskTemplateId: ${dto.taskTemplateId}`);
      const tt = await this.prisma.taskTemplate.findFirst({
        where: { id: dto.taskTemplateId.trim(), clientId },
        select: { id: true, description: true, checklistTemplateId: true },
      });
      if (tt) {
        if (!description && tt.description?.trim()) {
          description = tt.description.trim();
        }
        if (!templateIdForChecklist && tt.checklistTemplateId) {
          templateIdForChecklist = tt.checklistTemplateId;
        }
        if (!templateIdForSubtasks) {
          templateIdForSubtasks = tt.id;
        }
      } else {
        console.warn(`[CREATE_TASK] taskTemplateId ${dto.taskTemplateId} not found`);
      }
    }
    
    console.log(`[CREATE_TASK] Resolved templates - Checklist: ${templateIdForChecklist}, Subtasks: ${templateIdForSubtasks}`);

    const task = await this.prisma.$transaction(async (tx) => {
      if (dto.isRecurring && dto.recurrenceRule?.rrule) {
        // New recurrence model
        const rrule = dto.recurrenceRule.rrule as string;
        const timezone = (dto.recurrenceRule.timezone as string) || 'UTC';
        const startDate = dto.startDate ? new Date(dto.startDate) : new Date();
        
        const templateData = {
          title: dto.title.trim(),
          description: description,
          priority: dto.priority ?? 'MEDIUM',
          worksheetId: worksheet.id,
          createdBy: actor.userId,
          assignedTo: assigneeIds[0] || null,
          billingMode: 'time',
          isLodgement: dto.isLodgement || false,
        };

        const seriesId = await this.recurrence.createSeries({
          clientId,
          templateData,
          rrule,
          timezone,
          startDate,
          endCondition: dto.recurrenceRule.endCondition || { type: 'never' },
        });

        // After creating the series, we want to return one of the materialized tasks 
        // so the UI has something to show.
        const firstTask = await tx.task.findFirst({
          where: { seriesId, clientId },
          orderBy: { occurrenceDate: 'asc' },
          include: taskReturnInclude,
        });

        if (!firstTask) {
          throw new BadRequestException('Failed to materialize recurring tasks');
        }
        return firstTask;
      }

      // Legacy/Single task creation
      let finalRecurrenceRule = dto.recurrenceRule;
      if (dto.isRecurring && dto.recurrenceRule) {
        finalRecurrenceRule = {
          ...dto.recurrenceRule,
          lastRecurredAt: new Date().toISOString(),
          isRecurringTemplate: true,
        };
      }

      const createData: Prisma.TaskUncheckedCreateInput = {
        title: dto.title.trim(),
        status: dto.status ?? TaskStatus.TODO,
        priority: dto.priority ?? 'MEDIUM',
        worksheetId: worksheet.id,
        createdBy: actor.userId,
        clientId,
        checklistTemplateId: templateIdForChecklist,
        subtaskTemplateId: templateIdForSubtasks,
        isLodgement: dto.isLodgement ?? false,
        isRecurring: dto.isRecurring ?? false,
        ...(dto.lodgementId ? { lodgementId: dto.lodgementId } : {}),
        ...(description ? { description } : {}),
        ...(dto.dueDate ? { dueDate: new Date(dto.dueDate) } : {}),
        ...(dto.startDate ? { startDate: new Date(dto.startDate) } : {}),
        ...(dto.endDate ? { endDate: new Date(dto.endDate) } : {}),
        ...(assigneeIds.length
          ? { assignedBy: actor.userId, assignedTo: assigneeIds[0] }
          : {}),
        ...(finalRecurrenceRule !== undefined
          ? { recurrenceRule: finalRecurrenceRule as Prisma.InputJsonValue }
          : {}),
      };

      const created = await tx.task.create({
        data: createData,
      });
      
      if (assigneeIds.length) {
        await this.syncTaskAssignees(tx, created.id, assigneeIds);
      }

      // Handle immediate recurring task creation AFTER template is created
      // Pass the ORIGINAL recurrence rule with the correct remaining count
      if (dto.isRecurring && dto.recurrenceRule) {
        console.log('[CREATE_TASK] Calling createImmediateRecurringInstances with original rule:', dto.recurrenceRule);
        // Create a temporary task object with the original recurrence rule for instance creation
        const taskForInstances = {
          ...created,
          recurrenceRule: dto.recurrenceRule, // Use original rule with correct remaining count
        };
        await this.createImmediateRecurringInstances(
          tx, 
          taskForInstances, 
          assigneeIds, 
          actor.userId
        );
        console.log('[CREATE_TASK] Finished createImmediateRecurringInstances');
      }

      if (dto.subtasks?.length) {
        await this.createSubtasksForTaskInTx(
          tx,
          clientId,
          created.id,
          dto.subtasks,
        );
      } else if (templateIdForSubtasks) {
        console.log(`[CREATE_TASK] Attempting to materialize subtasks from template: ${templateIdForSubtasks}`);
        const tpl = await tx.taskTemplate.findFirst({
          where: { id: templateIdForSubtasks, clientId },
          include: { subtasks: true },
        });
        if (tpl) {
          console.log(`[CREATE_TASK] Found template "${tpl.name}" with ${tpl.subtasks?.length ?? 0} subtasks`);
          if (tpl.subtasks?.length) {
            for (let i = 0; i < tpl.subtasks.length; i++) {
              const st = tpl.subtasks[i];
              await tx.taskSubtask.create({
                data: {
                  taskId: created.id,
                  title: st.title,
                  priority: st.priority,
                  orderIndex: st.orderIndex ?? i,
                },
              });
            }
          }
        } else {
          console.warn(`[CREATE_TASK] Subtask template ${templateIdForSubtasks} not found for client ${clientId}`);
        }
      }
      if (templateIdForChecklist) {
        const tpl = await tx.checklistTemplate.findFirst({
          where: { id: templateIdForChecklist, clientId },
        });
        if (tpl) {
          const raw = tpl.items;
          const arr = Array.isArray(raw) ? raw : [];
          for (const line of arr) {
            if (typeof line === 'string' && line.trim()) {
              await tx.checklistItem.create({
                data: { taskId: created.id, text: line.trim() },
              });
            }
          }
        }
      }

      return tx.task.findFirstOrThrow({
        where: { id: created.id },
        include: taskReturnInclude,
      });
    });

    await this.createLog({
      taskId: task.id,
      action: 'create',
      performedBy: actor.userId,
      changes: {
        assignedTo: task.assignedTo,
        assigneeIds: this.assigneeUserIdsFromTask(task),
        status: task.status,
        priority: task.priority,
        isLodgement: task.isLodgement,
        isRecurring: task.isRecurring,
        subtaskCount: dto.subtasks?.length ?? 0,
      },
    });

    await this.notifyUsers(
      'task_assigned',
      'Task assigned',
      `${task.title} has been assigned to you`,
      clientId,
      assigneeIds,
      { taskId: task.id, worksheetId: worksheet.id },
    );

    if (assigneeIds.length === 0) {
      await this.pushNotification({
        event: 'task_created',
        title: 'New task',
        body: `${task.title} was created`,
        clientId,
        meta: { taskId: task.id, worksheetId: worksheet.id },
      });
    }

    await this.workflowAutomation.handleTaskCreated(actor, {
      id: task.id,
      title: task.title,
      status: task.status,
      priority: task.priority,
      worksheetId: worksheet.id,
      worksheetName: worksheet.name,
      assigneeIds,
    });

    this.statsPulse(clientId);
    return task;
  }

  async duplicate(actor: AuthenticatedUser, id: string) {
    const clientId = this.requireClient(actor);
    if (actor.role !== UserRole.USER && actor.role !== UserRole.CLIENT) {
      throw new ForbiddenException('Only tenant members can duplicate tasks');
    }
    await this.planLimits.assertCanCreateTask(clientId);

    const source = await this.getTaskForActor(actor, id);
    const taskWithDetails = await this.prisma.task.findFirst({
      where: { id: source.id },
      include: {
        checklistItems: { orderBy: { createdAt: 'asc' } },
        attachments: true,
        assignees: true,
      },
    });
    if (!taskWithDetails) throw new NotFoundException('Task not found');

    const base = source.title.trim();
    const suffix = ' (copy)';
    const newTitle =
      base.length + suffix.length > 200
        ? `${base.slice(0, Math.max(0, 200 - suffix.length))}${suffix}`
        : `${base}${suffix}`;

    const keepAssignees = actor.role === UserRole.USER;
    const assigneeIds = keepAssignees
      ? taskWithDetails.assignees.map((a) => a.userId)
      : [actor.userId];
    const duplicatedAttachments = await Promise.all(
      taskWithDetails.attachments.map(async (attachment) => ({
        ...attachment,
        fileUrl: await this.storage.cloneAssetByUrl(attachment.fileUrl, {
          clientId,
          ownerUserId: attachment.uploadedBy,
          resourceType: StoredAssetResourceType.TASK_ATTACHMENT,
          metadata: {
            duplicatedFromAttachmentId: attachment.id,
            duplicatedFromTaskId: source.id,
          },
        }),
      })),
    );

    const task = await this.prisma.$transaction(async (tx) => {
      const created = await tx.task.create({
        data: {
          title: newTitle,
          description: source.description,
          status: TaskStatus.TODO,
          priority: source.priority,
          worksheetId: source.worksheetId,
          createdBy: actor.userId,
          clientId,
          assignedTo: keepAssignees ? source.assignedTo : actor.userId,
          assignedBy: keepAssignees ? source.assignedBy : actor.userId,
        },
      });

      if (assigneeIds.length) {
        await tx.taskAssignee.createMany({
          data: assigneeIds.map((userId) => ({ taskId: created.id, userId })),
        });
      }

      for (const it of taskWithDetails.checklistItems) {
        await tx.checklistItem.create({
          data: {
            taskId: created.id,
            text: it.text,
            isCompleted: false,
          },
        });
      }

      for (const att of duplicatedAttachments) {
        const createdAttachment = await tx.attachment.create({
          data: {
            taskId: created.id,
            uploadedBy: att.uploadedBy,
            fileUrl: att.fileUrl,
            fileName: att.fileName,
            mimeType: att.mimeType,
            sizeBytes: att.sizeBytes ?? undefined,
          },
        });
        await this.attachStoredAsset(
          createdAttachment.fileUrl,
          createdAttachment.id,
        );
      }

      return tx.task.findFirstOrThrow({
        where: { id: created.id },
        include: taskReturnInclude,
      });
    });

    await this.createLog({
      taskId: task.id,
      action: 'create',
      performedBy: actor.userId,
      changes: {
        duplicatedFrom: id,
        title: task.title,
        status: task.status,
        priority: task.priority,
        assigneeIds: this.assigneeUserIdsFromTask(task),
      },
    });

    await this.pushNotification({
      event: 'task_created',
      title: 'Task duplicated',
      body: `${task.title} was created from a copy`,
      clientId,
      meta: {
        taskId: task.id,
        worksheetId: task.worksheetId,
        duplicatedFrom: id,
      },
    });

    this.statsPulse(clientId);
    return task;
  }

  async list(actor: AuthenticatedUser, query?: ListTasksQueryDto) {
    const clientId = this.requireClient(actor);
    const andParts: Prisma.TaskWhereInput[] = [{ clientId, isDeleted: false }];

    if (actor.role === UserRole.CLIENT) {
      andParts.push({
        OR: [
          { assignedTo: actor.userId },
          { assignees: { some: { userId: actor.userId } } },
        ],
      });
    }

    if (query?.status) {
      andParts.push({ status: query.status });
    }
    if (query?.worksheetId?.trim()) {
      andParts.push({ worksheetId: query.worksheetId.trim() });
    }
    if (query?.q?.trim()) {
      andParts.push({
        title: { contains: query.q.trim(), mode: 'insensitive' },
      });
    }
    if (query?.assignedToUserId?.trim() && actor.role === UserRole.USER) {
      const uid = query.assignedToUserId.trim();
      andParts.push({
        OR: [{ assignedTo: uid }, { assignees: { some: { userId: uid } } }],
      });
    }

    const where = { AND: andParts };
    const page = query?.page ?? 1;
    const pageSize = query?.pageSize ?? 200;
    const skip = (page - 1) * pageSize;

    const listInclude = query?.includeSubtasks
      ? { ...taskListInclude, ...subtasksInclude }
      : taskListInclude;

    // If a date range is provided, include virtual occurrences from recurring series
    const startRange = query?.startDate ? new Date(query.startDate) : null;
    const endRange = query?.endDate ? new Date(query.endDate) : null;

    // Fetch materialized tasks matching base filters and (optionally) date range
    const materializedWhere: Prisma.TaskWhereInput = where;
    if (startRange || endRange) {
      const existingAnd = Array.isArray(materializedWhere.AND)
        ? materializedWhere.AND
        : materializedWhere.AND
        ? [materializedWhere.AND]
        : [];

      const orClauses: Prisma.TaskWhereInput[] = [];
      if (startRange) orClauses.push({ occurrenceDate: { gte: startRange } });
      if (endRange) orClauses.push({ occurrenceDate: { lte: endRange } });
      if (startRange) orClauses.push({ dueDate: { gte: startRange } });
      if (endRange) orClauses.push({ dueDate: { lte: endRange } });

      existingAnd.push({ OR: orClauses });
      materializedWhere.AND = existingAnd as any;
    }

    const [materializedItems, totalMaterialized] = await Promise.all([
      this.prisma.task.findMany({
        where: materializedWhere,
        include: listInclude,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.task.count({ where }),
    ]);

    // If no date range requested, return normal paginated result
    if (!startRange && !endRange) {
      const paged = materializedItems.slice(skip, skip + pageSize);
      return {
        items: paged,
        total: totalMaterialized,
        page,
        pageSize,
        hasMore: skip + paged.length < totalMaterialized,
      };
    }

    // Build a set of existing materialized occurrences to dedupe virtuals
    const existingSet = new Set(materializedItems.map((t) => `${t.seriesId ?? ''}::${t.occurrenceDate?.toISOString() ?? ''}`));

    // Fetch active series for this client that could have occurrences in range
    const activeSeries = await this.prisma.recurringTaskSeries.findMany({
      where: { clientId, status: 'active' },
    });

    // Expand virtual occurrences
    const virtuals: any[] = [];
    for (const series of activeSeries) {
      try {
        const ruleOptions = RRule.parseString(series.rrule);
        // Determine dtstart in series timezone
        let dtstart = series.startDate;
        if (series.timezone) {
          try {
            dtstart = DateTime.fromJSDate(series.startDate).setZone(series.timezone, { keepLocalTime: true }).toUTC().toJSDate();
          } catch (e) {
            this.logger.warn(`Invalid timezone for series ${series.id}: ${series.timezone}`);
          }
        }
        if (!ruleOptions.dtstart) ruleOptions.dtstart = dtstart;
        const rule = new RRule(ruleOptions as any);
        const occurrences = rule.between(startRange ?? dtstart, endRange ?? new Date(), true);
        for (const occ of occurrences) {
          const key = `${series.id}::${occ.toISOString()}`;
          if (existingSet.has(key)) continue;
          // Create a synthetic task-like object
          virtuals.push({
            id: `${series.id}:${occ.toISOString()}`,
            title: (series.templateData as any)?.title,
            description: (series.templateData as any)?.description,
            status: 'TODO',
            priority: (series.templateData as any)?.priority ?? 'MEDIUM',
            clientId: series.clientId,
            seriesId: series.id,
            occurrenceDate: occ,
            isMaterialized: false,
            assignees: [],
          });
        }
      } catch (error) {
        this.logger.warn(`Failed to expand series ${series.id}: ${error?.message ?? error}`);
      }
    }

    // Merge materialized + virtuals, sort by occurrenceDate (asc)
    const merged = [...materializedItems, ...virtuals].sort((a, b) => {
      const da = a.occurrenceDate ? new Date(a.occurrenceDate).getTime() : 0;
      const db = b.occurrenceDate ? new Date(b.occurrenceDate).getTime() : 0;
      return da - db;
    });

    const pageItems = merged.slice(skip, skip + pageSize);
    return {
      items: pageItems,
      total: merged.length,
      page,
      pageSize,
      hasMore: skip + pageItems.length < merged.length,
    };
  }

  async getSummary(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    const andParts: Prisma.TaskWhereInput[] = [{ clientId, isDeleted: false }];

    if (actor.role === UserRole.CLIENT) {
      andParts.push({
        OR: [
          { assignedTo: actor.userId },
          { assignees: { some: { userId: actor.userId } } },
        ],
      });
    }

    const where = { AND: andParts };

    const [byStatus, byPriority, openByWorksheet] = await Promise.all([
      this.prisma.task.groupBy({
        by: ['status'],
        where,
        _count: { _all: true },
      }),
      this.prisma.task.groupBy({
        by: ['priority'],
        where,
        _count: { _all: true },
      }),
      this.prisma.task.groupBy({
        by: ['worksheetId'],
        where: {
          ...where,
          status: { not: TaskStatus.COMPLETED },
        },
        _count: { _all: true },
      }),
    ]);

    const statusCounts: Record<string, number> = {};
    let total = 0;
    for (const g of byStatus) {
      statusCounts[g.status] = g._count._all;
      total += g._count._all;
    }

    const priorityCounts: Record<string, number> = {};
    for (const g of byPriority) {
      priorityCounts[g.priority] = g._count._all;
    }

    const openTasksByWorksheetId: Record<string, number> = {};
    for (const g of openByWorksheet) {
      openTasksByWorksheetId[g.worksheetId] = g._count._all;
    }

    return {
      total,
      byStatus: statusCounts,
      byPriority: priorityCounts,
      openTasksByWorksheetId,
    };
  }

  async findOne(actor: AuthenticatedUser, id: string) {
    const clientId = this.requireClient(actor);
    const task = await this.prisma.task.findFirst({
      where: { id, clientId, isDeleted: false },
      include: taskDetailInclude,
    });
    if (!task) throw new NotFoundException('Task not found');
    if (actor.role === UserRole.CLIENT) {
      const allowed =
        task.assignedTo === actor.userId ||
        task.assignees.some((a) => a.userId === actor.userId);
      if (!allowed) {
        throw new ForbiddenException(
          'You can only access tasks assigned to you',
        );
      }
    }
    return task;
  }

  async update(actor: AuthenticatedUser, id: string, dto: UpdateTaskDto) {
    const task = await this.getTaskForActor(actor, id);
    if (actor.role === UserRole.CLIENT) {
      const providedKeys = Object.entries(dto)
        .filter(([, value]) => value !== undefined)
        .map(([key]) => key);
      if (dto.status == null || providedKeys.some((k) => k !== 'status')) {
        throw new ForbiddenException('CLIENT can only update task status');
      }
    }

    const assignPatch = this.resolveUpdateAssigneePatch(dto);
    if (assignPatch.shouldUpdate && assignPatch.ids) {
      if (actor.role !== UserRole.USER) {
        throw new ForbiddenException('Only USER can reassign tasks');
      }
      await this.validateAssigneeUsers(task.clientId, assignPatch.ids);
    }

    const shouldSyncAssignees =
      assignPatch.shouldUpdate && assignPatch.ids !== undefined;
    const assigneeIds = assignPatch.ids ?? [];

    // Check if we're enabling recurrence
    const enablingRecurrence = dto.isRecurring === true && dto.recurrenceRule;

    // Handle Recurring Series updates
    let seriesIdToLink: string | null = null;
    let occurrenceDateToLink: Date | null = null;

    if (task.seriesId && dto.recurrenceUpdateMode) {
      if (dto.recurrenceUpdateMode === 'single') {
        // Create an exception for this occurrence
        await this.recurrence.createException({
          seriesId: task.seriesId,
          occurrenceDate: task.occurrenceDate!,
          overrides: {
            title: dto.title,
            description: dto.description,
            priority: dto.priority,
          },
        });
        // Proceed with updating the single task row as usual
      } else if (dto.recurrenceUpdateMode === 'future') {
        // Split the series
        const series = await this.prisma.recurringTaskSeries.findUnique({
          where: { id: task.seriesId },
        });
        if (series) {
          const newTemplateData = {
            ...(series.templateData as any),
            title: dto.title || (series.templateData as any).title,
            description: dto.description || (series.templateData as any).description,
            priority: dto.priority || (series.templateData as any).priority,
          };
          
          await this.recurrence.splitSeries({
            oldSeriesId: series.id,
            splitDate: task.occurrenceDate!,
            newTemplateData,
            newRRule: series.rrule, // Or update rrule if dto has it
            clientId: task.clientId,
          });
        }
      }
    } else if (enablingRecurrence && !task.seriesId && dto.recurrenceRule?.rrule) {
      // Convert single task to recurring series
      const rrule = dto.recurrenceRule.rrule as string;
      const timezone = (dto.recurrenceRule.timezone as string) || 'UTC';
      const startDate = dto.startDate ? new Date(dto.startDate) : (task.startDate || new Date());

      const templateData = {
        title: dto.title || task.title,
        description: dto.description || task.description,
        priority: dto.priority || task.priority,
        worksheetId: task.worksheetId,
        createdBy: task.createdBy,
        assignedTo: task.assignedTo,
        billingMode: task.billingMode || 'time',
        isLodgement: task.isLodgement,
      };

      seriesIdToLink = await this.recurrence.createSeries({
        clientId: task.clientId,
        templateData,
        rrule,
        timezone,
        startDate,
        endCondition: dto.recurrenceRule.endCondition || { type: 'never' },
      });
      occurrenceDateToLink = startDate;
    }

    const baseUpdateData: Prisma.TaskUncheckedUpdateInput = {
      ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
      ...(dto.description !== undefined
        ? { description: dto.description.trim() }
        : {}),
      ...(dto.status !== undefined ? { status: dto.status } : {}),
      ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
      ...(dto.dueDate !== undefined ? { dueDate: new Date(dto.dueDate) } : {}),
      ...(dto.startDate !== undefined
        ? { startDate: new Date(dto.startDate) }
        : {}),
      ...(dto.endDate !== undefined ? { endDate: new Date(dto.endDate) } : {}),
      ...(dto.isBlocked !== undefined ? { isBlocked: dto.isBlocked } : {}),
      ...(dto.internalApproval !== undefined
        ? { internalApproval: dto.internalApproval }
        : {}),
      ...(dto.clientApproval !== undefined
        ? { clientApproval: dto.clientApproval }
        : {}),
      ...(dto.isLodgement !== undefined ? { isLodgement: dto.isLodgement } : {}),
      ...(dto.lodgementId !== undefined ? { lodgementId: dto.lodgementId } : {}),
      // If we are using the new model, we clear the legacy fields
      ...(seriesIdToLink
        ? {
            seriesId: seriesIdToLink,
            occurrenceDate: occurrenceDateToLink,
            isRecurring: false,
            recurrenceRule: Prisma.JsonNull,
          }
        : {
            ...(dto.isRecurring !== undefined ? { isRecurring: dto.isRecurring } : {}),
            ...(dto.recurrenceRule !== undefined
              ? {
                  recurrenceRule: {
                    ...dto.recurrenceRule,
                    lastRecurredAt: new Date().toISOString(),
                    isRecurringTemplate: true,
                  } as Prisma.InputJsonValue,
                }
              : {}),
          }),
    };

    let updated: Prisma.TaskGetPayload<{ include: typeof taskReturnInclude }>;
    try {
      updated = shouldSyncAssignees
        ? await this.prisma.$transaction(async (tx) => {
          if (shouldSyncAssignees) {
            await this.syncTaskAssignees(tx, task.id, assigneeIds);
          }
          
          const updatedTask = await tx.task.update({
            where: { id: task.id },
            data: {
              ...baseUpdateData,
              ...(shouldSyncAssignees ? {
                assignedTo: assigneeIds[0] ?? null,
                assignedBy: assigneeIds.length ? actor.userId : null,
              } : {}),
            },
            include: taskReturnInclude,
          });
          
          return updatedTask;
        })
        : await this.prisma.task.update({
            where: { id: task.id },
            data: baseUpdateData,
            include: taskReturnInclude,
          });
    } catch (error) {
      console.error('[tasks.update] update failed', {
        taskId: task.id,
        actorId: actor.userId,
        shouldSyncAssignees,
        assigneeIds,
        enablingRecurrence,
        patch: dto,
        baseUpdateData,
        error,
      });
      throw error;
    }

    try {
      await this.createLog({
        taskId: updated.id,
        action: shouldSyncAssignees ? 'assign' : 'update',
        performedBy: actor.userId,
        changes: {
          status: dto.status,
          priority: dto.priority,
          dueDate: dto.dueDate,
          startDate: dto.startDate,
          endDate: dto.endDate,
          assignedTo: updated.assignedTo,
          assigneeIds: this.assigneeUserIdsFromTask(updated),
          isBlocked: dto.isBlocked,
          internalApproval: dto.internalApproval,
          clientApproval: dto.clientApproval,
          isLodgement: dto.isLodgement,
          isRecurring: dto.isRecurring,
        },
      });
    } catch (error) {
      console.error('[tasks.update] createLog failed', {
        taskId: updated.id,
        actorId: actor.userId,
        patch: dto,
        updatedAssignedTo: updated.assignedTo,
        updatedAssigneeIds: this.assigneeUserIdsFromTask(updated),
        error,
      });
      throw error;
    }

    const recipients = this.assigneeUserIdsFromTask(updated);
    try {
      await this.notifyUsers(
        updated.status === TaskStatus.COMPLETED
          ? 'task_completed'
          : 'task_updated',
        updated.status === TaskStatus.COMPLETED
          ? 'Task completed'
          : 'Task updated',
        `${updated.title} was updated`,
        updated.clientId,
        recipients,
        { taskId: updated.id, status: updated.status },
        actor.userId,
      );
    } catch (error) {
      console.error('[tasks.update] notifyUsers failed', {
        taskId: updated.id,
        actorId: actor.userId,
        recipients,
        patch: dto,
        error,
      });
      throw error;
    }

    if (
      dto.status !== undefined &&
      dto.status !== task.status
    ) {
      void this.workflowAutomation.handleTaskStatusChanged(actor, {
        id: updated.id,
        title: updated.title,
        status: updated.status,
        previousStatus: task.status,
        priority: updated.priority,
        worksheetId: updated.worksheetId,
        worksheetName: task.worksheet?.name ?? '',
        assigneeIds: this.assigneeUserIdsFromTask(updated),
      });
    }

    this.statsPulse(task.clientId);
    return updated;
  }

  async remove(actor: AuthenticatedUser, id: string) {
    const task = await this.getTaskForActor(actor, id);
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only USER can delete tasks');
    }
    const deleteRecipients = this.assigneeUserIdsFromTask(task);
    await this.notifyUsers(
      'task_deleted',
      'Task deleted',
      `${task.title} was deleted`,
      task.clientId,
      deleteRecipients,
      { taskId: task.id },
      actor.userId,
    );
    await this.prisma.task.update({
      where: { id: task.id },
      data: { isDeleted: true, deletedAt: new Date(), deletedBy: actor.userId },
    });
    await this.createLog({
      taskId: task.id,
      action: 'delete',
      performedBy: actor.userId,
    });
    this.statsPulse(task.clientId);
    return { deleted: true, id: task.id };
  }

  async addComment(actor: AuthenticatedUser, id: string, dto: AddCommentDto) {
    const task = await this.getTaskForActor(actor, id);
    const comment = await this.prisma.comment.create({
      data: {
        taskId: task.id,
        userId: actor.userId,
        content: dto.content.trim(),
      },
    });
    await this.createLog({
      taskId: task.id,
      action: 'comment',
      performedBy: actor.userId,
      notes: dto.content.trim(),
    });
    const recipients = this.assigneeUserIdsFromTask(task);
    await this.notifyUsers(
      'new_comment',
      'New task comment',
      `A new comment was added on ${task.title}`,
      task.clientId,
      recipients,
      { taskId: task.id, commentId: comment.id },
      actor.userId,
    );
    this.statsPulse(task.clientId);
    return comment;
  }

  async updateComment(
    actor: AuthenticatedUser,
    taskId: string,
    commentId: string,
    dto: AddCommentDto,
  ) {
    const task = await this.getTaskForActor(actor, taskId);
    const comment = await this.prisma.comment.findFirst({
      where: { id: commentId, taskId: task.id },
      select: { id: true, userId: true, content: true },
    });
    if (!comment) throw new NotFoundException('Comment not found');

    const canManage =
      actor.userId === comment.userId ||
      actor.role === UserRole.USER ||
      actor.role === UserRole.ADMIN;
    if (!canManage) throw new ForbiddenException('You can only edit your own comments');

    const content = dto.content.trim();
    const updated = await this.prisma.comment.update({
      where: { id: comment.id },
      data: { content },
    });
    await this.createLog({
      taskId: task.id,
      action: 'comment_edit',
      performedBy: actor.userId,
      notes: content,
      changes: { commentId: comment.id },
    });
    this.statsPulse(task.clientId);
    return updated;
  }

  async deleteComment(actor: AuthenticatedUser, taskId: string, commentId: string) {
    const task = await this.getTaskForActor(actor, taskId);
    const comment = await this.prisma.comment.findFirst({
      where: { id: commentId, taskId: task.id },
      select: { id: true, userId: true, content: true },
    });
    if (!comment) throw new NotFoundException('Comment not found');

    const canManage =
      actor.userId === comment.userId ||
      actor.role === UserRole.USER ||
      actor.role === UserRole.ADMIN;
    if (!canManage) throw new ForbiddenException('You can only delete your own comments');

    const deleted = await this.prisma.comment.delete({ where: { id: comment.id } });
    await this.createLog({
      taskId: task.id,
      action: 'comment_delete',
      performedBy: actor.userId,
      notes: comment.content,
      changes: { commentId: comment.id },
    });
    this.statsPulse(task.clientId);
    return deleted;
  }

  async addAttachment(
    actor: AuthenticatedUser,
    id: string,
    dto: AddAttachmentDto,
  ) {
    const task = await this.getTaskForActor(actor, id);
    const resolved = await this.storage.resolveInputUrl({
      fileUrl: dto.fileUrl.trim(),
      fileName: dto.fileName.trim(),
      mimeType: dto.mimeType?.trim() || null,
      sizeBytes: dto.sizeBytes ?? null,
      clientId: task.clientId,
      ownerUserId: actor.userId,
      resourceType: StoredAssetResourceType.TASK_ATTACHMENT,
      metadata: { taskId: task.id },
      scope: `tasks-${task.id}`,
      cloneExistingAsset: true,
    });
    const row = await this.prisma.attachment.create({
      data: {
        taskId: task.id,
        uploadedBy: actor.userId,
        fileUrl: resolved.fileUrl,
        fileName: resolved.fileName,
        mimeType: resolved.mimeType,
        sizeBytes: resolved.sizeBytes,
      },
    });
    await this.attachStoredAsset(row.fileUrl, row.id);
    this.statsPulse(task.clientId);
    return row;
  }

  async uploadAttachment(
    actor: AuthenticatedUser,
    id: string,
    file: Express.Multer.File,
  ) {
    const task = await this.getTaskForActor(actor, id);
    if (!file?.buffer?.length) {
      throw new BadRequestException('File is required');
    }
    const uploaded = await this.storage.uploadBuffer({
      buffer: file.buffer,
      fileName: file.originalname,
      mimeType: file.mimetype || null,
      clientId: task.clientId,
      ownerUserId: actor.userId,
      resourceType: StoredAssetResourceType.TASK_ATTACHMENT,
      metadata: { taskId: task.id, source: 'multipart-upload' },
      scope: `tasks-${task.id}`,
    });
    const row = await this.prisma.attachment.create({
      data: {
        taskId: task.id,
        uploadedBy: actor.userId,
        fileUrl: uploaded.fileUrl,
        fileName: uploaded.fileName,
        mimeType: uploaded.mimeType,
        sizeBytes: uploaded.sizeBytes,
      },
    });
    await this.attachStoredAsset(row.fileUrl, row.id);
    this.statsPulse(task.clientId);
    return row;
  }

  async startTimer(actor: AuthenticatedUser, id: string) {
    await assertNotClientPortal(
      actor,
      this.prisma,
      'Time tracking is not available for client portal accounts',
    );
    const task = await this.getTaskForActor(actor, id);
    if (task.timerStartedAt) {
      throw new ForbiddenException('Timer already running');
    }
    const t = await this.prisma.task.update({
      where: { id: task.id },
      data: {
        timerStartedAt: new Date(),
        timerStartedBy: actor.userId,
        status:
          task.status === TaskStatus.TODO
            ? TaskStatus.IN_PROGRESS
            : task.status,
      },
    });
    this.statsPulse(task.clientId);
    return t;
  }

  async stopTimer(actor: AuthenticatedUser, id: string) {
    await assertNotClientPortal(
      actor,
      this.prisma,
      'Time tracking is not available for client portal accounts',
    );
    const task = await this.getTaskForActor(actor, id);
    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const current = await tx.task.findFirst({
        where: { id: task.id, clientId: task.clientId, isDeleted: false },
        select: {
          id: true,
          clientId: true,
          timerStartedAt: true,
          timerStartedBy: true,
        },
      });
      if (!current?.timerStartedAt) {
        throw new ForbiddenException('No active timer for this task');
      }
      if (current.timerStartedBy && current.timerStartedBy !== actor.userId) {
        throw new ForbiddenException(
          'Only the user who started this timer can stop it',
        );
      }
      const diffSeconds = Math.max(
        0,
        Math.floor((now.getTime() - current.timerStartedAt.getTime()) / 1000),
      );
      const guarded = await tx.task.updateMany({
        where: {
          id: current.id,
          timerStartedAt: current.timerStartedAt,
          timerStartedBy: current.timerStartedBy,
        },
        data: {
          timerStartedAt: null,
          timerStartedBy: null,
          timeTrackedSeconds: { increment: diffSeconds },
        },
      });
      if (guarded.count !== 1) {
        throw new ForbiddenException('Timer has already been stopped');
      }
      await tx.taskTimeEntry.create({
        data: {
          taskId: current.id,
          userId: actor.userId,
          startTime: current.timerStartedAt,
          endTime: now,
          durationSeconds: diffSeconds,
        },
      });
      await tx.taskLog.create({
        data: {
          taskId: current.id,
          action: 'update',
          performedBy: actor.userId,
          notes: `Timer stopped (${diffSeconds}s)`,
          changes: {} as Prisma.InputJsonValue,
        },
      });
      return tx.task.findUniqueOrThrow({ where: { id: current.id } });
    });
    this.statsPulse(task.clientId);
    return updated;
  }

  async addChecklistItem(
    actor: AuthenticatedUser,
    id: string,
    dto: AddChecklistItemDto,
  ) {
    await assertNotClientPortal(
      actor,
      this.prisma,
      'Checklist changes are not available for client portal accounts',
    );
    const task = await this.getTaskForActor(actor, id);
    const item = await this.prisma.checklistItem.create({
      data: { taskId: task.id, text: dto.text.trim() },
    });
    this.statsPulse(task.clientId);
    return item;
  }

  async updateChecklistItem(
    actor: AuthenticatedUser,
    taskId: string,
    itemId: string,
    dto: UpdateChecklistItemDto,
  ) {
    await assertNotClientPortal(
      actor,
      this.prisma,
      'Checklist changes are not available for client portal accounts',
    );
    const task = await this.getTaskForActor(actor, taskId);
    const item = await this.prisma.checklistItem.findFirst({
      where: { id: itemId, taskId },
    });
    if (!item) throw new NotFoundException('Checklist item not found');
    
    const updateData: { isCompleted?: boolean; text?: string } = {};
    if (dto.isCompleted !== undefined) {
      updateData.isCompleted = dto.isCompleted;
    }
    if (dto.text !== undefined) {
      updateData.text = dto.text.trim();
    }
    
    const row = await this.prisma.checklistItem.update({
      where: { id: item.id },
      data: updateData,
    });
    this.statsPulse(task.clientId);
    return row;
  }

  async deleteChecklistItem(
    actor: AuthenticatedUser,
    taskId: string,
    itemId: string,
  ) {
    await assertNotClientPortal(
      actor,
      this.prisma,
      'Checklist changes are not available for client portal accounts',
    );
    const task = await this.getTaskForActor(actor, taskId);
    const item = await this.prisma.checklistItem.findFirst({
      where: { id: itemId, taskId },
    });
    if (!item) throw new NotFoundException('Checklist item not found');
    await this.prisma.checklistItem.delete({
      where: { id: item.id },
    });
    this.statsPulse(task.clientId);
    return { deleted: true, id: item.id };
  }

  async logs(actor: AuthenticatedUser, taskId: string) {
    await assertNotClientPortal(
      actor,
      this.prisma,
      'Task activity logs are not available for client portal accounts',
    );
    const task = await this.getTaskForActor(actor, taskId);
    return this.prisma.taskLog.findMany({
      where: { taskId: task.id },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createSubtask(
    actor: AuthenticatedUser,
    taskId: string,
    dto: CreateSubtaskDto,
  ) {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only USER can manage subtasks');
    }
    const task = await this.getTaskForActor(actor, taskId);
    const clientId = task.clientId;
    const ids = [
      ...new Set(
        (dto.assignedToIds ?? []).map((x) => x.trim()).filter(Boolean),
      ),
    ];
    if (ids.length) await this.validateAssigneeUsers(clientId, ids);

    const count = await this.prisma.taskSubtask.count({
      where: { taskId: task.id, isDeleted: false },
    });
    const orderIndex = dto.orderIndex ?? count;

    const sub = await this.prisma.$transaction(async (tx) => {
      const created = await tx.taskSubtask.create({
        data: {
          taskId: task.id,
          title: dto.title.trim(),
          dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
          priority: dto.priority ?? 'MEDIUM',
          orderIndex,
        },
      });
      if (ids.length) {
        await this.syncSubtaskAssigneesInTx(tx, created.id, ids);
      }
      return tx.taskSubtask.findFirstOrThrow({
        where: { id: created.id },
        include: {
          assignees: {
            include: {
              user: {
                select: {
                  id: true,
                  email: true,
                  firstName: true,
                  lastName: true,
                  fullName: true,
                },
              },
            },
          },
        },
      });
    });

    await this.createLog({
      taskId: task.id,
      action: 'subtask_created',
      performedBy: actor.userId,
      notes: sub.title,
      changes: { subtaskId: sub.id },
    });

    this.statsPulse(clientId);
    return sub;
  }

  async updateSubtask(
    actor: AuthenticatedUser,
    taskId: string,
    subtaskId: string,
    dto: UpdateSubtaskDto,
  ) {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only USER can manage subtasks');
    }
    const task = await this.getTaskForActor(actor, taskId);
    const sub = await this.prisma.taskSubtask.findFirst({
      where: { id: subtaskId, taskId: task.id, isDeleted: false },
    });
    if (!sub) throw new NotFoundException('Subtask not found');

    if (dto.assignedToIds !== undefined) {
      const ids = [
        ...new Set(dto.assignedToIds.map((x) => x.trim()).filter(Boolean)),
      ];
      if (ids.length) await this.validateAssigneeUsers(task.clientId, ids);
      await this.prisma.$transaction(async (tx) => {
        await this.syncSubtaskAssigneesInTx(tx, sub.id, ids);
        await tx.taskSubtask.update({
          where: { id: sub.id },
          data: {
            title: dto.title?.trim(),
            dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
            priority: dto.priority,
            orderIndex: dto.orderIndex,
            isComplete: dto.isComplete,
          },
        });
      });
    } else {
      await this.prisma.taskSubtask.update({
        where: { id: sub.id },
        data: {
          title: dto.title?.trim(),
          dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
          priority: dto.priority,
          orderIndex: dto.orderIndex,
          isComplete: dto.isComplete,
        },
      });
    }

    await this.createLog({
      taskId: task.id,
      action: 'subtask_update',
      performedBy: actor.userId,
      changes: {
        subtaskId: sub.id,
        title: dto.title,
        assignedToIds: dto.assignedToIds,
        dueDate: dto.dueDate,
        priority: dto.priority,
        orderIndex: dto.orderIndex,
        isComplete: dto.isComplete,
      },
    });

    this.statsPulse(task.clientId);
    return this.prisma.taskSubtask.findFirstOrThrow({
      where: { id: sub.id },
      include: {
        assignees: {
          include: {
            user: {
              select: {
                id: true,
                email: true,
                firstName: true,
                lastName: true,
                fullName: true,
              },
            },
          },
        },
      },
    });
  }

  async removeSubtask(
    actor: AuthenticatedUser,
    taskId: string,
    subtaskId: string,
  ) {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only USER can manage subtasks');
    }
    const task = await this.getTaskForActor(actor, taskId);
    const sub = await this.prisma.taskSubtask.findFirst({
      where: { id: subtaskId, taskId: task.id, isDeleted: false },
    });
    if (!sub) throw new NotFoundException('Subtask not found');
    await this.prisma.taskSubtask.update({
      where: { id: sub.id },
      data: { isDeleted: true, deletedAt: new Date(), deletedBy: actor.userId },
    });
    await this.createLog({
      taskId: task.id,
      action: 'subtask_deleted',
      performedBy: actor.userId,
      changes: { subtaskId: sub.id },
    });
    this.statsPulse(task.clientId);
    return { deleted: true, id: sub.id };
  }

  // ── Billing Methods ──

  async changeBillingMode(
    actor: AuthenticatedUser,
    taskId: string,
    dto: { billingMode: 'time' | 'value' | 'no_billing' },
  ) {
    const task = await this.getTaskForActor(actor, taskId);
    
    const updated = await this.prisma.task.update({
      where: { id: task.id },
      data: { billingMode: dto.billingMode },
    });

    await this.createLog({
      taskId: task.id,
      action: 'billing_mode_changed',
      performedBy: actor.userId,
      changes: { billingMode: dto.billingMode },
    });

    this.statsPulse(task.clientId);

    return {
      success: true,
      message: `Billing mode changed to "${dto.billingMode}" successfully`,
      data: {
        taskId: updated.id,
        billingMode: updated.billingMode,
      },
    };
  }

  async listBillingItems(actor: AuthenticatedUser) {
    if (!actor.clientId) {
      throw new ForbiddenException('No tenant context');
    }

    const items = await this.prisma.billingItem.findMany({
      where: {
        clientId: actor.clientId,
        isActive: true,
      },
      orderBy: { name: 'asc' },
    });

    return {
      success: true,
      data: items,
    };
  }

  async createBillingItem(
    actor: AuthenticatedUser,
    dto: {
      name: string;
      description?: string;
      unitPrice: number;
      accountCode?: string;
      taxType?: string;
    },
  ) {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only USER can create billing items');
    }
    if (!actor.clientId) {
      throw new ForbiddenException('No tenant context');
    }

    const item = await this.prisma.billingItem.create({
      data: {
        clientId: actor.clientId,
        name: dto.name,
        description: dto.description,
        unitPrice: dto.unitPrice,
        accountCode: dto.accountCode,
        taxType: dto.taxType || 'OUTPUT',
      },
    });

    return {
      success: true,
      message: 'Billing item created successfully',
      data: item,
    };
  }

  async addTaskBillingItem(
    actor: AuthenticatedUser,
    taskId: string,
    dto: {
      billingItemId: string;
      quantity: number;
      discount?: number;
    },
  ) {
    const task = await this.getTaskForActor(actor, taskId);

    // Get the billing item
    const billingItem = await this.prisma.billingItem.findFirst({
      where: {
        id: dto.billingItemId,
        clientId: task.clientId,
        isActive: true,
      },
    });

    if (!billingItem) {
      throw new NotFoundException('Billing item not found');
    }

    // Calculate amounts
    const unitPrice = Number(billingItem.unitPrice);
    const quantity = dto.quantity;
    const discount = dto.discount || 0;
    const subtotal = unitPrice * quantity - discount;
    const taxRate = 0.1; // 10% tax rate (adjust as needed)
    const tax = subtotal * taxRate;
    const total = subtotal + tax;

    // Create the task billing item
    const taskBillingItem = await this.prisma.taskBillingItem.create({
      data: {
        taskId: task.id,
        billingItemId: billingItem.id,
        quantity,
        unitPrice,
        discount,
        subtotal,
        tax,
        total,
        description: billingItem.description,
        accountCode: billingItem.accountCode,
        taxType: billingItem.taxType,
      },
    });

    await this.createLog({
      taskId: task.id,
      action: 'billing_item_added',
      performedBy: actor.userId,
      changes: {
        billingItemId: billingItem.id,
        quantity,
        total,
      },
    });

    this.statsPulse(task.clientId);

    return {
      success: true,
      message: 'Billing item added to task',
      data: {
        taskId: task.id,
        billingItemId: billingItem.id,
        quantity,
        unitPrice,
        discount,
        subtotal,
        tax,
        total,
        description: billingItem.description,
        accountCode: billingItem.accountCode,
        taxType: billingItem.taxType,
        isBilled: false,
        _id: taskBillingItem.id,
        createdAt: taskBillingItem.createdAt,
        updatedAt: taskBillingItem.updatedAt,
        __v: 0,
      },
    };
  }

  async getTaskBillingItems(actor: AuthenticatedUser, taskId: string) {
    const task = await this.getTaskForActor(actor, taskId);

    const items = await this.prisma.taskBillingItem.findMany({
      where: { taskId: task.id },
      include: {
        billingItem: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    return {
      success: true,
      data: items,
    };
  }
}
