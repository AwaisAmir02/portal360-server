import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@prisma/client';
import { createHmac, timingSafeEqual } from 'crypto';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { AzureOpenAiService } from '../../common/services/azure-openai.service';
import { PrismaService } from '../../prisma/prisma.service';
import { TasksService } from '../tasks/tasks.service';
import { AiAssistantChatDto } from './dto/ai-assistant-chat.dto';
import {
  type AssistantIntent,
  type IntentParams,
  type RelatedRecord,
  AiAssistantToolsService,
} from './ai-assistant-tools.service';

/** Prefer CRM email listing when the user clearly means CRM/contact addresses. */
function applyIntentHeuristics(
  question: string,
  intent: AssistantIntent,
  params: IntentParams,
): { intent: AssistantIntent; params: IntentParams } {
  const q = question.toLowerCase().replace(/\s+/g, ' ');
  if (
    /\b(client|crm|contact)\s+emails?\b/.test(q) ||
    /\b(clietnt|clients?|crm|contacts?)\s+email\b/.test(q) ||
    /\b(clietnt|clients?)\s+emails?\b/.test(q) ||
    /\bemail(s)?\s+(of|for)\s+(all\s+)?(the\s+)?(client|crm|contact|clietnt)/.test(q) ||
    /\b(list|show|share|give|get|send|fetch)\b.{0,40}\b(client|crm|contact|clietnt).{0,40}\b(email|address)/.test(
      q,
    ) ||
    /\b(all\s+)?(the\s+)?(clients?|clietnt)\s+email/.test(q)
  ) {
    return { intent: 'list_crm_contact_emails', params: {} };
  }
  return { intent, params };
}

type TestConnectionResult = {
  success: boolean;
  message: string;
  deployment?: string;
  apiVersion?: string;
  endpoint?: string;
  modelResponse?: string;
  latencyMs?: number;
  error?: string;
};

type SynthesisPayload = {
  answer: string;
  suggestions: string[];
  relatedRecords?: RelatedRecord[];
};

type CreateTaskActionPayload = {
  v: 1;
  typ: 'create_task';
  userId: string;
  clientId: string;
  title: string;
  worksheetId: string;
  description?: string;
  dueDateIso?: string;
  exp: number;
};

type PageContextBundle = {
  pageKey: string;
  pageTitle: string;
  workspaceFacts: string[];
  pageFacts: string[];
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
    private readonly tools: AiAssistantToolsService,
    private readonly tasksService: TasksService,
    private readonly config: ConfigService,
  ) {}

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId) {
      throw new ForbiddenException(
        'AI assistant requires a workspace client context',
      );
    }
    return actor.clientId;
  }

  async testConnection(actor: AuthenticatedUser): Promise<TestConnectionResult> {
    const clientId = this.requireClient(actor);
    const cfg = this.azureOpenAi.getRuntimeConfig();

    if (!cfg.endpoint || !cfg.apiKey || (!cfg.deployment && !cfg.model)) {
      const missingTech = [
        !cfg.endpoint ? 'endpoint' : null,
        !cfg.apiKey ? 'apiKey' : null,
        !cfg.deployment && !cfg.model ? 'deployment' : null,
      ]
        .filter(Boolean)
        .join(',');

      await this.prisma.aiConnectionLog.create({
        data: {
          clientId,
          testedById: actor.userId,
          success: false,
          errorMessage: missingTech
            ? `AI backend not fully configured (${missingTech})`
            : 'AI backend not configured',
        },
      });

      return {
        success: false,
        message:
          'AI automation is not set up yet. Ask your administrator to configure the AI connection for this workspace.',
        error: undefined,
      };
    }

    const startMs = Date.now();
    try {
      const modelResponse = await this.azureOpenAi.chat({
        temperature: 0,
        maxTokens: 20,
        usageContext: {
          clientId: clientId,
          userId: actor.userId,
          moduleKey: 'ai-assistant-test',
        },
        messages: [
          { role: 'user', content: 'Reply with exactly one word: connected' },
        ],
      });
      const latencyMs = Date.now() - startMs;

      await this.prisma.aiConnectionLog.create({
        data: {
          clientId,
          testedById: actor.userId,
          success: true,
          deployment: cfg.deployment || cfg.model,
          apiVersion: cfg.apiVersion,
          latencyMs,
        },
      });

      return {
        success: true,
        message: 'Everything looks good — your AI automation is responding.',
        modelResponse: modelResponse.trim(),
        latencyMs,
      };
    } catch (err) {
      const latencyMs = Date.now() - startMs;
      const errorMessage = err instanceof Error ? err.message : String(err);

      await this.prisma.aiConnectionLog.create({
        data: {
          clientId,
          testedById: actor.userId,
          success: false,
          deployment: cfg.deployment || cfg.model,
          apiVersion: cfg.apiVersion,
          errorMessage,
          latencyMs,
        },
      });

      this.logger.warn(`AI connection test failed: ${errorMessage}`);

      return {
        success: false,
        message: 'Could not verify the AI connection. Please try again in a minute.',
        latencyMs,
        /** Technical detail for admins — avoid surfacing verbatim on user-facing UX. */
        error: undefined,
      };
    }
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
    const normalized = this.normalizeChatDto(dto);
    const question = (normalized.message ?? normalized.question ?? '').trim();
    if (!question) {
      throw new BadRequestException('message is required');
    }

    const context = await this.buildContext(normalized, clientId);

    if (!this.azureOpenAi.isConfigured()) {
      return {
        answer:
          'The assistant is not fully configured yet. Ask your workspace admin to enable AI for this environment, then try again.',
        suggestions: [
          'Open Tasks to review pending work',
          'Open CRM for client records',
          'Open Communication Center for email and chat',
        ],
        relatedRecords: [],
        context: {
          pageKey: context.pageKey,
          pageTitle: context.pageTitle,
          workspaceFacts: context.workspaceFacts,
          pageFacts: context.pageFacts,
        },
      };
    }

    try {
      let { intent, params } = await this.classifyIntent(question, actor);
      const hinted = applyIntentHeuristics(question, intent, params);
      intent = hinted.intent;
      params = hinted.params;

      if (intent === 'propose_create_task') {
        return this.handleProposeCreateTask(actor, clientId, params, question, context);
      }

      const toolResult = await this.tools.run(
        actor,
        intent,
        params,
        normalized.entityId?.trim(),
      );

      const synthesis = await this.synthesizeFromToolData(
        question,
        toolResult,
        context,
        actor,
      );

      return {
        answer: this.sanitizeUserFacingText(synthesis.answer),
        suggestions: synthesis.suggestions.map((s) => this.sanitizeUserFacingText(s)),
        relatedRecords: this.mergeRelatedRecords(
          toolResult.relatedRecords,
          synthesis.relatedRecords,
        ),
        context: {
          pageKey: context.pageKey,
          pageTitle: context.pageTitle,
          workspaceFacts: context.workspaceFacts,
          pageFacts: context.pageFacts,
        },
      };
    } catch (error) {
      this.logger.warn(
        `AI assistant chat failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return {
        answer:
          'The assistant could not complete that request right now. Please try again in a moment.',
        suggestions: [
          'How many tasks are still pending?',
          'Who has overdue work?',
          'Summarize today’s team chat',
        ],
        relatedRecords: [],
        context: {
          pageKey: context.pageKey,
          pageTitle: context.pageTitle,
          workspaceFacts: context.workspaceFacts,
          pageFacts: context.pageFacts,
        },
      };
    }
  }

  async confirmCreateTask(actor: AuthenticatedUser, token: string) {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only team members can create tasks from the assistant.');
    }
    const secret = this.config.get<string>('jwt.accessSecret') ?? '';
    if (!secret || secret.length < 16) {
      throw new BadRequestException('Server configuration error');
    }
    const payload = this.verifyActionToken<CreateTaskActionPayload>(token, secret);
    if (payload.typ !== 'create_task') {
      throw new BadRequestException('Unsupported action');
    }
    if (payload.userId !== actor.userId || payload.clientId !== actor.clientId) {
      throw new ForbiddenException('Action is not valid for this session');
    }
    if (Date.now() > payload.exp) {
      throw new BadRequestException('This confirmation has expired. Ask the assistant again.');
    }

    const created = await this.tasksService.create(actor, {
      title: payload.title,
      description: payload.description,
      worksheetId: payload.worksheetId,
      dueDate: payload.dueDateIso,
    });

    return {
      success: true,
      taskId: created.id,
      message: `Created task “${payload.title}”.`,
    };
  }

  private normalizeChatDto(dto: AiAssistantChatDto): AiAssistantChatDto {
    const pathname = dto.pathname?.trim() || dto.context?.page?.trim();
    const entityId = dto.entityId?.trim() || dto.context?.entityId?.trim();
    const message = (dto.message ?? dto.question ?? '').trim();
    return {
      ...dto,
      message: message || undefined,
      question: message || undefined,
      pathname: pathname || dto.pathname,
      entityId: entityId || dto.entityId,
    };
  }

  private async classifyIntent(
    question: string,
    actor: AuthenticatedUser,
  ): Promise<{ intent: AssistantIntent; params: IntentParams }> {
    const roleHint =
      actor.role === UserRole.CLIENT
        ? 'The user is a client portal user — prefer intents that respect limited CRM scope; never choose propose_create_task.'
        : 'The user is a team member — propose_create_task is allowed when they clearly want to create a task.';

    const raw = await this.azureOpenAi.chat({
      temperature: 0,
      maxTokens: 350,
      usageContext: {
        clientId: actor.clientId,
        userId: actor.userId,
        moduleKey: 'ai-assistant',
      },
      messages: [
        {
          role: 'system',
          content: [
            'You classify questions for Portal360 workspace assistant.',
            roleHint,
            'Return ONLY compact JSON: {"intent":"<name>","params":{}}.',
            'Allowed intents:',
            'general_workspace, get_task_summary, get_pending_tasks, get_overdue_tasks, search_crm_entities, get_crm_entity_detail, list_crm_contact_emails, crm_activity_recent, summarize_team_chat, summarize_emails, list_meetings, list_reminders, list_notifications, pending_approvals, search_files, dashboard_snapshot, propose_create_task, unknown.',
            'Params keys (optional): q (string), personName (string), days (number), entityId (string), title, description, dueInDays (number), clientOrEntityHint (string).',
            'Maps: pending tasks → get_pending_tasks; overdue → get_overdue_tasks; CRM search → search_crm_entities; list CRM/client/contact email addresses (not inbox) → list_crm_contact_emails; synced mailbox messages keyword → summarize_emails with q; files by person → search_files with personName or q; worksheets approval → pending_approvals; dashboard → dashboard_snapshot; chat today → summarize_team_chat; CRM changes week → crm_activity_recent with days=7.',
          ].join(' '),
        },
        { role: 'user', content: question },
      ],
    });

    const match =
      raw.match(/```json\s*([\s\S]*?)\s*```/i)?.[1] ??
      raw.match(/\{[\s\S]*\}/)?.[0];
    if (!match) {
      return { intent: 'unknown', params: {} };
    }
    try {
      const parsed = JSON.parse(match) as {
        intent?: string;
        params?: IntentParams;
      };
      let intent = (parsed.intent ?? 'unknown') as AssistantIntent;
      const params = parsed.params && typeof parsed.params === 'object' ? parsed.params : {};
      if (actor.role === UserRole.CLIENT && intent === 'propose_create_task') {
        intent = 'unknown';
      }
      return { intent, params };
    } catch {
      return { intent: 'unknown', params: {} };
    }
  }

  private async synthesizeFromToolData(
    question: string,
    toolResult: Awaited<ReturnType<AiAssistantToolsService['run']>>,
    context: PageContextBundle,
    actor: AuthenticatedUser,
  ): Promise<SynthesisPayload> {
    const raw = await this.azureOpenAi.chat({
      temperature: 0.15,
      maxTokens: 900,
      usageContext: {
        clientId: actor.clientId,
        userId: actor.userId,
        moduleKey: 'ai-assistant',
      },
      messages: [
        {
          role: 'system',
          content: [
            'You are Portal360 workspace assistant.',
            'Write a helpful, concise answer in plain language for the user.',
            'Use ONLY the JSON facts in toolSnapshot — do not invent records, numbers, or names.',
            'If toolSnapshot shows empty lists or zero counts, say clearly that nothing matched.',
            'If toolLabel refers to CRM email addresses, present company and contact emails clearly; do not confuse with mailbox sync.',
            'Never mention models, APIs, endpoints, environment variables, stack traces, database tables, or routes.',
            'Never output the word "stack" or error dumps.',
            'Return strict JSON: {"answer":"string","suggestions":["string"],"relatedRecords":[{"type":"task|client|email|worksheet|file|meeting|reminder|notification","id":"string","title":"string","url":"string"}]}',
            'relatedRecords is optional; only include when clearly useful (max 6). URLs must be relative paths starting with /.',
            'Suggestions: max 4 short follow-up prompts.',
          ].join(' '),
        },
        {
          role: 'user',
          content: JSON.stringify({
            question,
            toolLabel: toolResult.label,
            toolSnapshot: toolResult.snapshot,
            page: {
              title: context.pageTitle,
              pathname: context.pageKey,
            },
            userRole: actor.role,
          }),
        },
      ],
    });
    return this.parseSynthesisPayload(raw);
  }

  private parseSynthesisPayload(raw: string): SynthesisPayload {
    const match =
      raw.match(/```json\s*([\s\S]*?)\s*```/i)?.[1] ??
      raw.match(/\{[\s\S]*\}/)?.[0];
    if (match) {
      try {
        const parsed = JSON.parse(match) as SynthesisPayload;
        if (typeof parsed.answer === 'string' && parsed.answer.trim()) {
          return {
            answer: this.sanitizeUserFacingText(parsed.answer.trim()),
            suggestions: Array.isArray(parsed.suggestions)
              ? parsed.suggestions
                  .filter((s): s is string => typeof s === 'string')
                  .map((s) => this.sanitizeUserFacingText(s.trim()))
                  .filter(Boolean)
                  .slice(0, 4)
              : [],
            relatedRecords: Array.isArray(parsed.relatedRecords)
              ? parsed.relatedRecords
                  .filter(
                    (r): r is RelatedRecord =>
                      typeof r === 'object' &&
                      r !== null &&
                      typeof (r as RelatedRecord).type === 'string' &&
                      typeof (r as RelatedRecord).id === 'string' &&
                      typeof (r as RelatedRecord).title === 'string' &&
                      typeof (r as RelatedRecord).url === 'string',
                  )
                  .slice(0, 6)
              : [],
          };
        }
      } catch {
        // fall through
      }
    }
    return {
      answer: this.sanitizeUserFacingText(raw.trim()),
      suggestions: [],
    };
  }

  private mergeRelatedRecords(
    a: RelatedRecord[],
    b?: RelatedRecord[],
  ): RelatedRecord[] {
    const map = new Map<string, RelatedRecord>();
    for (const r of [...a, ...(b ?? [])]) {
      const k = `${r.type}:${r.id}`;
      if (!map.has(k)) map.set(k, r);
    }
    return [...map.values()].slice(0, 12);
  }

  private sanitizeUserFacingText(text: string): string {
    let s = text;
    const leakPatterns: RegExp[] = [
      /sk-[a-zA-Z0-9]{10,}/gi,
      /Bearer\s+[a-zA-Z0-9._\-]+/gi,
      /https?:\/\/[^\s]+\.(azure|openai)[^\s]*/gi,
      /gpt-[\w.-]+/gi,
      /Deployment\s*[:=]\s*\S+/gi,
      /\bstack\s+trace\b[\s\S]*/gi,
      /Error:\s*[^\n]+/gi,
    ];
    for (const re of leakPatterns) {
      s = s.replace(re, '[redacted]');
    }
    s = s.replace(/\s+\bstack\b\s*$/i, '');
    s = s.replace(/^\s*\bstack\b\s*$/i, '');
    s = s.replace(/\bat\s+[A-Za-z0-9_.$]+\s*\([^)]*\)/g, '');
    return s.replace(/\s{2,}/g, ' ').trim();
  }

  private async handleProposeCreateTask(
    actor: AuthenticatedUser,
    clientId: string,
    params: IntentParams,
    question: string,
    context: PageContextBundle,
  ) {
    if (actor.role !== UserRole.USER) {
      const toolResult = await this.tools.run(actor, 'general_workspace', {}, undefined);
      const syn = await this.synthesizeFromToolData(
        `${question}\n(Note: explain that only team members can create tasks from chat; suggest opening Tasks or asking an admin.)`,
        toolResult,
        context,
        actor,
      );
      return {
        answer: this.sanitizeUserFacingText(syn.answer),
        suggestions: syn.suggestions,
        relatedRecords: [{ type: 'task', id: 'open-tasks', title: 'Open Tasks', url: '/tasks' }],
        context: {
          pageKey: context.pageKey,
          pageTitle: context.pageTitle,
          workspaceFacts: context.workspaceFacts,
          pageFacts: context.pageFacts,
        },
      };
    }

    const title =
      params.title?.trim() ||
      question.replace(/^(please|can you|create|add)\s+/i, '').slice(0, 120);
    const worksheet = await this.tools.resolveWorksheetForTask(
      actor,
      clientId,
      params.clientOrEntityHint,
    );
    if (!worksheet) {
      return {
        answer:
          'I could not find a worksheet to attach this task to. Create or select a worksheet in Tasks first, then ask again.',
        suggestions: ['Open Tasks', 'How many tasks are pending?', 'Show overdue work'],
        relatedRecords: [{ type: 'worksheet', id: 'tasks', title: 'Tasks', url: '/tasks' }],
        context: {
          pageKey: context.pageKey,
          pageTitle: context.pageTitle,
          workspaceFacts: context.workspaceFacts,
          pageFacts: context.pageFacts,
        },
      };
    }

    let dueDateIso: string | undefined;
    if (params.dueInDays !== undefined && Number.isFinite(params.dueInDays)) {
      const d = new Date();
      d.setDate(d.getDate() + Math.max(0, Math.min(365, Math.floor(Number(params.dueInDays)))));
      dueDateIso = d.toISOString();
    }

    const secret = this.config.get<string>('jwt.accessSecret') ?? '';
    if (!secret || secret.length < 16) {
      return {
        answer:
          'Task previews require a secure server configuration. Ask your administrator to verify JWT secrets, then try again.',
        suggestions: ['Open Tasks to create manually', 'How many tasks are pending?'],
        relatedRecords: [{ type: 'task', id: 'tasks', title: 'Tasks', url: '/tasks' }],
        context: {
          pageKey: context.pageKey,
          pageTitle: context.pageTitle,
          workspaceFacts: context.workspaceFacts,
          pageFacts: context.pageFacts,
        },
      };
    }
    const exp = Date.now() + 15 * 60 * 1000;
    const payload: CreateTaskActionPayload = {
      v: 1,
      typ: 'create_task',
      userId: actor.userId,
      clientId,
      title: title.slice(0, 200),
      worksheetId: worksheet.id,
      description: params.description?.trim(),
      dueDateIso,
      exp,
    };
    const token = this.signActionToken(payload, secret);

    const previewLines = [
      `Title: ${payload.title}`,
      `Worksheet: ${worksheet.name}`,
      payload.description ? `Details: ${payload.description}` : null,
      dueDateIso ? `Due: ${new Date(dueDateIso).toLocaleString()}` : null,
    ].filter(Boolean);

    return {
      answer: [
        'Here is what I will create. Review and tap Confirm to save.',
        '',
        previewLines.join('\n'),
      ].join('\n'),
      suggestions: ['Change the title in Tasks after creation', 'What tasks are overdue?', 'Open CRM'],
      relatedRecords: [
        {
          type: 'worksheet',
          id: worksheet.id,
          title: worksheet.name,
          url: `/tasks?worksheet=${encodeURIComponent(worksheet.name)}`,
        },
      ],
      pendingAction: {
        kind: 'create_task' as const,
        summary: payload.title,
        confirmToken: token,
      },
      context: {
        pageKey: context.pageKey,
        pageTitle: context.pageTitle,
        workspaceFacts: context.workspaceFacts,
        pageFacts: context.pageFacts,
      },
    };
  }

  private signActionToken(payload: CreateTaskActionPayload, secret: string): string {
    const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = createHmac('sha256', secret).update(body).digest('base64url');
    return `${body}.${sig}`;
  }

  private verifyActionToken<T extends { exp: number }>(token: string, secret: string): T {
    const parts = token.split('.');
    if (parts.length !== 2) {
      throw new BadRequestException('Invalid token');
    }
    const [body, sig] = parts;
    const expected = createHmac('sha256', secret).update(body).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new BadRequestException('Invalid token');
    }
    try {
      const json = Buffer.from(body, 'base64url').toString('utf8');
      return JSON.parse(json) as T;
    } catch {
      throw new BadRequestException('Invalid token');
    }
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
