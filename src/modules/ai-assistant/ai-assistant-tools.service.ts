import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  Prisma,
  ReminderStatus,
  TaskStatus,
  TenantMemberKind,
  UserRole,
} from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';
import { resolveTenantMemberKind } from '../../common/utils/tenant-member-policy.util';

export type AssistantIntent =
  | 'general_workspace'
  | 'get_task_summary'
  | 'get_pending_tasks'
  | 'get_overdue_tasks'
  | 'search_crm_entities'
  | 'get_crm_entity_detail'
  | 'list_crm_contact_emails'
  | 'crm_activity_recent'
  | 'summarize_team_chat'
  | 'summarize_emails'
  | 'list_meetings'
  | 'list_reminders'
  | 'list_notifications'
  | 'pending_approvals'
  | 'search_files'
  | 'dashboard_snapshot'
  | 'propose_create_task'
  | 'unknown';

export type IntentParams = {
  q?: string;
  personName?: string;
  days?: number;
  entityId?: string;
  title?: string;
  description?: string;
  dueInDays?: number;
  clientOrEntityHint?: string;
};

export type RelatedRecord = {
  type:
    | 'task'
    | 'client'
    | 'email'
    | 'worksheet'
    | 'file'
    | 'meeting'
    | 'reminder'
    | 'notification';
  id: string;
  title: string;
  url: string;
  /** Optional: for image/file preview in the widget */
  mimeType?: string | null;
  previewUrl?: string | null;
};

export type ToolRunResult = {
  intent: AssistantIntent;
  label: string;
  snapshot: Record<string, unknown>;
  relatedRecords: RelatedRecord[];
};

@Injectable()
export class AiAssistantToolsService {
  constructor(private readonly prisma: PrismaService) {}

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId) {
      throw new ForbiddenException('Workspace context required');
    }
    return actor.clientId;
  }

  taskScope(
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

  private emailVisibleScope(
    actor: AuthenticatedUser,
  ): Prisma.EmailMessageWhereInput {
    return {
      OR: [
        { account: { userId: actor.userId } },
        { account: { orgVisible: true } },
        {
          AND: [
            { crmEntityId: { not: null } },
            { isPrivate: false },
            { account: { orgVisibleClientMapped: true } },
          ],
        },
      ],
    };
  }

  private async crmEntityFilter(
    actor: AuthenticatedUser,
    clientId: string,
  ): Promise<Prisma.CrmEntityV2WhereInput> {
    const where: Prisma.CrmEntityV2WhereInput = { clientId };
    if (actor.role === UserRole.CLIENT) {
      const kind = await resolveTenantMemberKind(actor, this.prisma);
      if (kind === TenantMemberKind.CLIENT_PORTAL) {
        const email = actor.email.trim().toLowerCase();
        const contact = await this.prisma.crmContactV2.findFirst({
          where: {
            clientId,
            hasPortalAccess: true,
            email: { equals: email, mode: 'insensitive' },
          },
          select: { entityId: true },
        });
        if (!contact?.entityId) {
          return { id: '__none__' };
        }
        return { id: contact.entityId };
      }
    }
    return where;
  }

  private async assertEntityAccess(
    actor: AuthenticatedUser,
    clientId: string,
    entityId: string,
  ): Promise<void> {
    if (actor.role === UserRole.CLIENT) {
      const kind = await resolveTenantMemberKind(actor, this.prisma);
      if (kind === TenantMemberKind.CLIENT_PORTAL) {
        const primaryContact = await this.prisma.crmContactV2.findFirst({
          where: { clientId, hasPortalAccess: true, email: actor.email },
          select: { entityId: true },
        });
        if (!primaryContact?.entityId || primaryContact.entityId !== entityId) {
          throw new ForbiddenException('Not allowed to access this record');
        }
      }
    }
  }

  async run(
    actor: AuthenticatedUser,
    intent: AssistantIntent,
    params: IntentParams,
    pageEntityId?: string,
  ): Promise<ToolRunResult> {
    const clientId = this.requireClient(actor);
    switch (intent) {
      case 'get_task_summary':
        return this.getTaskSummary(actor, clientId);
      case 'get_pending_tasks':
        return this.getPendingTasks(actor, clientId, params);
      case 'get_overdue_tasks':
        return this.getOverdueTasks(actor, clientId);
      case 'search_crm_entities':
        return this.searchCrm(actor, clientId, params.q ?? '');
      case 'list_crm_contact_emails':
        return this.listCrmContactEmails(actor, clientId);
      case 'get_crm_entity_detail':
        return this.getCrmDetail(actor, clientId, params.entityId ?? pageEntityId);
      case 'crm_activity_recent':
        return this.crmActivityRecent(actor, clientId, params.days ?? 7);
      case 'summarize_team_chat':
        return this.summarizeTeamChat(actor, clientId);
      case 'summarize_emails':
        return this.summarizeEmails(actor, clientId, params.q ?? '');
      case 'list_meetings':
        return this.listMeetings(actor, clientId);
      case 'list_reminders':
        return this.listReminders(actor, clientId);
      case 'list_notifications':
        return this.listNotifications(actor, clientId);
      case 'pending_approvals':
        return this.pendingApprovals(actor, clientId);
      case 'search_files':
        return this.searchFiles(actor, clientId, params.personName ?? params.q ?? '');
      case 'dashboard_snapshot':
        return this.dashboardSnapshot(actor, clientId);
      case 'general_workspace':
      case 'unknown':
        return this.generalWorkspace(actor, clientId);
      default:
        return this.generalWorkspace(actor, clientId);
    }
  }

  private async generalWorkspace(
    actor: AuthenticatedUser,
    clientId: string,
  ): Promise<ToolRunResult> {
    const client = await this.prisma.client.findUnique({
      where: { id: clientId },
      select: {
        name: true,
        industry: true,
        _count: {
          select: {
            members: true,
            tasks: true,
            crmV2Entities: true,
            meetings: true,
          },
        },
      },
    });
    const pendingStatuses: TaskStatus[] = [
      TaskStatus.TODO,
      TaskStatus.IN_PROGRESS,
      TaskStatus.REVIEW,
    ];
    const pendingCount = await this.prisma.task.count({
      where: {
        AND: [this.taskScope(actor, clientId), { status: { in: pendingStatuses } }],
      },
    });
    return {
      intent: 'general_workspace',
      label: 'Workspace overview',
      snapshot: {
        workspaceName: client?.name ?? 'Workspace',
        industry: client?.industry ?? null,
        memberCount: client?._count.members ?? 0,
        taskRowsTotal: client?._count.tasks ?? 0,
        crmEntityCount: client?._count.crmV2Entities ?? 0,
        meetingsCount: client?._count.meetings ?? 0,
        pendingTasksInScope: pendingCount,
      },
      relatedRecords: [],
    };
  }

  private async getTaskSummary(
    actor: AuthenticatedUser,
    clientId: string,
  ): Promise<ToolRunResult> {
    const scope = this.taskScope(actor, clientId);
    const [todo, progress, review, completed] = await Promise.all([
      this.prisma.task.count({
        where: { AND: [scope, { status: TaskStatus.TODO }] },
      }),
      this.prisma.task.count({
        where: { AND: [scope, { status: TaskStatus.IN_PROGRESS }] },
      }),
      this.prisma.task.count({
        where: { AND: [scope, { status: TaskStatus.REVIEW }] },
      }),
      this.prisma.task.count({
        where: { AND: [scope, { status: TaskStatus.COMPLETED }] },
      }),
    ]);
    return {
      intent: 'get_task_summary',
      label: 'Task counts by status',
      snapshot: {
        todo,
        inProgress: progress,
        review,
        completed,
      },
      relatedRecords: [
        {
          type: 'task',
          id: 'tasks-filter-todo',
          title: 'Open tasks board',
          url: '/tasks',
        },
      ],
    };
  }

  private async getPendingTasks(
    actor: AuthenticatedUser,
    clientId: string,
    params: IntentParams,
  ): Promise<ToolRunResult> {
    const scope = this.taskScope(actor, clientId);
    const pendingStatuses: TaskStatus[] = [
      TaskStatus.TODO,
      TaskStatus.IN_PROGRESS,
      TaskStatus.REVIEW,
    ];
    const tasks = await this.prisma.task.findMany({
      where: {
        AND: [
          scope,
          { status: { in: pendingStatuses } },
          ...(params.q?.trim()
            ? [
                {
                  title: {
                    contains: params.q.trim(),
                    mode: Prisma.QueryMode.insensitive,
                  },
                } satisfies Prisma.TaskWhereInput,
              ]
            : []),
        ],
      },
      orderBy: [{ dueDate: 'asc' }, { updatedAt: 'desc' }],
      take: 25,
      select: {
        id: true,
        title: true,
        status: true,
        priority: true,
        dueDate: true,
        worksheet: { select: { id: true, name: true } },
      },
    });
    const relatedRecords: RelatedRecord[] = tasks.map((t) => ({
      type: 'task' as const,
      id: t.id,
      title: t.title,
      url: `/tasks?q=${encodeURIComponent(t.title)}`,
    }));
    return {
      intent: 'get_pending_tasks',
      label: 'Pending tasks',
      snapshot: {
        tasks: tasks.map((t) => ({
          id: t.id,
          title: t.title,
          status: t.status,
          priority: t.priority,
          dueDate: t.dueDate?.toISOString() ?? null,
          worksheetName: t.worksheet?.name ?? null,
        })),
        truncated: tasks.length >= 25,
      },
      relatedRecords,
    };
  }

  private async getOverdueTasks(
    actor: AuthenticatedUser,
    clientId: string,
  ): Promise<ToolRunResult> {
    const now = new Date();
    const scope = this.taskScope(actor, clientId);
    const tasks = await this.prisma.task.findMany({
      where: {
        AND: [
          scope,
          { dueDate: { lt: now } },
          { status: { not: TaskStatus.COMPLETED } },
        ],
      },
      orderBy: { dueDate: 'asc' },
      take: 25,
      select: {
        id: true,
        title: true,
        status: true,
        dueDate: true,
        worksheet: { select: { name: true } },
      },
    });
    const relatedRecords: RelatedRecord[] = tasks.map((t) => ({
      type: 'task',
      id: t.id,
      title: t.title,
      url: `/tasks?q=${encodeURIComponent(t.title)}`,
    }));
    return {
      intent: 'get_overdue_tasks',
      label: 'Overdue tasks',
      snapshot: {
        overdue: tasks.map((t) => ({
          id: t.id,
          title: t.title,
          status: t.status,
          dueDate: t.dueDate?.toISOString() ?? null,
          worksheet: t.worksheet?.name ?? null,
        })),
        truncated: tasks.length >= 25,
      },
      relatedRecords,
    };
  }

  private async searchCrm(
    actor: AuthenticatedUser,
    clientId: string,
    q: string,
  ): Promise<ToolRunResult> {
    const base = await this.crmEntityFilter(actor, clientId);
    if ('id' in base && base.id === '__none__') {
      return {
        intent: 'search_crm_entities',
        label: 'CRM search',
        snapshot: { rows: [], note: 'No linked CRM profile for this portal user.' },
        relatedRecords: [],
      };
    }
    const term = q.trim();
    const where: Prisma.CrmEntityV2WhereInput = {
      AND: [
        base,
        ...(term
          ? [
              {
                OR: [
                  { entityName: { contains: term, mode: 'insensitive' } },
                  { tradingName: { contains: term, mode: 'insensitive' } },
                  { email: { contains: term, mode: 'insensitive' } },
                ],
              } satisfies Prisma.CrmEntityV2WhereInput,
            ]
          : []),
      ],
    };
    const rows = await this.prisma.crmEntityV2.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      take: 20,
      select: {
        id: true,
        entityName: true,
        entityType: true,
        status: true,
        email: true,
      },
    });
    const relatedRecords: RelatedRecord[] = rows.map((r) => ({
      type: 'client',
      id: r.id,
      title: r.entityName,
      url: `/crm-v2?entity=${encodeURIComponent(r.id)}`,
    }));
    return {
      intent: 'search_crm_entities',
      label: 'CRM entities',
      snapshot: {
        query: term || null,
        rows: rows.map((r) => ({
          id: r.id,
          name: r.entityName,
          type: r.entityType,
          status: r.status,
          email: r.email,
        })),
      },
      relatedRecords,
    };
  }

  /**
   * Company + contact email addresses stored on CRM (not synced mailbox messages).
   */
  private async listCrmContactEmails(
    actor: AuthenticatedUser,
    clientId: string,
  ): Promise<ToolRunResult> {
    const base = await this.crmEntityFilter(actor, clientId);
    if ('id' in base && base.id === '__none__') {
      return {
        intent: 'list_crm_contact_emails',
        label: 'CRM email addresses',
        snapshot: {
          rows: [],
          note: 'No CRM profile is linked to this portal login.',
        },
        relatedRecords: [],
      };
    }

    const entities = await this.prisma.crmEntityV2.findMany({
      where: base,
      orderBy: { entityName: 'asc' },
      take: 60,
      select: {
        id: true,
        entityName: true,
        email: true,
        contacts: {
          select: {
            firstName: true,
            lastName: true,
            email: true,
          },
        },
      },
    });

    type Row = {
      source: 'company' | 'contact';
      entityName: string;
      entityId: string;
      label: string;
      email: string;
    };

    const rows: Row[] = [];
    for (const e of entities) {
      const companyEmail = e.email?.trim();
      if (companyEmail) {
        rows.push({
          source: 'company',
          entityName: e.entityName,
          entityId: e.id,
          label: `${e.entityName} (company)`,
          email: companyEmail,
        });
      }
      for (const c of e.contacts) {
        const addr = c.email?.trim();
        if (!addr) continue;
        rows.push({
          source: 'contact',
          entityName: e.entityName,
          entityId: e.id,
          label: `${`${c.firstName} ${c.lastName}`.trim()} · ${e.entityName}`,
          email: addr,
        });
      }
    }

    const seen = new Set<string>();
    const deduped: Row[] = [];
    for (const r of rows) {
      const k = `${r.entityId}:${r.email.toLowerCase()}:${r.source}:${r.label}`;
      if (seen.has(k)) continue;
      seen.add(k);
      deduped.push(r);
    }

    const relatedRecords: RelatedRecord[] = entities.slice(0, 10).map((e) => ({
      type: 'client' as const,
      id: e.id,
      title: e.entityName,
      url: `/crm-v2?entity=${encodeURIComponent(e.id)}`,
    }));

    return {
      intent: 'list_crm_contact_emails',
      label: 'CRM company and contact email addresses',
      snapshot: {
        rowCount: deduped.length,
        entityCount: entities.length,
        rows: deduped.slice(0, 100).map((r) => ({
          source: r.source,
          label: r.label,
          email: r.email,
          entityName: r.entityName,
        })),
        truncated: deduped.length > 100,
        note:
          deduped.length === 0
            ? 'No email addresses are stored on CRM companies or contacts yet. Add them in CRM or import contacts.'
            : undefined,
      },
      relatedRecords,
    };
  }

  private async getCrmDetail(
    actor: AuthenticatedUser,
    clientId: string,
    entityId?: string,
  ): Promise<ToolRunResult> {
    if (!entityId?.trim()) {
      return {
        intent: 'get_crm_entity_detail',
        label: 'CRM detail',
        snapshot: { error: 'No entity selected.' },
        relatedRecords: [],
      };
    }
    const id = entityId.trim();
    await this.assertEntityAccess(actor, clientId, id);
    const entity = await this.prisma.crmEntityV2.findFirst({
      where: { id, clientId },
      select: {
        id: true,
        entityName: true,
        entityType: true,
        status: true,
        email: true,
        phone: true,
        suburb: true,
        state: true,
        contacts: {
          take: 5,
          orderBy: { createdAt: 'asc' },
          select: {
            firstName: true,
            lastName: true,
            email: true,
            role: true,
          },
        },
      },
    });
    if (!entity) {
      return {
        intent: 'get_crm_entity_detail',
        label: 'CRM detail',
        snapshot: { found: false },
        relatedRecords: [],
      };
    }
    return {
      intent: 'get_crm_entity_detail',
      label: 'CRM record',
      snapshot: {
        found: true,
        name: entity.entityName,
        type: entity.entityType,
        status: entity.status,
        email: entity.email,
        phone: entity.phone,
        location: [entity.suburb, entity.state].filter(Boolean).join(', ') || null,
        contacts: entity.contacts.map((c) => ({
          name: `${c.firstName} ${c.lastName}`.trim(),
          email: c.email,
          role: c.role,
        })),
      },
      relatedRecords: [
        {
          type: 'client',
          id: entity.id,
          title: entity.entityName,
          url: `/crm-v2?entity=${encodeURIComponent(entity.id)}`,
        },
      ],
    };
  }

  private async crmActivityRecent(
    actor: AuthenticatedUser,
    clientId: string,
    days: number,
  ): Promise<ToolRunResult> {
    const baseEntity = await this.crmEntityFilter(actor, clientId);
    if ('id' in baseEntity && baseEntity.id === '__none__') {
      return {
        intent: 'crm_activity_recent',
        label: 'CRM activity',
        snapshot: { activities: [], note: 'No CRM scope for this portal user.' },
        relatedRecords: [],
      };
    }
    const since = new Date();
    since.setDate(since.getDate() - Math.min(Math.max(days, 1), 90));
    const entityFilter =
      'id' in baseEntity &&
      typeof baseEntity.id === 'string' &&
      baseEntity.id !== '__none__'
        ? { entityId: baseEntity.id }
        : {};
    const activities = await this.prisma.crmActivityV2.findMany({
      where: {
        clientId,
        happenedAt: { gte: since },
        ...entityFilter,
      },
      orderBy: { happenedAt: 'desc' },
      take: 30,
      select: {
        id: true,
        title: true,
        type: true,
        status: true,
        happenedAt: true,
        entity: { select: { id: true, entityName: true } },
      },
    });
    const relatedRecords: RelatedRecord[] = activities.slice(0, 10).map((a) => ({
      type: 'client',
      id: a.entity.id,
      title: `${a.entity.entityName}: ${a.title}`,
      url: `/crm-v2?entity=${encodeURIComponent(a.entity.id)}`,
    }));
    return {
      intent: 'crm_activity_recent',
      label: 'Recent CRM activity',
      snapshot: {
        days,
        since: since.toISOString(),
        activities: activities.map((a) => ({
          title: a.title,
          type: a.type,
          status: a.status,
          at: a.happenedAt.toISOString(),
          entityName: a.entity.entityName,
        })),
      },
      relatedRecords,
    };
  }

  private async summarizeTeamChat(
    actor: AuthenticatedUser,
    clientId: string,
  ): Promise<ToolRunResult> {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const messages = await this.prisma.tenantChatMessage.findMany({
      where: { clientId, createdAt: { gte: start } },
      orderBy: { createdAt: 'desc' },
      take: 40,
      include: {
        user: { select: { fullName: true, email: true } },
      },
    });
    const lines = messages.map((m) => {
      const name =
        m.user.fullName?.trim() ||
        m.user.email?.split('@')[0] ||
        'Team member';
      return { author: name, body: m.body, at: m.createdAt.toISOString() };
    });
    return {
      intent: 'summarize_team_chat',
      label: "Today's team chat",
      snapshot: {
        messageCount: messages.length,
        messages: lines.reverse(),
      },
      relatedRecords: [
        {
          type: 'notification',
          id: 'comm-chat',
          title: 'Open Communication Center',
          url: '/communicationcenter?tab=chat',
        },
      ],
    };
  }

  private async summarizeEmails(
    actor: AuthenticatedUser,
    clientId: string,
    q: string,
  ): Promise<ToolRunResult> {
    const term = q.trim();
    const where: Prisma.EmailMessageWhereInput = {
      AND: [
        { clientId },
        this.emailVisibleScope(actor),
        ...(term
          ? [
              {
                OR: [
                  { subject: { contains: term, mode: 'insensitive' } },
                  { snippet: { contains: term, mode: 'insensitive' } },
                  { fromAddress: { contains: term, mode: 'insensitive' } },
                ],
              } satisfies Prisma.EmailMessageWhereInput,
            ]
          : []),
      ],
    };
    const rows = await this.prisma.emailMessage.findMany({
      where,
      orderBy: { receivedAt: 'desc' },
      take: 25,
      select: {
        id: true,
        subject: true,
        snippet: true,
        fromAddress: true,
        fromName: true,
        receivedAt: true,
        hasAttachments: true,
        folder: true,
      },
    });
    const relatedRecords: RelatedRecord[] = rows.slice(0, 12).map((r) => ({
      type: 'email',
      id: r.id,
      title: r.subject || '(no subject)',
      url: `/communicationcenter?tab=email`,
    }));
    return {
      intent: 'summarize_emails',
      label: 'Email messages (scoped to your access)',
      snapshot: {
        query: term || null,
        emails: rows.map((r) => ({
          subject: r.subject,
          from: r.fromName || r.fromAddress,
          snippet: r.snippet,
          receivedAt: r.receivedAt.toISOString(),
          hasAttachments: r.hasAttachments,
        })),
        truncated: rows.length >= 25,
      },
      relatedRecords,
    };
  }

  private async listMeetings(
    actor: AuthenticatedUser,
    clientId: string,
  ): Promise<ToolRunResult> {
    const now = new Date();
    const meetings = await this.prisma.meeting.findMany({
      where: { clientId, dateTime: { gte: now } },
      orderBy: { dateTime: 'asc' },
      take: 20,
      select: { id: true, meetingTitle: true, dateTime: true },
    });
    const relatedRecords: RelatedRecord[] = meetings.map((m) => ({
      type: 'meeting',
      id: m.id,
      title: m.meetingTitle,
      url: '/communicationcenter?tab=meetings',
    }));
    return {
      intent: 'list_meetings',
      label: 'Upcoming meetings',
      snapshot: {
        meetings: meetings.map((m) => ({
          title: m.meetingTitle,
          at: m.dateTime.toISOString(),
        })),
      },
      relatedRecords,
    };
  }

  private async listReminders(
    actor: AuthenticatedUser,
    clientId: string,
  ): Promise<ToolRunResult> {
    const reminders = await this.prisma.reminder.findMany({
      where: {
        clientId,
        userId: actor.userId,
        status: ReminderStatus.pending,
      },
      orderBy: { reminderDatetime: 'asc' },
      take: 25,
      select: {
        id: true,
        reminderDatetime: true,
        message: { select: { body: true } },
      },
    });
    const relatedRecords: RelatedRecord[] = reminders.map((r) => ({
      type: 'reminder',
      id: r.id,
      title: r.message.body.slice(0, 80) || 'Reminder',
      url: '/communicationcenter?tab=reminders',
    }));
    return {
      intent: 'list_reminders',
      label: 'Your reminders',
      snapshot: {
        reminders: reminders.map((r) => ({
          at: r.reminderDatetime.toISOString(),
          note: r.message.body,
        })),
      },
      relatedRecords,
    };
  }

  private async listNotifications(
    actor: AuthenticatedUser,
    clientId: string,
  ): Promise<ToolRunResult> {
    const rows = await this.prisma.notification.findMany({
      where: {
        OR: [{ userId: actor.userId }, { userId: null, clientId }],
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: {
        id: true,
        title: true,
        body: true,
        readAt: true,
        createdAt: true,
      },
    });
    const relatedRecords: RelatedRecord[] = rows.map((r) => ({
      type: 'notification',
      id: r.id,
      title: r.title,
      url: '/notifications',
    }));
    return {
      intent: 'list_notifications',
      label: 'Recent notifications',
      snapshot: {
        notifications: rows.map((r) => ({
          title: r.title,
          body: r.body,
          read: Boolean(r.readAt),
          at: r.createdAt.toISOString(),
        })),
      },
      relatedRecords,
    };
  }

  private async pendingApprovals(
    actor: AuthenticatedUser,
    clientId: string,
  ): Promise<ToolRunResult> {
    const scope = this.taskScope(actor, clientId);
    const tasks = await this.prisma.task.findMany({
      where: {
        AND: [
          scope,
          {
            OR: [
              { status: TaskStatus.REVIEW },
              {
                AND: [
                  { status: { not: TaskStatus.COMPLETED } },
                  {
                    OR: [
                      { internalApproval: true },
                      { clientApproval: true },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      orderBy: { updatedAt: 'desc' },
      take: 25,
      select: {
        id: true,
        title: true,
        status: true,
        internalApproval: true,
        clientApproval: true,
        worksheet: { select: { id: true, name: true } },
      },
    });
    const relatedRecords: RelatedRecord[] = tasks.map((t) => ({
      type: 'task',
      id: t.id,
      title: t.title,
      url: `/tasks?q=${encodeURIComponent(t.title)}`,
    }));
    return {
      intent: 'pending_approvals',
      label: 'Items awaiting approval / review',
      snapshot: {
        tasks: tasks.map((t) => ({
          title: t.title,
          status: t.status,
          worksheet: t.worksheet?.name ?? null,
          flags: {
            internalApproval: Boolean(t.internalApproval),
            clientApproval: Boolean(t.clientApproval),
          },
        })),
      },
      relatedRecords,
    };
  }

  private async searchFiles(
    actor: AuthenticatedUser,
    clientId: string,
    nameQuery: string,
  ): Promise<ToolRunResult> {
    const q = nameQuery.trim();
    const relatedRecords: RelatedRecord[] = [];
    const personalFiles =
      actor.userId && q
        ? await this.prisma.userPersonalFile.findMany({
            where: {
              userId: actor.userId,
              fileName: { contains: q, mode: 'insensitive' },
            },
            take: 15,
            select: {
              id: true,
              fileName: true,
              mimeType: true,
              fileUrl: true,
            },
          })
        : [];
    for (const f of personalFiles) {
      relatedRecords.push({
        type: 'file',
        id: f.id,
        title: f.fileName,
        url: '/file-center',
        mimeType: f.mimeType,
        previewUrl: f.mimeType?.startsWith('image/') ? f.fileUrl : null,
      });
    }

    const commFiles = q
      ? await this.prisma.communicationFile.findMany({
          where: {
            clientId,
            OR: [
              {
                fileName: {
                  contains: q,
                  mode: Prisma.QueryMode.insensitive,
                },
              },
              {
                uploader: {
                  OR: [
                    {
                      fullName: {
                        contains: q,
                        mode: Prisma.QueryMode.insensitive,
                      },
                    },
                    {
                      firstName: {
                        contains: q,
                        mode: Prisma.QueryMode.insensitive,
                      },
                    },
                    {
                      lastName: {
                        contains: q,
                        mode: Prisma.QueryMode.insensitive,
                      },
                    },
                  ],
                },
              },
            ],
          },
          take: 15,
          select: {
            id: true,
            fileName: true,
            mimeType: true,
            fileUrl: true,
            uploader: {
              select: { firstName: true, lastName: true, fullName: true },
            },
          },
        })
      : [];
    for (const f of commFiles) {
      const uname =
        f.uploader.fullName?.trim() ||
        [f.uploader.firstName, f.uploader.lastName].filter(Boolean).join(' ');
      relatedRecords.push({
        type: 'file',
        id: f.id,
        title: `${f.fileName}${uname ? ` · ${uname}` : ''}`,
        url: '/communicationcenter?tab=files',
        mimeType: f.mimeType,
        previewUrl: f.mimeType?.startsWith('image/') ? f.fileUrl : null,
      });
    }

    return {
      intent: 'search_files',
      label: 'Files matching your search',
      snapshot: {
        query: q || null,
        personalFileCount: personalFiles.length,
        communicationFileCount: commFiles.length,
        note: q
          ? undefined
          : 'Provide a name or filename keyword to search files.',
      },
      relatedRecords,
    };
  }

  private async dashboardSnapshot(
    actor: AuthenticatedUser,
    clientId: string,
  ): Promise<ToolRunResult> {
    const scope = this.taskScope(actor, clientId);
    const now = new Date();
    const startWeek = new Date(now);
    startWeek.setDate(startWeek.getDate() - 7);
    const [pending, overdue, crmCount, emailRecent] = await Promise.all([
      this.prisma.task.count({
        where: {
          AND: [
            scope,
            {
              status: {
                in: [TaskStatus.TODO, TaskStatus.IN_PROGRESS, TaskStatus.REVIEW],
              },
            },
          ],
        },
      }),
      this.prisma.task.count({
        where: {
          AND: [
            scope,
            { dueDate: { lt: now } },
            { status: { not: TaskStatus.COMPLETED } },
          ],
        },
      }),
      this.prisma.crmEntityV2.count({
        where: await this.crmEntityFilter(actor, clientId),
      }),
      this.prisma.emailMessage.count({
        where: {
          AND: [
            { clientId },
            this.emailVisibleScope(actor),
            { receivedAt: { gte: startWeek } },
          ],
        },
      }),
    ]);
    return {
      intent: 'dashboard_snapshot',
      label: 'Workspace snapshot',
      snapshot: {
        pendingTasks: pending,
        overdueTasks: overdue,
        crmEntitiesVisible: crmCount,
        emailsLast7Days: emailRecent,
      },
      relatedRecords: [
        { type: 'task', id: 'dash-tasks', title: 'Tasks', url: '/tasks' },
        { type: 'client', id: 'dash-crm', title: 'CRM', url: '/crm-v2' },
      ],
    };
  }

  /**
   * Resolve default worksheet for task creation (first active worksheet for staff;
   * portal clients: worksheet naming rule from WorksheetsService).
   */
  async resolveWorksheetForTask(
    actor: AuthenticatedUser,
    clientId: string,
    hint?: string,
  ): Promise<{ id: string; name: string } | null> {
    if (actor.role === UserRole.CLIENT) {
      const kind = await resolveTenantMemberKind(actor, this.prisma);
      if (kind === TenantMemberKind.CLIENT_PORTAL) {
        const email = actor.email.trim().toLowerCase();
        const contact = await this.prisma.crmContactV2.findFirst({
          where: {
            clientId,
            hasPortalAccess: true,
            email: { equals: email, mode: 'insensitive' },
          },
          include: { entity: { select: { entityName: true } } },
        });
        if (!contact?.entity?.entityName) return null;
        const prefix = `${contact.entity.entityName} / `;
        const ws = await this.prisma.worksheet.findFirst({
          where: {
            clientId,
            isDeleted: false,
            name: { startsWith: prefix },
          },
          orderBy: { createdAt: 'desc' },
          select: { id: true, name: true },
        });
        return ws;
      }
      const ws = await this.prisma.worksheet.findFirst({
        where: {
          clientId,
          isDeleted: false,
          tasks: { some: { assignedTo: actor.userId, isDeleted: false } },
        },
        orderBy: { updatedAt: 'desc' },
        select: { id: true, name: true },
      });
      return ws;
    }
    if (hint?.trim()) {
      const ws = await this.prisma.worksheet.findFirst({
        where: {
          clientId,
          isDeleted: false,
          name: { contains: hint.trim(), mode: 'insensitive' },
        },
        select: { id: true, name: true },
      });
      if (ws) return ws;
    }
    const ws = await this.prisma.worksheet.findFirst({
      where: { clientId, isDeleted: false },
      orderBy: { updatedAt: 'desc' },
      select: { id: true, name: true },
    });
    return ws;
  }

  async resolveEntityIdFromHint(
    actor: AuthenticatedUser,
    clientId: string,
    hint?: string,
  ): Promise<string | undefined> {
    if (!hint?.trim()) return undefined;
    const filter = await this.crmEntityFilter(actor, clientId);
    if ('id' in filter && filter.id === '__none__') return undefined;
    const row = await this.prisma.crmEntityV2.findFirst({
      where: {
        AND: [
          filter,
          {
            OR: [
              { entityName: { contains: hint.trim(), mode: 'insensitive' } },
              { tradingName: { contains: hint.trim(), mode: 'insensitive' } },
            ],
          },
        ],
      },
      select: { id: true },
    });
    return row?.id;
  }
}
