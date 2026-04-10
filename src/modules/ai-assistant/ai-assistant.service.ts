import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { AzureOpenAiService } from '../../common/services/azure-openai.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AiAssistantChatDto } from './dto/ai-assistant-chat.dto';

type AssistantPayload = {
  answer: string;
  suggestions?: string[];
};

type WorkspaceSummary = {
  name: string;
  industry: string | null;
  _count: {
    members: number;
    tasks: number;
    crmV2Entities: number;
    meetings: number;
  };
} | null;

type TaskSummary = {
  id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  dueDate: Date | null;
  worksheet: {
    id: string;
    name: string;
  } | null;
} | null;

type WorksheetSummary = {
  id: string;
  name: string;
  description: string | null;
  tasks: Array<{
    id: string;
    title: string;
    status: string;
    priority: string;
  }>;
} | null;

type EntitySummary = {
  id: string;
  entityName: string;
  entityType: string;
  status: string;
  email: string | null;
  phone: string | null;
  contacts: Array<{
    firstName: string;
    lastName: string;
    email: string;
    role: string | null;
  }>;
} | null;

type ChatContextRow = {
  body: string;
  user: {
    fullName: string | null;
    email: string;
  };
};

type MeetingContextRow = {
  meetingTitle: string;
  dateTime: Date;
};

@Injectable()
export class AiAssistantService {
  private readonly logger = new Logger(AiAssistantService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly azureOpenAi: AzureOpenAiService,
  ) {}

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId) {
      throw new ForbiddenException(
        'AI assistant requires a workspace client context',
      );
    }
    return actor.clientId;
  }

  async status(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    const client = await this.prisma.client.findUnique({
      where: { id: clientId },
      select: { id: true, name: true },
    });
    return {
      configured: this.azureOpenAi.isConfigured(),
      provider: 'azure-openai',
      workspace: client?.name ?? 'Workspace',
    };
  }

  async chat(actor: AuthenticatedUser, dto: AiAssistantChatDto) {
    const clientId = this.requireClient(actor);
    const context = await this.buildContext(dto, clientId);
    const question = dto.question.trim();
    if (!this.azureOpenAi.isConfigured()) {
      return {
        answer:
          'AI assistant is not fully configured yet. Ask your workspace admin to set the AI endpoint, API key, and deployment in the backend environment, then try again.',
        suggestions: [
          'Try a simpler automation prompt',
          'Use manual trigger and save workflow',
          'Open workflow builder for guided setup',
        ],
        context: {
          pageKey: context.pageKey,
          pageTitle: context.pageTitle,
          workspaceFacts: context.workspaceFacts,
          pageFacts: context.pageFacts,
        },
      };
    }
    let parsed: AssistantPayload;
    try {
      const raw = await this.azureOpenAi.chat({
        temperature: 0.2,
        maxTokens: 900,
        messages: [
          {
            role: 'system',
            content: [
              'You are Portal360 AI, a concise SaaS workspace copilot.',
              'Answer using the provided workspace context only when possible.',
              'If context is incomplete, say what is missing instead of fabricating.',
              'Return strict JSON only in this shape: {"answer":"string","suggestions":["string"]}.',
              'Keep suggestions short and actionable. Maximum 4 suggestions.',
            ].join(' '),
          },
          {
            role: 'user',
            content: JSON.stringify({
              question,
              user: {
                email: actor.email,
                role: actor.role,
              },
              page: {
                key: context.pageKey,
                title: context.pageTitle,
                pathname: dto.pathname ?? null,
                selectionLabel: dto.selectionLabel ?? null,
              },
              workspaceFacts: context.workspaceFacts,
              pageFacts: context.pageFacts,
              clientHints: dto.recentContext ?? [],
            }),
          },
        ],
      });
      parsed = this.parsePayload(raw);
    } catch (error) {
      this.logger.warn(
        `AI assistant chat failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      parsed = {
        answer:
          'AI service is temporarily unavailable. Workflow automation still works using built-in rules.',
        suggestions: [
          'Try again in a moment',
          'Use automation prompt run for direct actions',
          'Save draft and trigger manually',
        ],
      };
    }
    return {
      answer: parsed.answer,
      suggestions: parsed.suggestions ?? [],
      context: {
        pageKey: context.pageKey,
        pageTitle: context.pageTitle,
        workspaceFacts: context.workspaceFacts,
        pageFacts: context.pageFacts,
      },
    };
  }

  private inferPageKey(dto: AiAssistantChatDto): string {
    const explicit = dto.pageKey?.trim();
    if (explicit) return explicit.toLowerCase();
    const pathname = dto.pathname?.toLowerCase() ?? '';
    if (pathname.startsWith('/tasks')) return 'tasks';
    if (pathname.startsWith('/communicationcenter')) return 'communication';
    if (pathname.startsWith('/crm-v2') || pathname.startsWith('/crm')) {
      return 'crm';
    }
    if (pathname.startsWith('/file-center')) return 'file-center';
    if (pathname.startsWith('/reports')) return 'reports';
    if (pathname.startsWith('/settings')) return 'settings';
    return 'workspace';
  }

  private parsePayload(raw: string): AssistantPayload {
    const match =
      raw.match(/```json\s*([\s\S]*?)\s*```/i)?.[1] ??
      raw.match(/\{[\s\S]*\}/)?.[0];
    if (match) {
      try {
        const parsed = JSON.parse(match) as AssistantPayload;
        if (typeof parsed.answer === 'string' && parsed.answer.trim()) {
          return {
            answer: parsed.answer.trim(),
            suggestions: Array.isArray(parsed.suggestions)
              ? parsed.suggestions
                  .filter((item): item is string => typeof item === 'string')
                  .map((item) => item.trim())
                  .filter(Boolean)
                  .slice(0, 4)
              : [],
          };
        }
      } catch {
        // Fall through to plain-text fallback.
      }
    }
    return { answer: raw.trim(), suggestions: [] };
  }

  private async buildContext(dto: AiAssistantChatDto, clientId: string) {
    const pageKey = this.inferPageKey(dto);
    const pageTitle = dto.pageTitle?.trim() || this.titleForPage(pageKey);

    const workspacePromise: Promise<WorkspaceSummary> =
      this.prisma.client.findUnique({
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

    const taskPromise: Promise<TaskSummary> = dto.taskId?.trim()
      ? this.prisma.task.findFirst({
          where: {
            id: dto.taskId.trim(),
            clientId,
            isDeleted: false,
          },
          select: {
            id: true,
            title: true,
            description: true,
            status: true,
            priority: true,
            dueDate: true,
            worksheet: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        })
      : Promise.resolve(null);

    const worksheetPromise: Promise<WorksheetSummary> = dto.worksheetId?.trim()
      ? this.prisma.worksheet.findFirst({
          where: {
            id: dto.worksheetId.trim(),
            clientId,
            isDeleted: false,
          },
          select: {
            id: true,
            name: true,
            description: true,
            tasks: {
              where: { isDeleted: false },
              orderBy: { createdAt: 'desc' },
              take: 5,
              select: {
                id: true,
                title: true,
                status: true,
                priority: true,
              },
            },
          },
        })
      : Promise.resolve(null);

    const entityPromise: Promise<EntitySummary> = dto.entityId?.trim()
      ? this.prisma.crmEntityV2.findFirst({
          where: {
            id: dto.entityId.trim(),
            clientId,
          },
          select: {
            id: true,
            entityName: true,
            entityType: true,
            status: true,
            email: true,
            phone: true,
            contacts: {
              take: 3,
              orderBy: { createdAt: 'asc' },
              select: {
                firstName: true,
                lastName: true,
                email: true,
                role: true,
              },
            },
          },
        })
      : Promise.resolve(null);

    const chatMessagesPromise: Promise<ChatContextRow[]> =
      pageKey === 'communication' || dto.roomKey?.trim()
        ? this.prisma.tenantChatMessage.findMany({
            where: {
              clientId,
              roomKey: dto.roomKey?.trim() || 'general',
            },
            orderBy: { createdAt: 'desc' },
            take: 6,
            include: {
              user: {
                select: { fullName: true, email: true },
              },
            },
          })
        : Promise.resolve([]);

    const meetingsPromise: Promise<MeetingContextRow[]> =
      pageKey === 'communication' || pageKey === 'workspace'
        ? this.prisma.meeting.findMany({
            where: {
              clientId,
              dateTime: { gte: new Date() },
            },
            orderBy: { dateTime: 'asc' },
            take: 3,
            select: {
              meetingTitle: true,
              dateTime: true,
            },
          })
        : Promise.resolve([]);

    const [workspace, task, worksheet, entity, chatMessages, meetings]: [
      WorkspaceSummary,
      TaskSummary,
      WorksheetSummary,
      EntitySummary,
      ChatContextRow[],
      MeetingContextRow[],
    ] = await Promise.all([
      workspacePromise,
      taskPromise,
      worksheetPromise,
      entityPromise,
      chatMessagesPromise,
      meetingsPromise,
    ]);

    const workspaceFacts: string[] = [];
    if (workspace) {
      workspaceFacts.push(
        `Workspace ${workspace.name} has ${workspace._count.members} members, ${workspace._count.tasks} tasks, ${workspace._count.crmV2Entities} CRM entities, and ${workspace._count.meetings} meetings.`,
      );
      if (workspace.industry?.trim()) {
        workspaceFacts.push(`Industry: ${workspace.industry.trim()}.`);
      }
    }

    const pageFacts: string[] = [`Current page: ${pageTitle}.`];
    if (dto.selectionLabel?.trim()) {
      pageFacts.push(`Current selection: ${dto.selectionLabel.trim()}.`);
    }
    if (task) {
      pageFacts.push(
        `Focused task: ${task.title} (${task.status}, ${task.priority}) in worksheet ${task.worksheet?.name ?? 'Unknown'}.`,
      );
      if (task.description?.trim()) {
        pageFacts.push(`Task description: ${task.description.trim()}.`);
      }
      if (task.dueDate) {
        pageFacts.push(`Task due date: ${task.dueDate.toISOString()}.`);
      }
    }
    if (worksheet) {
      pageFacts.push(
        `Worksheet ${worksheet.name} has ${worksheet.tasks.length} recent tasks in context.`,
      );
      if (worksheet.description?.trim()) {
        pageFacts.push(`Worksheet note: ${worksheet.description.trim()}.`);
      }
      if (worksheet.tasks.length) {
        pageFacts.push(
          `Recent worksheet tasks: ${worksheet.tasks
            .map((item) => `${item.title} (${item.status})`)
            .join(', ')}.`,
        );
      }
    }
    if (entity) {
      pageFacts.push(
        `Selected CRM entity: ${entity.entityName} (${entity.entityType}, ${entity.status}).`,
      );
      if (entity.email?.trim()) {
        pageFacts.push(`Entity email: ${entity.email.trim()}.`);
      }
      if (entity.phone?.trim()) {
        pageFacts.push(`Entity phone: ${entity.phone.trim()}.`);
      }
      if (entity.contacts.length) {
        pageFacts.push(
          `Contacts: ${entity.contacts
            .map(
              (contact) =>
                `${contact.firstName} ${contact.lastName}${
                  contact.role ? ` (${contact.role})` : ''
                }`,
            )
            .join(', ')}.`,
        );
      }
    }
    if (chatMessages.length) {
      pageFacts.push(
        `Recent chat: ${chatMessages
          .map((item) => {
            const name =
              item.user.fullName?.trim() ||
              item.user.email?.split('@')[0] ||
              'User';
            return `${name}: ${item.body}`;
          })
          .join(' | ')}.`,
      );
    }
    if (meetings.length) {
      pageFacts.push(
        `Upcoming meetings: ${meetings
          .map(
            (item) => `${item.meetingTitle} at ${item.dateTime.toISOString()}`,
          )
          .join(', ')}.`,
      );
    }
    if (!task && !worksheet && !entity && !chatMessages.length) {
      pageFacts.push(
        'No focused record was passed from the page, so answer using route-level context.',
      );
    }

    return {
      pageKey,
      pageTitle,
      workspaceFacts,
      pageFacts,
    };
  }

  private titleForPage(pageKey: string): string {
    switch (pageKey) {
      case 'tasks':
        return 'Tasks';
      case 'communication':
        return 'Communication Center';
      case 'crm':
        return 'CRM';
      case 'file-center':
        return 'File Center';
      case 'reports':
        return 'Reports';
      case 'settings':
        return 'Settings';
      default:
        return 'Workspace';
    }
  }
}
