import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  CrmActivityStatusV2,
  CrmActivityTypeV2,
  CrmEntityStatusV2,
  CrmEntityTypeV2,
  IntegrationProvider,
  Prisma,
  TaskPriority,
  TaskStatus,
  WorkflowAutomationStatus,
  WorkflowRunStatus,
  WorkflowTriggerType,
} from '@prisma/client';
import { ChatService } from '../../chat/chat.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { AzureOpenAiService } from '../../common/services/azure-openai.service';
import { assertNotClientPortal } from '../../common/utils/tenant-member-policy.util';
import { PrismaService } from '../../prisma/prisma.service';
import { EmailSendService } from '../integrations/email/email-send.service';
import { PlanLimitsService } from '../billing/plan-limits.service';
import { MeetingsService } from '../meetings/meetings.service';
import { CreateWorkflowDto } from './dto/create-workflow.dto';
import { GenerateWorkflowFromPromptDto } from './dto/generate-workflow-from-prompt.dto';
import { RunWorkflowPromptDto } from './dto/run-workflow-prompt.dto';
import { RunWorkflowDto } from './dto/run-workflow.dto';
import { UpdateWorkflowDto } from './dto/update-workflow.dto';
import { ConditionEvaluatorService } from './engine/condition-evaluator.service';

type WorkflowNode = {
  id: string;
  type: 'trigger' | 'action';
  label: string;
  actionKey?: string;
  config?: Record<string, unknown>;
  order?: number;
};

type WorkflowEdge = {
  id: string;
  source: string;
  target: string;
  label?: string;
};

type DraftPayload = {
  name: string;
  description?: string;
  triggerType: WorkflowTriggerType;
  triggerConfig?: Record<string, unknown>;
  nodes: WorkflowNode[];
  edges?: WorkflowEdge[];
};

type PromptActionPlan = {
  intent:
    | 'create_task'
    | 'create_contact'
    | 'create_client_record'
    | 'create_entity'
    | 'create_worksheet'
    | 'send_chat_message'
    | 'send_email'
    | 'schedule_meeting';
  summary: string;
  parameters: Record<string, unknown>;
};

type ActionItem = {
  type: string;
  label: string;
  config: Record<string, unknown>;
};

type ConditionItem = {
  type: string;
  label: string;
  config: Record<string, unknown>;
};

type MultiActionPlan = {
  intentType: 'one_time_action' | 'saved_automation';
  title: string;
  description: string;
  trigger?: { type: string; label: string };
  conditions?: ConditionItem[];
  actions: ActionItem[];
  requiresConfirmation: boolean;
};

type RuntimeContext = {
  triggerType: WorkflowTriggerType;
  trigger: Record<string, unknown>;
  outputs: Record<string, unknown>;
  workflowName: string;
  now: string;
};

@Injectable()
export class WorkflowAutomationService {
  private readonly logger = new Logger(WorkflowAutomationService.name);

  /** String config keys we allow the copy-polish pass to rewrite (human-facing text only). */
  private readonly automationCopyPolishConfigKeys = new Set([
    'title',
    'description',
    'body',
    'bodyText',
    'subject',
    'bodyHtml',
    'meetingTitle',
    'notes',
    'message',
    'name',
  ]);

  constructor(
    private readonly prisma: PrismaService,
    private readonly azureOpenAi: AzureOpenAiService,
    private readonly chatService: ChatService,
    private readonly emailSendService: EmailSendService,
    private readonly meetingsService: MeetingsService,
    private readonly conditionEvaluator: ConditionEvaluatorService,
    private readonly planLimits: PlanLimitsService,
  ) {}

  private async assertWorkspaceMember(
    actor: AuthenticatedUser,
  ): Promise<string> {
    if (!actor.clientId) {
      throw new ForbiddenException('Client context is required');
    }
    await assertNotClientPortal(
      actor,
      this.prisma,
      'Automation is not available for client portal accounts',
    );
    return actor.clientId;
  }

  async list(actor: AuthenticatedUser) {
    const clientId = await this.assertWorkspaceMember(actor);
    try {
      return await this.prisma.workflowAutomation.findMany({
        where: { clientId, status: { not: WorkflowAutomationStatus.ARCHIVED } },
        orderBy: { updatedAt: 'desc' },
        include: {
          runs: {
            take: 5,
            orderBy: { startedAt: 'desc' },
          },
        },
      });
    } catch (error) {
      if (this.isWorkflowStorageMissing(error)) {
        this.logger.warn(
          'Workflow automation storage missing; returning empty workflow list',
        );
        return [];
      }
      throw error;
    }
  }

  async create(actor: AuthenticatedUser, dto: CreateWorkflowDto) {
    const clientId = await this.assertWorkspaceMember(actor);
    const normalized = this.normalizeWorkflowShape(dto.nodes, dto.edges);
    try {
      return await this.prisma.workflowAutomation.create({
        data: {
          clientId,
          createdById: actor.userId,
          name: dto.name.trim(),
          description: dto.description?.trim(),
          status: dto.status ?? WorkflowAutomationStatus.DRAFT,
          triggerType: dto.triggerType,
          triggerConfig: (dto.triggerConfig ?? {}) as Prisma.InputJsonValue,
          sourcePrompt: dto.sourcePrompt?.trim(),
          nodes: normalized.nodes as Prisma.InputJsonValue,
          edges: normalized.edges as Prisma.InputJsonValue,
        },
      });
    } catch (error) {
      this.rethrowIfWorkflowStorageMissing(error);
      throw error;
    }
  }

  async update(
    actor: AuthenticatedUser,
    workflowId: string,
    dto: UpdateWorkflowDto,
  ) {
    const clientId = await this.assertWorkspaceMember(actor);
    try {
      await this.getWorkflowOrThrow(clientId, workflowId);
      const normalized =
        dto.nodes || dto.edges
          ? this.normalizeWorkflowShape(dto.nodes ?? [], dto.edges)
          : null;
      return await this.prisma.workflowAutomation.update({
        where: { id: workflowId },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description?.trim() || null }
            : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          ...(dto.triggerType !== undefined
            ? { triggerType: dto.triggerType }
            : {}),
          ...(dto.triggerConfig !== undefined
            ? {
                triggerConfig: dto.triggerConfig as Prisma.InputJsonValue,
              }
            : {}),
          ...(dto.sourcePrompt !== undefined
            ? { sourcePrompt: dto.sourcePrompt.trim() || null }
            : {}),
          ...(normalized
            ? {
                nodes: normalized.nodes as Prisma.InputJsonValue,
                edges: normalized.edges as Prisma.InputJsonValue,
              }
            : {}),
        },
      });
    } catch (error) {
      this.rethrowIfWorkflowStorageMissing(error);
      throw error;
    }
  }

  async archive(actor: AuthenticatedUser, workflowId: string) {
    const clientId = await this.assertWorkspaceMember(actor);
    try {
      await this.getWorkflowOrThrow(clientId, workflowId);
      return await this.prisma.workflowAutomation.update({
        where: { id: workflowId },
        data: { status: WorkflowAutomationStatus.ARCHIVED },
      });
    } catch (error) {
      this.rethrowIfWorkflowStorageMissing(error);
      throw error;
    }
  }

  async findOne(actor: AuthenticatedUser, workflowId: string) {
    const clientId = await this.assertWorkspaceMember(actor);
    try {
      const workflow = await this.prisma.workflowAutomation.findFirst({
        where: { id: workflowId, clientId },
        include: {
          createdBy: { select: { id: true, fullName: true, email: true } },
          runs: {
            orderBy: { startedAt: 'desc' },
            take: 20,
            include: {
              startedBy: { select: { id: true, fullName: true, email: true } },
            },
          },
        },
      });
      if (!workflow) throw new NotFoundException('Workflow not found');
      return workflow;
    } catch (error) {
      if (error instanceof NotFoundException) throw error;
      this.rethrowIfWorkflowStorageMissing(error);
      throw error;
    }
  }

  async getRuns(actor: AuthenticatedUser, workflowId: string, limit = 50) {
    const clientId = await this.assertWorkspaceMember(actor);
    try {
      await this.getWorkflowOrThrow(clientId, workflowId);
      return await this.prisma.workflowAutomationRun.findMany({
        where: { workflowId, clientId },
        orderBy: { startedAt: 'desc' },
        take: Math.min(limit, 200),
        include: {
          startedBy: { select: { id: true, fullName: true, email: true } },
        },
      });
    } catch (error) {
      this.rethrowIfWorkflowStorageMissing(error);
      throw error;
    }
  }

  async toggleStatus(actor: AuthenticatedUser, workflowId: string) {
    const clientId = await this.assertWorkspaceMember(actor);
    try {
      const workflow = await this.getWorkflowOrThrow(clientId, workflowId);
      const nextStatus =
        workflow.status === WorkflowAutomationStatus.ACTIVE
          ? WorkflowAutomationStatus.PAUSED
          : WorkflowAutomationStatus.ACTIVE;
      return await this.prisma.workflowAutomation.update({
        where: { id: workflowId },
        data: { status: nextStatus },
      });
    } catch (error) {
      this.rethrowIfWorkflowStorageMissing(error);
      throw error;
    }
  }

  async getStats(actor: AuthenticatedUser) {
    const clientId = await this.assertWorkspaceMember(actor);
    try {
      const [total, active, paused, draft, failed, recentRuns] = await Promise.all([
        this.prisma.workflowAutomation.count({ where: { clientId, status: { not: WorkflowAutomationStatus.ARCHIVED } } }),
        this.prisma.workflowAutomation.count({ where: { clientId, status: WorkflowAutomationStatus.ACTIVE } }),
        this.prisma.workflowAutomation.count({ where: { clientId, status: WorkflowAutomationStatus.PAUSED } }),
        this.prisma.workflowAutomation.count({ where: { clientId, status: WorkflowAutomationStatus.DRAFT } }),
        this.prisma.workflowAutomation.count({ where: { clientId, status: WorkflowAutomationStatus.FAILED } }),
        this.prisma.workflowAutomationRun.count({
          where: { clientId, startedAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } },
        }),
      ]);
      return { total, active, paused, draft, failed, runsLast7Days: recentRuns };
    } catch (error) {
      if (this.isWorkflowStorageMissing(error)) {
        return { total: 0, active: 0, paused: 0, draft: 0, failed: 0, runsLast7Days: 0 };
      }
      throw error;
    }
  }

  async generateDraftFromPrompt(
    actor: AuthenticatedUser,
    dto: GenerateWorkflowFromPromptDto,
  ) {
    const clientId = await this.assertWorkspaceMember(actor);

    // Try structured multi-action parser first (better trigger selection + conditions)
    const multiPlan = await this.interpretPromptWithAiMulti(dto.prompt);
    let aiDraft: DraftPayload | null = null;
    let conditions: ConditionItem[] | undefined;
    if (multiPlan && multiPlan.intentType === 'saved_automation') {
      aiDraft = this.multiPlanToDraft(multiPlan);
      conditions = multiPlan.conditions;
    } else {
      aiDraft = await this.generateDraftWithAi(dto.prompt, dto.triggerType);
    }

    const draft = aiDraft ?? this.heuristicDraftFromPrompt(dto.prompt, dto.triggerType);
    const draftSource: 'ai' | 'heuristic' = aiDraft ? 'ai' : 'heuristic';
    const normalized = this.normalizeWorkflowShape(draft.nodes, draft.edges);
    if (!dto.saveDraft) {
      return {
        saved: false,
        draftSource,
        conditions,
        draft: {
          ...draft,
          nodes: normalized.nodes,
          edges: normalized.edges,
        },
      };
    }
    try {
      const triggerConfigPayload: Record<string, unknown> = {};
      if (conditions?.length) {
        triggerConfigPayload.conditions = conditions;
      }
      const created = await this.prisma.workflowAutomation.create({
        data: {
          clientId,
          createdById: actor.userId,
          name: draft.name,
          description: draft.description,
          status: WorkflowAutomationStatus.DRAFT,
          triggerType: draft.triggerType,
          triggerConfig: triggerConfigPayload as Prisma.InputJsonValue,
          sourcePrompt: dto.prompt.trim(),
          nodes: normalized.nodes as Prisma.InputJsonValue,
          edges: normalized.edges as Prisma.InputJsonValue,
        },
      });
      return { saved: true, draftSource, workflow: created };
    } catch (error) {
      this.rethrowIfWorkflowStorageMissing(error);
      throw error;
    }
  }

  async runPrompt(actor: AuthenticatedUser, dto: RunWorkflowPromptDto) {
    const clientId = await this.assertWorkspaceMember(actor);
    const promptWithContext = this.augmentPromptWithWorksheetContext(dto.prompt, dto);

    // 1. Try the new AI multi-action parser first
    const aiMultiPlan = await this.interpretPromptWithAiMulti(promptWithContext);
    if (aiMultiPlan) {
      // Trigger-based: still run actions once on "Run now" so task/CRM/etc. are real — then offer save
      if (aiMultiPlan.intentType === 'saved_automation') {
        const draft = this.multiPlanToDraft(aiMultiPlan);
        if (dto.dryRun) {
          return {
            executed: false,
            requiresSaving: true,
            planSource: 'ai',
            automationType: 'saved_automation',
            plan: aiMultiPlan,
            draft,
            message:
              'Dry run: this flow will run when its trigger fires. Save and activate to enable it.',
          };
        }
        const execution =
          aiMultiPlan.actions.length > 0
            ? await this.executeMultiActionPlan(
                actor,
                clientId,
                aiMultiPlan,
                dto.prompt.trim(),
              )
            : null;
        return {
          executed: Boolean(execution?.executed),
          requiresSaving: true,
          planSource: 'ai',
          automationType: 'saved_automation',
          plan: aiMultiPlan,
          draft,
          ...(execution?.steps ? { steps: execution.steps } : {}),
          ...(execution?.partialSuccess !== undefined
            ? { partialSuccess: execution.partialSuccess }
            : {}),
          ...(execution?.allFailed !== undefined
            ? { allFailed: execution.allFailed }
            : {}),
          ...(execution?.allSkipped !== undefined
            ? { allSkipped: execution.allSkipped }
            : {}),
          ...(execution?.anyCompleted !== undefined
            ? { anyCompleted: execution.anyCompleted }
            : {}),
          ...(execution?.runId ? { runId: execution.runId } : {}),
          testRunSimulated: true,
          message: (() => {
            const st = execution?.steps;
            if (!st?.length) {
              return 'Review this trigger-based automation, then save and activate. No actions ran (none defined).';
            }
            const anyCompleted = st.some((s) => !s.error && !s.skipped);
            if (!anyCompleted) {
              return execution?.allSkipped
                ? 'Test run finished, but every step was skipped (for example missing client name or email). Adjust your prompt or workspace data, then try again.'
                : 'Review this trigger-based automation, then save and activate. No actions completed successfully (all skipped or failed).';
            }
            if (execution?.partialSuccess) {
              return 'Test run finished with some steps skipped or failed. Review the list below, then save and activate if the flow is correct.';
            }
            return 'Test run completed: actions ran once so you can verify results. Save and activate to run automatically when the trigger fires.';
          })(),
        };
      }
      // One-time: execute all actions in sequence
      if (dto.dryRun) {
        return { executed: false, planSource: 'ai', automationType: 'one_time_action', plan: aiMultiPlan };
      }
      return this.executeMultiActionPlan(actor, clientId, aiMultiPlan, dto.prompt.trim());
    }

    // 2. Fallback to legacy single-action heuristic path
    const aiPlan = await this.interpretPromptWithAi(promptWithContext);
    const heuristicPlan = this.heuristicPromptAction(dto.prompt);
    const mergedBeforeDto = this.mergeCreateTaskPlansFromAiAndHeuristic(aiPlan, heuristicPlan);
    const usedHeuristicMeetingOverAiTask =
      heuristicPlan?.intent === 'schedule_meeting' && aiPlan?.intent === 'create_task';
    const usedHeuristicChatOverAiTask =
      heuristicPlan?.intent === 'send_chat_message' &&
      aiPlan?.intent === 'create_task' &&
      this.wantsExplicitTeamChatPrompt(dto.prompt.trim());
    const rawPlan = usedHeuristicMeetingOverAiTask || usedHeuristicChatOverAiTask
      ? heuristicPlan
      : mergedBeforeDto ?? aiPlan ?? heuristicPlan ?? null;
    const plan = rawPlan ? this.mergeCreateTaskWorksheetContext(rawPlan, dto) : null;
    const planSource = usedHeuristicMeetingOverAiTask
      ? 'heuristic-over-ai'
      : usedHeuristicChatOverAiTask
        ? 'heuristic-chat-over-ai'
        : this.describePlanMergeSource(aiPlan, heuristicPlan, mergedBeforeDto);

    if (!plan) {
      throw new BadRequestException(
        'We could not match that to an action. Try: "Create a task in Q2 Delivery Board: review BAS", "Schedule a meeting with Jane tomorrow 2pm", or "When a client emails about payment, create a high-priority task". Use "Preview automation" for trigger-based rules.',
      );
    }
    if (dto.dryRun) {
      return { executed: false, planSource, plan };
    }

    let runId: string | null = null;
    try {
      const run = await this.prisma.workflowAutomationRun.create({
        data: {
          clientId,
          startedById: actor.userId,
          status: WorkflowRunStatus.RUNNING,
          triggerType: WorkflowTriggerType.MANUAL,
          sourcePrompt: dto.prompt.trim(),
          input: {
            prompt: dto.prompt.trim(),
            worksheetId: dto.worksheetId?.trim() ?? null,
            worksheetName: dto.worksheetName?.trim() ?? null,
          } as Prisma.InputJsonValue,
        },
      });
      runId = run.id;
    } catch (error) {
      if (this.isWorkflowStorageMissing(error)) {
        this.logger.warn('Workflow run table missing; executing prompt-run without persistence');
        const result = await this.executeActionPlan(actor, clientId, plan);
        return { executed: true, persisted: false, planSource, plan, result };
      }
      throw error;
    }

    try {
      const result = await this.executeActionPlan(actor, clientId, plan);
      if (runId) {
        await this.prisma.workflowAutomationRun.update({
          where: { id: runId },
          data: { status: WorkflowRunStatus.SUCCEEDED, output: result as Prisma.InputJsonValue, finishedAt: new Date() },
        });
      }
      return { executed: true, persisted: Boolean(runId), ...(runId ? { runId } : {}), planSource, plan, result };
    } catch (error) {
      if (runId) {
        await this.prisma.workflowAutomationRun.update({
          where: { id: runId },
          data: { status: WorkflowRunStatus.FAILED, errorMessage: error instanceof Error ? error.message : String(error), finishedAt: new Date() },
        });
      }
      throw error;
    }
  }

  async runSavedWorkflow(
    actor: AuthenticatedUser,
    workflowId: string,
    dto: RunWorkflowDto,
  ) {
    const clientId = await this.assertWorkspaceMember(actor);
    try {
      const workflow = await this.getWorkflowOrThrow(clientId, workflowId);
      return await this.executeWorkflowDefinition(actor, workflow, {
        triggerType: WorkflowTriggerType.MANUAL,
        input: dto.input ?? {},
        eventKey: 'manual.run',
      });
    } catch (error) {
      this.rethrowIfWorkflowStorageMissing(error);
      throw error;
    }
  }

  async handleTaskCreated(
    actor: AuthenticatedUser,
    task: {
      id: string;
      title: string;
      status: string;
      priority: string;
      worksheetId: string;
      worksheetName: string;
      assigneeIds?: string[];
    },
  ) {
    const clientId = actor.clientId;
    if (!clientId) return;
    let workflows: Awaited<
      ReturnType<typeof this.prisma.workflowAutomation.findMany>
    > | null = null;
    try {
      workflows = await this.prisma.workflowAutomation.findMany({
        where: {
          clientId,
          status: WorkflowAutomationStatus.ACTIVE,
          triggerType: WorkflowTriggerType.TASK_CREATED,
        },
      });
    } catch (error) {
      if (this.isWorkflowStorageMissing(error)) {
        this.logger.warn(
          'Workflow automation storage missing; skipping task-created automations',
        );
        return;
      }
      throw error;
    }
    for (const workflow of workflows) {
      void this.executeWorkflowDefinition(actor, workflow, {
        triggerType: WorkflowTriggerType.TASK_CREATED,
        eventKey: 'task.created',
        input: {
          task: {
            ...task,
            actorEmail: actor.email,
          },
        },
      });
    }
  }

  async handleTaskStatusChanged(
    actor: AuthenticatedUser,
    payload: {
      id: string;
      title: string;
      status: string;
      previousStatus: string;
      priority: string;
      worksheetId: string;
      worksheetName: string;
      assigneeIds?: string[];
    },
  ) {
    const clientId = actor.clientId;
    if (!clientId) return;
    let workflows: Awaited<
      ReturnType<typeof this.prisma.workflowAutomation.findMany>
    > | null = null;
    try {
      workflows = await this.prisma.workflowAutomation.findMany({
        where: {
          clientId,
          status: WorkflowAutomationStatus.ACTIVE,
          triggerType: WorkflowTriggerType.TASK_STATUS_CHANGED,
        },
      });
    } catch (error) {
      if (this.isWorkflowStorageMissing(error)) {
        this.logger.warn(
          'Workflow automation storage missing; skipping task-status automations',
        );
        return;
      }
      throw error;
    }
    for (const workflow of workflows) {
      void this.executeWorkflowDefinition(actor, workflow, {
        triggerType: WorkflowTriggerType.TASK_STATUS_CHANGED,
        eventKey: 'task.status_changed',
        input: {
          task: {
            ...payload,
            actorEmail: actor.email,
          },
        },
      });
    }
  }

  /**
   * Email sync: run ACTIVE automations with trigger EMAIL_RECEIVED (conditions e.g. keywords).
   */
  async handleEmailReceived(
    clientId: string,
    startedByUserId: string,
    email: {
      messageId: string;
      subject: string;
      snippet?: string | null;
      bodyText?: string | null;
      fromAddress: string;
      folder: string;
      crmEntityId?: string | null;
    },
  ) {
    const actor = await this.actorFromUserId(startedByUserId, clientId);
    if (!actor) {
      this.logger.warn(
        `handleEmailReceived: no actor for user ${startedByUserId} in client ${clientId}`,
      );
      return;
    }
    let workflows: Awaited<
      ReturnType<typeof this.prisma.workflowAutomation.findMany>
    > | null = null;
    try {
      workflows = await this.prisma.workflowAutomation.findMany({
        where: {
          clientId,
          status: WorkflowAutomationStatus.ACTIVE,
          triggerType: WorkflowTriggerType.EMAIL_RECEIVED,
        },
      });
    } catch (error) {
      if (this.isWorkflowStorageMissing(error)) return;
      throw error;
    }
    for (const workflow of workflows ?? []) {
      void this.executeWorkflowDefinition(actor, workflow, {
        triggerType: WorkflowTriggerType.EMAIL_RECEIVED,
        eventKey: 'email.received',
        input: { email },
      });
    }
  }

  async handleClientAdded(
    actor: AuthenticatedUser,
    client: {
      entityId: string;
      entityName: string;
      entityType: string;
      status: string;
    },
  ) {
    const clientId = actor.clientId;
    if (!clientId) return;
    let workflows: Awaited<
      ReturnType<typeof this.prisma.workflowAutomation.findMany>
    > | null = null;
    try {
      workflows = await this.prisma.workflowAutomation.findMany({
        where: {
          clientId,
          status: WorkflowAutomationStatus.ACTIVE,
          triggerType: WorkflowTriggerType.CLIENT_ADDED,
        },
      });
    } catch (error) {
      if (this.isWorkflowStorageMissing(error)) return;
      throw error;
    }
    for (const workflow of workflows ?? []) {
      void this.executeWorkflowDefinition(actor, workflow, {
        triggerType: WorkflowTriggerType.CLIENT_ADDED,
        eventKey: 'client.added',
        input: { client },
      });
    }
  }

  async handleClientStatusChanged(
    actor: AuthenticatedUser,
    client: {
      entityId: string;
      entityName: string;
      entityType: string;
      previousStatus: string;
      status: string;
    },
  ) {
    const clientId = actor.clientId;
    if (!clientId) return;
    let workflows: Awaited<
      ReturnType<typeof this.prisma.workflowAutomation.findMany>
    > | null = null;
    try {
      workflows = await this.prisma.workflowAutomation.findMany({
        where: {
          clientId,
          status: WorkflowAutomationStatus.ACTIVE,
          triggerType: WorkflowTriggerType.CLIENT_STATUS_CHANGED,
        },
      });
    } catch (error) {
      if (this.isWorkflowStorageMissing(error)) return;
      throw error;
    }
    for (const workflow of workflows ?? []) {
      void this.executeWorkflowDefinition(actor, workflow, {
        triggerType: WorkflowTriggerType.CLIENT_STATUS_CHANGED,
        eventKey: 'client.status_changed',
        input: { client },
      });
    }
  }

  /**
   * Team chat (REST or Socket.IO): MESSAGE_RECEIVED automations.
   */
  async dispatchChatMessageAutomation(
    clientId: string,
    userId: string,
    message: { id: string; roomKey: string; body: string },
  ) {
    const actor = await this.actorFromUserId(userId, clientId);
    if (!actor) return;
    void this.handleMessageReceived(actor, { ...message, userId });
  }

  async handleMessageReceived(
    actor: AuthenticatedUser,
    message: {
      id: string;
      roomKey: string;
      body: string;
      userId: string;
    },
  ) {
    const clientId = actor.clientId;
    if (!clientId) return;
    let workflows: Awaited<
      ReturnType<typeof this.prisma.workflowAutomation.findMany>
    > | null = null;
    try {
      workflows = await this.prisma.workflowAutomation.findMany({
        where: {
          clientId,
          status: WorkflowAutomationStatus.ACTIVE,
          triggerType: WorkflowTriggerType.MESSAGE_RECEIVED,
        },
      });
    } catch (error) {
      if (this.isWorkflowStorageMissing(error)) return;
      throw error;
    }
    for (const workflow of workflows ?? []) {
      void this.executeWorkflowDefinition(actor, workflow, {
        triggerType: WorkflowTriggerType.MESSAGE_RECEIVED,
        eventKey: 'chat.message',
        input: { message },
      });
    }
  }

  async handleCrmActivityCreated(
    actor: AuthenticatedUser,
    activity: {
      id: string;
      type: string;
      title: string;
      entityId: string;
      description?: string | null;
    },
  ) {
    const clientId = actor.clientId;
    if (!clientId) return;
    const runFor = async (triggerType: WorkflowTriggerType, eventKey: string) => {
      let workflows: Awaited<
        ReturnType<typeof this.prisma.workflowAutomation.findMany>
      > | null = null;
      try {
        workflows = await this.prisma.workflowAutomation.findMany({
          where: {
            clientId,
            status: WorkflowAutomationStatus.ACTIVE,
            triggerType,
          },
        });
      } catch (error) {
        if (this.isWorkflowStorageMissing(error)) return;
        throw error;
      }
      for (const workflow of workflows ?? []) {
        void this.executeWorkflowDefinition(actor, workflow, {
          triggerType,
          eventKey,
          input: { activity },
        });
      }
    };
    await runFor(WorkflowTriggerType.CRM_ACTIVITY, 'crm.activity_created');
    if (activity.type === 'NOTE') {
      await runFor(WorkflowTriggerType.NOTE_ADDED, 'crm.note_added');
    }
  }

  async handleReminderTriggered(
    clientId: string,
    userId: string,
    reminder: {
      reminderId: string;
      messageId?: string | null;
    },
  ) {
    const actor = await this.actorFromUserId(userId, clientId);
    if (!actor) return;
    let workflows: Awaited<
      ReturnType<typeof this.prisma.workflowAutomation.findMany>
    > | null = null;
    try {
      workflows = await this.prisma.workflowAutomation.findMany({
        where: {
          clientId,
          status: WorkflowAutomationStatus.ACTIVE,
          triggerType: WorkflowTriggerType.REMINDER_TRIGGERED,
        },
      });
    } catch (error) {
      if (this.isWorkflowStorageMissing(error)) return;
      throw error;
    }
    for (const workflow of workflows ?? []) {
      void this.executeWorkflowDefinition(actor, workflow, {
        triggerType: WorkflowTriggerType.REMINDER_TRIGGERED,
        eventKey: 'reminder.triggered',
        input: { reminder },
      });
    }
  }

  private async actorFromUserId(
    userId: string,
    clientId: string,
  ): Promise<AuthenticatedUser | null> {
    const u = await this.prisma.user.findFirst({
      where: { id: userId, clientId },
      select: {
        id: true,
        email: true,
        clientId: true,
        role: true,
        memberKind: true,
      },
    });
    if (!u?.clientId) return null;
    return {
      userId: u.id,
      email: u.email,
      clientId: u.clientId,
      role: u.role,
      memberKind: u.memberKind,
    };
  }

  private async executeWorkflowDefinition(
    actor: AuthenticatedUser,
    workflow: {
      id: string;
      clientId: string;
      name: string;
      triggerType: WorkflowTriggerType;
      triggerConfig?: Prisma.JsonValue | null;
      nodes: Prisma.JsonValue;
      edges: Prisma.JsonValue | null;
    },
    params: {
      triggerType: WorkflowTriggerType;
      input: Record<string, unknown>;
      eventKey?: string;
    },
  ) {
    const nodes = this.normalizeWorkflowShape(
      Array.isArray(workflow.nodes)
        ? (workflow.nodes as Record<string, unknown>[])
        : [],
      Array.isArray(workflow.edges)
        ? (workflow.edges as Record<string, unknown>[])
        : undefined,
    ).nodes;
    const run = await this.prisma.workflowAutomationRun.create({
      data: {
        workflowId: workflow.id,
        clientId: workflow.clientId,
        startedById: actor.userId,
        status: WorkflowRunStatus.RUNNING,
        triggerType: params.triggerType,
        eventKey: params.eventKey,
        input: params.input as Prisma.InputJsonValue,
      },
    });

    const cond = this.conditionEvaluator.evaluateAll(
      workflow.triggerConfig ?? null,
      params.triggerType,
      params.input,
    );
    if (!cond.pass) {
      await this.prisma.workflowAutomationRun.update({
        where: { id: run.id },
        data: {
          status: WorkflowRunStatus.SUCCEEDED,
          output: {
            skipped: true,
            reason: cond.reason,
          } as Prisma.InputJsonValue,
          finishedAt: new Date(),
        },
      });
      return { runId: run.id, outputs: {}, skipped: true as const };
    }

    const runtime: RuntimeContext = {
      triggerType: params.triggerType,
      trigger: params.input,
      outputs: {},
      workflowName: workflow.name,
      now: new Date().toISOString(),
    };

    try {
      for (const node of nodes) {
        if (node.type !== 'action' || !node.actionKey) continue;
        const result = await this.executeNode(
          actor,
          workflow.clientId,
          node,
          runtime,
        );
        runtime.outputs[node.id] = result;
      }
      await this.prisma.workflowAutomationRun.update({
        where: { id: run.id },
        data: {
          status: WorkflowRunStatus.SUCCEEDED,
          output: runtime.outputs as Prisma.InputJsonValue,
          finishedAt: new Date(),
        },
      });
      await this.prisma.workflowAutomation.update({
        where: { id: workflow.id },
        data: { lastRunAt: new Date() },
      });
      return {
        runId: run.id,
        outputs: runtime.outputs,
      };
    } catch (error) {
      await this.prisma.workflowAutomationRun.update({
        where: { id: run.id },
        data: {
          status: WorkflowRunStatus.FAILED,
          errorMessage: error instanceof Error ? error.message : String(error),
          finishedAt: new Date(),
        },
      });
      throw error;
    }
  }

  private async executeNode(
    actor: AuthenticatedUser,
    clientId: string,
    node: WorkflowNode,
    runtime: RuntimeContext,
  ) {
    const config = this.resolveRuntimeValue(
      node.config ?? {},
      runtime,
    ) as Record<string, unknown>;
    switch (node.actionKey) {
      case 'create_task':
        return this.actionCreateTask(actor, clientId, config);
      case 'create_contact':
        return this.actionCreateContact(actor, clientId, config);
      case 'create_client_record':
        return this.actionCreateClientRecord(actor, clientId, config);
      case 'add_crm_note':
      case 'create_crm_note':
        return this.actionAddCrmNote(actor, clientId, config);
      case 'create_entity':
        return this.actionCreateEntity(actor, clientId, config);
      case 'create_worksheet':
        return this.actionCreateWorksheet(actor, clientId, config);
      case 'send_chat_message':
        return this.actionSendChatMessage(actor, clientId, config);
      case 'send_email':
        return this.actionSendEmail(actor, clientId, config);
      case 'schedule_meeting':
        return this.actionScheduleMeeting(actor, clientId, config);
      default:
        throw new BadRequestException(
          `Unsupported workflow action: ${node.actionKey}`,
        );
    }
  }

  private async actionCreateTask(
    actor: AuthenticatedUser,
    clientId: string,
    config: Record<string, unknown>,
  ) {
    const crmNoteCfg = config.crmTimelineNote;
    const taskConfig = { ...config };
    delete taskConfig.crmTimelineNote;

    const title = this.asTrimmedString(taskConfig.title) || 'New task';
    const worksheetId = this.asTrimmedString(taskConfig.worksheetId);
    const worksheetName = this.asTrimmedString(taskConfig.worksheetName);
    const worksheet =
      worksheetId || worksheetName
        ? await this.resolveWorksheet(clientId, worksheetId, worksheetName)
        : await this.resolveDefaultWorksheet(clientId);
    const assigneeIds = await this.filterValidAssigneeIds(
      clientId,
      this.asStringArray(taskConfig.assignedToIds),
    );
    const dueDate = this.toDateOrNull(taskConfig.dueDate);
    const task = await this.prisma.$transaction(async (tx) => {
      const created = await tx.task.create({
        data: {
          title,
          description: this.asTrimmedString(taskConfig.description) || null,
          status: this.resolveTaskStatus(taskConfig.status),
          priority: this.resolveTaskPriority(taskConfig.priority),
          dueDate,
          startDate: this.toDateOrNull(taskConfig.startDate),
          endDate: this.toDateOrNull(taskConfig.endDate),
          assignedTo: assigneeIds[0] ?? null,
          assignedBy: assigneeIds.length ? actor.userId : null,
          worksheetId: worksheet.id,
          createdBy: actor.userId,
          clientId,
        },
      });
      if (assigneeIds.length) {
        await tx.taskAssignee.createMany({
          data: assigneeIds.map((userId) => ({
            taskId: created.id,
            userId,
          })),
        });
      }
      await tx.taskLog.create({
        data: {
          taskId: created.id,
          action: 'automation_create',
          performedBy: actor.userId,
          notes: 'Created by workflow automation',
          changes: {
            workflow: true,
            worksheetName: worksheet.name,
          } as Prisma.InputJsonValue,
        },
      });
      return created;
    });
    const base = {
      kind: 'task' as const,
      id: task.id,
      title: task.title,
      worksheetId: worksheet.id,
      worksheetName: worksheet.name,
    };
    if (
      crmNoteCfg &&
      typeof crmNoteCfg === 'object' &&
      !Array.isArray(crmNoteCfg)
    ) {
      const crmTimelineNote = await this.tryCreateCrmTimelineNote(
        actor,
        clientId,
        crmNoteCfg as Record<string, unknown>,
      );
      return { ...base, crmTimelineNote };
    }
    return base;
  }

  /**
   * True when the model (or user) passed a placeholder instead of a real CRM company/contact name.
   * Those hints are ignored so we can fall back to "exactly one active entity" when appropriate.
   */
  private isGenericCrmEntityNameHint(name: string): boolean {
    const n = name.toLowerCase().replace(/\s+/g, ' ').trim();
    if (!n) return true;
    const tests = [
      /^(the|a|an)\s+clients?$/,
      /^(the|a|an)\s+customers?$/,
      /^clients?$/,
      /^customers?$/,
      /^crm\s+clients?$/,
      /^(my|our|your|their)\s+clients?$/,
      /^unnamed\s+clients?$/,
      /^portal\s*360(\s+crm)?\s*clients?$/,
      /^portal\s*360$/,
      /^portal360\s*clients?$/,
      /^port\s*360\s*clients?$/,
    ];
    if (tests.some((re) => re.test(n))) return true;
    if (/^(the|a|an|my|our|your)\s+(portal\s*360\s*)?clients?$/.test(n))
      return true;
    return false;
  }

  /** Returns a usable name hint, or null when empty / generic — caller may disambiguate with workspace rules. */
  private normalizeCrmEntityNameHint(
    entityName: string | null | undefined,
  ): string | null {
    const t = this.asTrimmedString(entityName);
    if (!t) return null;
    if (this.isGenericCrmEntityNameHint(t)) return null;
    return t;
  }

  /**
   * Resolves CRM entity for a timeline NOTE: explicit id/name, else the only active entity in the workspace.
   */
  private async resolveCrmEntityForAutomation(
    clientId: string,
    entityId: string | null | undefined,
    entityName: string | null | undefined,
  ): Promise<{ id: string; entityName: string } | null> {
    const scope = { clientId, status: CrmEntityStatusV2.ACTIVE };
    const idT = entityId?.trim();
    if (idT) {
      const row = await this.prisma.crmEntityV2.findFirst({
        where: { ...scope, id: idT },
        select: { id: true, entityName: true },
      });
      return row;
    }

    const effectiveName = this.normalizeCrmEntityNameHint(entityName);

    if (effectiveName) {
      const exact = await this.prisma.crmEntityV2.findFirst({
        where: {
          ...scope,
          entityName: { equals: effectiveName, mode: 'insensitive' },
        },
        select: { id: true, entityName: true },
      });
      if (exact) return exact;

      if (effectiveName.length >= 3) {
        const fuzzy = await this.prisma.crmEntityV2.findMany({
          where: {
            ...scope,
            entityName: { contains: effectiveName, mode: 'insensitive' },
          },
          select: { id: true, entityName: true },
          take: 3,
        });
        if (fuzzy.length === 1) return fuzzy[0]!;
      }
      // A specific (non-generic) name was given but does not match uniquely — do not guess.
      return null;
    }

    const candidates = await this.prisma.crmEntityV2.findMany({
      where: scope,
      select: { id: true, entityName: true },
      orderBy: { updatedAt: 'desc' },
      take: 2,
    });
    if (candidates.length === 1) {
      return candidates[0]!;
    }
    return null;
  }

  private async tryCreateCrmTimelineNote(
    actor: AuthenticatedUser,
    clientId: string,
    note: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const title =
      this.asTrimmedString(note.title) || 'CRM note (automation)';
    const description =
      this.asTrimmedString(note.description) ??
      this.asTrimmedString(note.body) ??
      null;
    const entity = await this.resolveCrmEntityForAutomation(
      clientId,
      this.asTrimmedString(note.entityId),
      this.asTrimmedString(note.entityName),
    );
    if (!entity) {
      return {
        skipped: true,
        reason:
          'We could not attach this note to a CRM contact yet. Mention the company or person by name (for example: "for Acme Pty Ltd"), or keep a single active client in this workspace so Portal 360 can pick them automatically. Generic phrases like "the client" or "Portal 360 client" are not enough when several clients exist.',
      };
    }
    const row = await this.prisma.crmActivityV2.create({
      data: {
        clientId,
        entityId: entity.id,
        type: CrmActivityTypeV2.NOTE,
        title,
        description,
        createdById: actor.userId,
        status: CrmActivityStatusV2.OPEN,
      },
      select: { id: true, title: true, entityId: true },
    });
    return {
      created: true,
      id: row.id,
      title: row.title,
      entityId: row.entityId,
      entityName: entity.entityName,
    };
  }

  private async actionAddCrmNote(
    actor: AuthenticatedUser,
    clientId: string,
    config: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return this.tryCreateCrmTimelineNote(actor, clientId, config);
  }

  private async actionCreateEntity(
    actor: AuthenticatedUser,
    clientId: string,
    config: Record<string, unknown>,
  ) {
    const entityName = this.asTrimmedString(config.entityName);
    if (!entityName) {
      throw new BadRequestException('Entity name is required');
    }
    const existing = await this.prisma.crmEntityV2.findFirst({
      where: {
        clientId,
        entityName: { equals: entityName, mode: 'insensitive' },
      },
      select: { id: true, entityName: true },
    });
    if (existing) {
      return {
        kind: 'entity',
        id: existing.id,
        entityName: existing.entityName,
        existing: true,
      };
    }
    await this.planLimits.assertCanCreateEntity(clientId);
    const created = await this.prisma.crmEntityV2.create({
      data: {
        clientId,
        createdById: actor.userId,
        entityName,
        entityType: this.resolveEntityType(config.entityType),
        companyCategory:
          this.asTrimmedString(config.companyCategory) || 'General',
        email: this.asTrimmedString(config.email) || null,
        phone: this.asTrimmedString(config.phone) || null,
        description: this.asTrimmedString(config.description) || null,
        status: this.resolveEntityStatus(config.status),
      },
      select: {
        id: true,
        entityName: true,
        entityType: true,
        status: true,
      },
    });
    return { kind: 'entity', ...created };
  }

  private splitContactName(config: Record<string, unknown>): {
    firstName: string;
    lastName: string;
  } {
    const firstName = this.asTrimmedString(config.firstName);
    const lastName = this.asTrimmedString(config.lastName);
    if (firstName && lastName) return { firstName, lastName };

    const fullName =
      this.asTrimmedString(config.fullName) ||
      this.asTrimmedString(config.name) ||
      '';
    const parts = fullName.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return {
        firstName: parts.slice(0, -1).join(' '),
        lastName: parts[parts.length - 1]!,
      };
    }
    return {
      firstName: firstName || parts[0] || 'New',
      lastName: lastName || 'Contact',
    };
  }

  private async actionCreateContact(
    actor: AuthenticatedUser,
    clientId: string,
    config: Record<string, unknown>,
  ) {
    const { firstName, lastName } = this.splitContactName(config);
    const email = this.asTrimmedString(config.email);
    const phone =
      this.asTrimmedString(config.phone) ||
      this.asTrimmedString(config.mobile) ||
      'Not provided';
    const entity = await this.resolveCrmEntityForAutomation(
      clientId,
      this.asTrimmedString(config.entityId),
      this.asTrimmedString(config.entityName) ||
        this.asTrimmedString(config.clientName),
    );

    if (email) {
      const existing = await this.prisma.crmContactV2.findFirst({
        where: { clientId, email: { equals: email, mode: 'insensitive' } },
        select: { id: true, firstName: true, lastName: true, email: true },
      });
      if (existing) {
        return { kind: 'contact', ...existing, existing: true };
      }
    }

    const created = await this.prisma.crmContactV2.create({
      data: {
        clientId,
        entityId: entity?.id ?? null,
        firstName,
        lastName,
        email:
          email ||
          `${Date.now()}-${Math.random().toString(36).slice(2, 8)}@automation.local`,
        phone,
        role: this.asTrimmedString(config.role) || null,
        title: this.asTrimmedString(config.title) || null,
        notes: this.asTrimmedString(config.notes) || null,
        contactStatus: this.asTrimmedString(config.status) || 'Active',
        createdById: actor.userId,
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        entityId: true,
      },
    });

    const clientRecordId = this.asTrimmedString(config.clientRecordId);
    if (clientRecordId) {
      const record = await this.prisma.crmClientRecordV2.findFirst({
        where: { id: clientRecordId, clientId },
        select: { id: true },
      });
      if (record) {
        await this.prisma.crmClientRecordContactLinkV2.upsert({
          where: {
            recordId_contactId: {
              recordId: record.id,
              contactId: created.id,
            },
          },
          create: {
            clientId,
            recordId: record.id,
            contactId: created.id,
            allowedEntityIds: entity?.id ? [entity.id] : [],
          },
          update: {
            allowedEntityIds: entity?.id ? [entity.id] : [],
          },
        });
      }
    }

    return {
      kind: 'contact',
      ...created,
      entityName: entity?.entityName ?? null,
    };
  }

  private async actionCreateClientRecord(
    actor: AuthenticatedUser,
    clientId: string,
    config: Record<string, unknown>,
  ) {
    const clientName =
      this.asTrimmedString(config.clientName) ||
      this.asTrimmedString(config.name);
    if (!clientName) {
      throw new BadRequestException('Client name is required');
    }

    const existing = await this.prisma.crmClientRecordV2.findFirst({
      where: {
        clientId,
        clientName: { equals: clientName, mode: 'insensitive' },
      },
      select: { id: true, clientName: true, clientStatus: true },
    });
    if (existing) {
      return { kind: 'client_record', ...existing, existing: true };
    }

    const entity = await this.resolveCrmEntityForAutomation(
      clientId,
      this.asTrimmedString(config.primaryEntityId),
      this.asTrimmedString(config.primaryEntityName) ||
        this.asTrimmedString(config.entityName),
    );

    const record = await this.prisma.crmClientRecordV2.create({
      data: {
        clientId,
        clientName,
        clientType:
          this.asTrimmedString(config.clientType) ||
          this.asTrimmedString(config.type) ||
          'Local Business Group',
        clientStatus:
          this.asTrimmedString(config.clientStatus) ||
          this.asTrimmedString(config.status) ||
          'ACTIVE',
        clientTier: this.asTrimmedString(config.clientTier) || null,
        industry: this.asTrimmedString(config.industry) || null,
        primaryEntityId: entity?.id ?? null,
        profile: {
          source: 'workflow_automation',
          ...(this.asTrimmedString(config.notes)
            ? { notes: this.asTrimmedString(config.notes) }
            : {}),
        } as Prisma.InputJsonValue,
        createdById: actor.userId,
      },
      select: {
        id: true,
        clientName: true,
        clientType: true,
        clientStatus: true,
        primaryEntityId: true,
      },
    });

    if (entity) {
      await this.prisma.crmClientRecordEntityLinkV2.upsert({
        where: {
          recordId_entityId: {
            recordId: record.id,
            entityId: entity.id,
          },
        },
        create: { clientId, recordId: record.id, entityId: entity.id },
        update: {},
      });
    }

    return {
      kind: 'client_record',
      ...record,
      primaryEntityName: entity?.entityName ?? null,
    };
  }

  private async actionCreateWorksheet(
    actor: AuthenticatedUser,
    clientId: string,
    config: Record<string, unknown>,
  ) {
    const name = this.asTrimmedString(config.name);
    if (!name) {
      throw new BadRequestException('Worksheet name is required');
    }
    const existing = await this.prisma.worksheet.findFirst({
      where: {
        clientId,
        isDeleted: false,
        name: { equals: name, mode: 'insensitive' },
      },
      select: { id: true, name: true },
    });
    if (existing) {
      return { kind: 'worksheet', ...existing, existing: true };
    }
    const created = await this.prisma.worksheet.create({
      data: {
        name,
        description: this.asTrimmedString(config.description) || null,
        clientId,
        createdBy: actor.userId,
      },
      select: { id: true, name: true },
    });
    return { kind: 'worksheet', ...created };
  }

  private async actionSendChatMessage(
    actor: AuthenticatedUser,
    clientId: string,
    config: Record<string, unknown>,
  ) {
    const body = this.asTrimmedString(config.body);
    if (!body) {
      throw new BadRequestException('Chat body is required');
    }
    const roomKey = this.asTrimmedString(config.roomKey) || 'general';
    const row = await this.chatService.postFromSocket(
      clientId,
      actor.userId,
      body,
      roomKey,
    );
    return { kind: 'chat_message', id: row.id, roomKey };
  }

  private async actionSendEmail(
    actor: AuthenticatedUser,
    clientId: string,
    config: Record<string, unknown>,
  ) {
    const to = this.asTrimmedString(config.to);
    const subject = this.asTrimmedString(config.subject);
    const bodyText = this.asTrimmedString(config.bodyText);
    const bodyHtml = this.asTrimmedString(config.bodyHtml);
    if (!to || !subject || (!bodyText && !bodyHtml)) {
      throw new BadRequestException(
        'Email action requires to, subject, and bodyText/bodyHtml',
      );
    }
    const provider =
      this.resolveEmailProvider(config.provider) ??
      (await this.pickAvailableEmailProvider(clientId));
    if (!provider) {
      throw new BadRequestException(
        'No Gmail or Outlook mailbox is connected for this workspace',
      );
    }
    await this.emailSendService.send(actor, {
      provider,
      to,
      subject,
      bodyText: bodyText || undefined,
      bodyHtml: bodyHtml || undefined,
    });
    return { kind: 'email', provider, to, subject };
  }

  private async actionScheduleMeeting(
    actor: AuthenticatedUser,
    clientId: string,
    config: Record<string, unknown>,
  ) {
    const meetingTitle =
      this.asTrimmedString(config.meetingTitle) ||
      this.asTrimmedString(config.title) ||
      'Client meeting';
    const dt =
      this.toDateOrNull(config.dateTime) ||
      this.toDateOrNull(config.dateTimeIso) ||
      this.toDateOrNull(config.start);
    if (!dt) {
      throw new BadRequestException(
        'Say when the meeting should be (for example "tomorrow 3pm", "next Monday 10am", or a clear date and time).',
      );
    }
    const clientName = this.asTrimmedString(config.clientName);
    const extraNotes = this.asTrimmedString(config.notes);
    const notes = [clientName ? `Client: ${clientName}` : null, extraNotes]
      .filter(Boolean)
      .join('\n')
      .trim();
    const row = await this.meetingsService.createMeeting({
      clientId,
      meetingTitle,
      dateTime: dt,
      notes: notes.length ? notes : undefined,
    });
    return {
      kind: 'meeting',
      id: row.id,
      meetingTitle: row.meetingTitle,
      dateTime: row.dateTime.toISOString(),
      createdByUserId: actor.userId,
    };
  }

  private async executeActionPlan(
    actor: AuthenticatedUser,
    clientId: string,
    plan: PromptActionPlan,
  ) {
    switch (plan.intent) {
      case 'create_task':
        return this.executeCreateTaskPlan(actor, clientId, plan.parameters);
      case 'create_contact':
        return this.actionCreateContact(actor, clientId, plan.parameters);
      case 'create_client_record':
        return this.actionCreateClientRecord(actor, clientId, plan.parameters);
      case 'create_entity':
        return this.actionCreateEntity(actor, clientId, plan.parameters);
      case 'create_worksheet':
        return this.actionCreateWorksheet(actor, clientId, plan.parameters);
      case 'send_chat_message':
        return this.actionSendChatMessage(actor, clientId, plan.parameters);
      case 'send_email':
        return this.actionSendEmail(actor, clientId, plan.parameters);
      case 'schedule_meeting':
        return this.actionScheduleMeeting(actor, clientId, plan.parameters);
      default:
        throw new BadRequestException('Unsupported prompt action');
    }
  }

  private augmentPromptWithWorksheetContext(
    prompt: string,
    dto: RunWorkflowPromptDto,
  ): string {
    const wid = dto.worksheetId?.trim();
    const wname = dto.worksheetName?.trim();
    if (!wid && !wname) return prompt.trim();
    return [
      prompt.trim(),
      '',
      '[Automation target worksheet]',
      wid ? `worksheetId: ${wid}` : null,
      wname ? `worksheetName: ${wname}` : null,
      'When the user refers to "this sheet", "this worksheet", or "is sheet", create tasks in this worksheet only.',
    ]
      .filter(Boolean)
      .join('\n');
  }

  private mergeCreateTaskWorksheetContext(
    plan: PromptActionPlan,
    dto: RunWorkflowPromptDto,
  ): PromptActionPlan {
    if (plan.intent !== 'create_task') return plan;
    const wid = dto.worksheetId?.trim();
    const wname = dto.worksheetName?.trim();
    if (!wid && !wname) return plan;
    const prev = plan.parameters as Record<string, unknown>;
    const next: Record<string, unknown> = { ...prev };
    if (wid && !this.asTrimmedString(next.worksheetId)) {
      next.worksheetId = wid;
    }
    if (wname && !this.asTrimmedString(next.worksheetName)) {
      next.worksheetName = wname;
    }
    if (wid || wname) {
      next.useDefaultWorksheet = false;
    }
    return { ...plan, parameters: next };
  }

  /**
   * When AI returns create_task without worksheet/count, reuse heuristic parses from the raw prompt (Urdu/Hinglish friendly).
   */
  private mergeCreateTaskPlansFromAiAndHeuristic(
    aiPlan: PromptActionPlan | null,
    heuristicPlan: PromptActionPlan | null,
  ): PromptActionPlan | null {
    /** Prefer AI for non-task intents so a heuristic "create task" never overrides meetings, email, etc. */
    if (!aiPlan?.intent) {
      return heuristicPlan ?? null;
    }
    if (aiPlan.intent !== 'create_task') {
      return aiPlan;
    }
    const hOk = heuristicPlan?.intent === 'create_task' ? heuristicPlan : null;
    if (!hOk || !heuristicPlan?.parameters || !aiPlan.parameters) {
      return aiPlan;
    }
    const mergedParams: Record<string, unknown> = {
      ...(aiPlan.parameters as Record<string, unknown>),
    };
    const h = heuristicPlan.parameters as Record<string, unknown>;
    const pickIfEmpty = (
      source: Record<string, unknown>,
      key: string,
    ): void => {
      const current = mergedParams[key];
      const cand = source[key];
      if (
        (current === undefined ||
          current === null ||
          current === '' ||
          (key === 'count' &&
            typeof current === 'number' &&
            current <= 1)) &&
        cand !== undefined &&
        cand !== null
      ) {
        mergedParams[key] = cand;
      }
    };

    pickIfEmpty(h, 'worksheetId');
    pickIfEmpty(h, 'worksheetName');

    /* Prefer explicit batch count when user wrote "10 tasks" but AI emitted count 1 */
    const hCountRaw = this.resolveTaskBatchCount(h.count);
    const aiCountRaw = this.resolveTaskBatchCount(mergedParams.count);
    if (hCountRaw > aiCountRaw) {
      mergedParams.count = h.count;
    } else if (!mergedParams.count && h.count) {
      mergedParams.count = h.count;
    }

    pickIfEmpty(h, 'blankRequested');
    pickIfEmpty(h, 'dueDate');
    pickIfEmpty(h, 'priority');
    pickIfEmpty(h, 'description');
    if (
      (!mergedParams.crmTimelineNote ||
        typeof mergedParams.crmTimelineNote !== 'object') &&
      h.crmTimelineNote &&
      typeof h.crmTimelineNote === 'object'
    ) {
      mergedParams.crmTimelineNote = h.crmTimelineNote;
    }

    /* Title fallback when AI left generic ("New task") but heuristic inferred blank batch */
    const aiTitle = this.asTrimmedString(mergedParams.title);
    const hTitle = this.asTrimmedString(h.title);
    if (
      (!aiTitle ||
        /^new\s*task$/i.test(aiTitle) ||
        /^task$/i.test(aiTitle)) &&
      hTitle
    ) {
      mergedParams.title = hTitle;
    }

    pickIfEmpty(h, 'useDefaultWorksheet');

    return {
      intent: 'create_task',
      summary: aiPlan.summary || heuristicPlan.summary,
      parameters: mergedParams,
    };
  }

  private describePlanMergeSource(
    aiPlan: PromptActionPlan | null,
    heuristicPlan: PromptActionPlan | null,
    mergedPlan: PromptActionPlan | null,
  ): string {
    if (!mergedPlan) return 'unknown';
    if (!aiPlan) return heuristicPlan ? 'heuristic' : 'unknown';
    if (!heuristicPlan) return 'ai';
    if (aiPlan.intent !== 'create_task') return 'ai';
    if (
      aiPlan.intent === 'create_task' &&
      heuristicPlan.intent === 'create_task' &&
      mergedPlan.intent === 'create_task'
    ) {
      return 'ai-heuristic-merge';
    }
    return 'ai';
  }

  /**
   * Picks worksheet name phrases like "in Saddnat sheet", "Saddnat sheet", Urdu/Hinglish variants.
   */
  private extractWorksheetHintFromPrompt(normalizedPrompt: string): string | null {
    const sanitized = normalizedPrompt.trim();

    const polish = (fragment: string | undefined): string | null => {
      if (!fragment?.trim()) return null;
      const stripped = this.stripLeadingTaskNoise(fragment);
      const cand = this.sanitizeSheetNameCandidate(stripped);
      if (!cand) return null;
      const low = cand.toLowerCase();
      if (this.isGarbageSheetPlaceholder(low)) return null;
      const firstTok = cand.split(/\s+/)[0] ?? '';
      if (/^\d+$/.test(firstTok)) return null;
      return cand;
    };

    const inOn = sanitized.match(
      /(?:in|on|inside|ke\s+andar|andar)\s+(.+?)\s+(?:worksheet|sheet|board)\b/i,
    )?.[1];
    const fromInOn = polish(inOn);
    if (fromInOn) return fromInOn;

    const worksheetNamed = sanitized.match(
      /(?:sheet|worksheet)\s+(?:called|named|naam\s+hai)\s+[""'](.+?)[""']|(?:sheet|worksheet)\s+(?:called|named|naam\s+hai)\s+(.+?)(?:\.|$|,)/i,
    );
    const fromNamed =
      worksheetNamed?.[1]?.trim() ?? worksheetNamed?.[2]?.trim();
    const namedPolished = polish(fromNamed);
    if (namedPolished) return namedPolished;

    const meBefore = sanitized.match(
      /\b([\w'-]+(?:\s+[\w'-]+)?)\s+(?:worksheet|sheet|board)\s+(?:me|mein|mai|main|par|pe)\b/iu,
    )?.[1];
    const mePolished = polish(meBefore);
    if (mePolished) return mePolished;

    let lastPick: string | null = null;
    const trailingRe =
      /\b([\w'-]+(?:\s+[\w'-]+)?)\s+(?:worksheet|sheet|board)(?:\s|$|,|[.!?])/giu;
    for (const m of sanitized.matchAll(trailingRe)) {
      const picked = polish(m[1]);
      if (picked) lastPick = picked;
    }
    return lastPick;
  }

  /** Drops a mistaken leading "tasks …" when the regex grabs too much. */
  private stripLeadingTaskNoise(phrase: string): string {
    const parts = phrase.trim().split(/\s+/).filter(Boolean);
    while (parts.length > 1 && /^(tasks?)$/i.test(parts[0] ?? '')) {
      parts.shift();
    }
    return parts.join(' ');
  }

  /** Rejects "task/tasks/blank…" captured by accident */
  private isGarbageSheetPlaceholder(lower: string): boolean {
    return /^(the|a|an|tasks?|task|sheet|worksheet|board|blank|empty|khali)$/i.test(
      lower.trim(),
    );
  }

  private sanitizeSheetNameCandidate(fragment: string): string | null {
    const trimmed = fragment.replace(/^[\s"'""'-]+/, '').replace(/[\s"'""]+$/, '').trim();
    if (!trimmed.length) return null;
    return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  }

  private async executeCreateTaskPlan(
    actor: AuthenticatedUser,
    clientId: string,
    parameters: Record<string, unknown>,
  ) {
    const count = this.resolveTaskBatchCount(parameters.count);
    const blankRequested = parameters.blankRequested === true;
    const baseTitle =
      this.asTrimmedString(parameters.title) ||
      (blankRequested ? 'Blank task' : 'New task');
    if (count <= 1) {
      return this.actionCreateTask(actor, clientId, {
        ...parameters,
        title: baseTitle,
      });
    }
    const items: Awaited<ReturnType<typeof this.actionCreateTask>>[] = [];
    for (let index = 0; index < count; index += 1) {
      const sliceParams: Record<string, unknown> = {
        ...parameters,
        title: `${baseTitle} ${index + 1}`,
      };
      if (index > 0) delete sliceParams.crmTimelineNote;
      const created = await this.actionCreateTask(actor, clientId, sliceParams);
      items.push(created);
    }
    return {
      kind: 'task_batch',
      count,
      items,
    };
  }

  private async interpretPromptWithAi(
    prompt: string,
  ): Promise<PromptActionPlan | null> {
    if (!this.azureOpenAi.isConfigured()) return null;
    try {
      const raw = await this.azureOpenAi.chat({
        temperature: 0.1,
        maxTokens: 900,
        messages: [
          {
            role: 'system',
            content: [
              'Convert the user request into exactly ONE executable Portal360 action for "Run now".',
              'Silently normalize the text (typos, shorthand) but output only valid JSON as specified.',
              'Allowed intents: create_task, create_contact, create_client_record, create_entity, create_worksheet, send_chat_message, send_email, schedule_meeting.',
              'If the user asks for a task plus a CRM timeline note in one request, use intent create_task and include parameters.crmTimelineNote as an object: { title, description, entityName? } (entityName when a client/company is named). Still one intent; the server creates the task then the CRM NOTE.',
              'crmTimelineNote.entityName must be a real CRM company or contact name from the user text (e.g. "Acme Pty Ltd"). Do not use placeholders like "the client", "a client", or "Portal 360 client" — omit entityName when no specific named client is given.',
              'If the user describes other multi-step flows without a clear combined pattern, pick the single best immediate action (create_task, create_contact, create_client_record, send_email, schedule_meeting, or send_chat_message).',
              'Use schedule_meeting for: set/book/schedule a meeting, call, appointment, or "meet with [name]" including "next Monday" style dates.',
              'For schedule_meeting: parameters.meetingTitle (short), parameters.dateTime ISO-8601 (infer next occurrence for weekday names), parameters.clientName when a person is named, optional parameters.notes for agenda/CRM context.',
              'Use send_email only when the user gave a recipient email or clear mailto-style intent with enough to send now; otherwise prefer create_task to track the work.',
              'send_chat_message parameters: { body: text to post, roomKey?: optional channel key default general }. This executes Portal 360\'s in-app workspace chat — the same chat feature in the product. Use it when the user asks to send/post a message or chat WITHOUT asking for email — phrases like "send a message", "chat pe likho", "platform message", "team chat", "notify in chat" map here.',
              'Do NOT use send_chat_message when the user clearly wants an external email (give send_email) or a CRM timeline note on a named client (use create_task with crmTimelineNote or add_crm_note when appropriate).',
              'For create_task: parameters.title (required, concise, max ~120 chars), optional parameters.description (longer context), optional parameters.priority one of LOW, MEDIUM, HIGH, URGENT (use HIGH or URGENT for high priority / urgent / ASAP), optional parameters.dueDate ISO string, parameters.useDefaultWorksheet true when no sheet is named, optional parameters.worksheetName / worksheetId, optional parameters.crmTimelineNote { title, description, entityName? } when the user also wants a CRM timeline note.',
              'For create_contact: parameters.fullName or firstName/lastName, optional email, phone, role, entityName/clientName. Use when the user asks to add a person/contact/director/owner.',
              'For create_client_record: parameters.clientName, optional clientType, industry, clientTier, primaryEntityName. Use when the user asks to add/create a client group/client record.',
              'Use polished professional English in summary, title, description, and any note text suitable for an accounting/tax practice (Portal 360).',
              'Payment, invoice, billing, overdue, approval, onboarding, or "when X happens" style requests: use create_task with a specific title and description capturing the rule; set priority HIGH or URGENT when the user asks.',
              '"Every Friday / daily at 6 PM" schedules are not executed here—use create_task titled as a recurring reminder to configure in automation, useDefaultWorksheet true.',
              'Return strict JSON only: {"intent":"...","summary":"one short sentence","parameters":{...}}.',
              'If the prompt includes [Automation target worksheet], set parameters.worksheetId and/or parameters.worksheetName from that block for create_task.',
              'Do not use create_task for calendar meetings when schedule_meeting fits.',
              'Treat misspellings of "schedule" (schule, shedule, schecule, etc.) as schedule for meetings.',
              'If the user asks to meet with all clients or every client, use schedule_meeting with parameters.clientName like "All clients" and a sensible meetingTitle.',
            ].join(' '),
          },
          {
            role: 'user',
            content: prompt.trim(),
          },
        ],
      });
      const parsed = this.parseJson<Record<string, unknown>>(raw);
      return this.normalizePromptPlan(parsed as PromptActionPlan);
    } catch (error) {
      this.logger.warn(
        `AI prompt interpretation failed, falling back to heuristic: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return null;
    }
  }

  private readonly allowedPromptIntents = new Set<PromptActionPlan['intent']>([
    'create_task',
    'create_contact',
    'create_client_record',
    'create_entity',
    'create_worksheet',
    'send_chat_message',
    'send_email',
    'schedule_meeting',
  ]);

  /** Drops malformed AI JSON so we can fall back to heuristics safely. */
  private normalizePromptPlan(
    raw: PromptActionPlan | Record<string, unknown> | null,
  ): PromptActionPlan | null {
    if (!raw || typeof raw !== 'object') return null;
    const intent = (raw as { intent?: unknown }).intent;
    if (typeof intent !== 'string' || !this.allowedPromptIntents.has(intent as PromptActionPlan['intent'])) {
      return null;
    }
    const summary =
      typeof (raw as { summary?: unknown }).summary === 'string'
        ? (raw as { summary: string }).summary
        : '';
    const parameters =
      (raw as { parameters?: unknown }).parameters &&
      typeof (raw as { parameters?: unknown }).parameters === 'object'
        ? ((raw as { parameters: Record<string, unknown> }).parameters ?? {})
        : {};
    return {
      intent: intent as PromptActionPlan['intent'],
      summary,
      parameters,
    };
  }

  private async interpretPromptWithAiMulti(
    prompt: string,
  ): Promise<MultiActionPlan | null> {
    if (!this.azureOpenAi.isConfigured()) return null;
    const allTriggers = Object.values(WorkflowTriggerType).join(', ');
    try {
      const raw = await this.azureOpenAi.chat({
        temperature: 0.1,
        maxTokens: 1800,
        messages: [
          {
            role: 'system',
            content: [
              'You are a Portal360 workflow automation parser.',
              'Parse the user request and return a structured automation plan as strict JSON.',
              '',
              'INTENT TYPES:',
              '- "saved_automation": trigger-based flows using "when", "whenever", "if X happens", "every Friday", scheduled/recurring patterns. These must be SAVED and activated, not run immediately.',
              '- "one_time_action": immediate actions to execute right now: "create task", "schedule meeting", "send message", "set up meeting with John".',
              '',
              'TRIGGER TYPES (use for saved_automation):',
              allTriggers,
              '',
              'ACTION TYPES:',
              'create_task: {title, description?, priority: HIGH|MEDIUM|LOW|URGENT, worksheetName?, dueDate?}',
              'add_crm_note: {title, description, entityName?}',
              'create_contact: {fullName, firstName?, lastName?, email?, phone?, role?, entityName?}',
              'create_client_record: {clientName, clientType?, industry?, clientTier?, primaryEntityName?}',
              'send_chat_message: {body, roomKey?} — THIS IS PORTAL 360\'S IN-APP TEAM CHAT (workspace channels; default roomKey "general"). When the user says "send a message", "post in chat", "chat pe message", "platform chat", "team chat", or "message bhejo" WITHOUT giving an email address, they usually mean THIS action — put the actual words they want posted in body.',
              'send_email: {to, subject, bodyText} — external email only when the user gives an address or explicit "email / mail to …@…".',
              'schedule_meeting: {meetingTitle, dateTime, clientName?, notes?}',
              'create_entity: {entityName, entityType?, email?, phone?}',
              'create_worksheet: {name, description?}',
              '',
              'RULES:',
              '- For saved_automation: include trigger (required), conditions (optional), and ALL action steps',
              '- For one_time_action: no trigger needed, include ALL actions to execute NOW in sequence',
              '- Prefer one_time_action when the user wants immediate results from the automation screen (create task + CRM note now), even if they say "when a client emails…" — they are testing the workflow once.',
              '- Use saved_automation only for clearly deferred / recurring flows: "every Friday", "daily at 6pm", "whenever an email arrives" with NO implied "do it now" test.',
              '- ALWAYS include every step the user mentions as a separate action item',
              '- Three different tools: (1) send_chat_message = portal\'s built-in chat feed for staff/team — use when they want a chat post; (2) send_email = someone\'s email inbox — needs To address; (3) add_crm_note = CRM timeline on a client record — needs entityName when multiple clients exist.',
              '- If they want to "notify the team" or "post a message" without naming email or CRM record, use send_chat_message.',
              '- If they explicitly want email to a client (or give user@domain), use send_email. If they want a CRM timeline entry for "Acme Ltd", use add_crm_note with entityName.',
              '- requiresConfirmation: true always for saved_automation, true for one_time_action with 2+ actions',
              '- Write plan title, description, every action label, and all human-readable config strings (task titles, CRM note text, meeting notes, email subject/body, chat body) in polished professional English suitable for an accounting/tax firm (Portal 360). No slang; clear and client-ready where applicable.',
              '',
              'Return ONLY this JSON (no markdown, no explanation):',
              '{"intentType":"one_time_action","title":"short title","description":"what this does","trigger":{"type":"TRIGGER_TYPE","label":"human readable"},"conditions":[{"type":"email_contains_keywords","label":"Email contains payment or invoice","config":{"keywords":["payment","invoice"]}}],"actions":[{"type":"create_task","label":"Create high priority task","config":{"title":"Review payment email","priority":"HIGH"}},{"type":"add_crm_note","label":"Add CRM timeline note","config":{"title":"Payment email received","description":"Client sent payment-related email"}}],"requiresConfirmation":true}',
            ].join('\n'),
          },
          {
            role: 'user',
            content: prompt.trim(),
          },
        ],
      });
      const parsed = this.parseMultiActionPlan(raw);
      if (!parsed) return null;
      const polished = await this.polishMultiActionPlanCopy(parsed, prompt.trim());
      return this.ensureTeamChatActionFromPrompt(prompt.trim(), polished);
    } catch (error) {
      this.logger.warn(
        `AI multi-action parse failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  private parseMultiActionPlan(raw: string): MultiActionPlan | null {
    const parsed = this.parseJson<Record<string, unknown>>(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const intentType = parsed.intentType;
    if (intentType !== 'one_time_action' && intentType !== 'saved_automation') return null;
    const title = typeof parsed.title === 'string' ? parsed.title.trim() : '';
    const description = typeof parsed.description === 'string' ? parsed.description.trim() : '';
    const triggerRaw = parsed.trigger as Record<string, unknown> | null | undefined;
    const trigger =
      triggerRaw && typeof triggerRaw.type === 'string' && typeof triggerRaw.label === 'string'
        ? { type: triggerRaw.type, label: triggerRaw.label }
        : undefined;
    const conditionsRaw = Array.isArray(parsed.conditions) ? parsed.conditions : [];
    const conditions: ConditionItem[] = conditionsRaw
      .filter((c): c is Record<string, unknown> => typeof c === 'object' && c !== null)
      .map((c) => ({
        type: typeof c.type === 'string' ? c.type : 'unknown',
        label: typeof c.label === 'string' ? c.label : '',
        config: typeof c.config === 'object' && c.config !== null ? (c.config as Record<string, unknown>) : {},
      }));
    const actionsRaw = Array.isArray(parsed.actions) ? parsed.actions : [];
    const actions: ActionItem[] = actionsRaw
      .filter((a): a is Record<string, unknown> => typeof a === 'object' && a !== null)
      .filter((a) => typeof a.type === 'string')
      .map((a) => ({
        type: a.type as string,
        label: typeof a.label === 'string' ? a.label : String(a.type),
        config: typeof a.config === 'object' && a.config !== null ? (a.config as Record<string, unknown>) : {},
      }));
    if (!actions.length) return null;
    return {
      intentType,
      title: title || 'Automation',
      description: description || title || 'Automation plan',
      trigger,
      conditions: conditions.length ? conditions : undefined,
      actions,
      requiresConfirmation: parsed.requiresConfirmation !== false,
    };
  }

  /** User clearly wants a Portal 360 workspace chat post (not necessarily phrased as "send message"). */
  private wantsExplicitTeamChatPrompt(prompt: string): boolean {
    const p = prompt.trim();
    const l = p.toLowerCase();
    if (p.length < 4) return false;
    if (/\b(send|post)\s+(?:a\s+)?(?:message|msg)\b/i.test(p)) return true;
    if (/\b(send|post)\s+(?:this|ye|yeh|wo)\s+(?:to\s+)?(?:chat|team)\b/i.test(l))
      return true;
    if (/\b(message|msg)\s+bhej/i.test(l)) return true;
    if (/\bchat\s*(?:pe|mein|me|par)\b/i.test(l)) return true;
    if (/\b(team|workspace|portal)\s+chat\b/i.test(l)) return true;
    if (/\bin\s+(?:the\s+)?chat\b/i.test(l)) return true;
    if (
      /\b(bhej|bhejo|bhej do|likho|likh|daal|dal)\b/i.test(l) &&
      /\b(chat|message|msg)\b/i.test(l)
    )
      return true;
    if (/\bnotify\b/i.test(l) && /\b(team|staff|everyone|office|chat)\b/i.test(l))
      return true;
    return false;
  }

  private buildTeamChatBodyFromPrompt(prompt: string): string {
    let b = prompt.trim();
    b = b.replace(/^\s*(please|pls|kindly)\s+/i, '');
    const max = 4000;
    return b.length > max ? `${b.slice(0, max - 1)}…` : b;
  }

  /**
   * If the user asked for a team chat post but the model returned other steps only, prepend
   * send_chat_message so "Run now" actually posts to workspace chat.
   */
  private ensureTeamChatActionFromPrompt(
    prompt: string,
    plan: MultiActionPlan,
  ): MultiActionPlan {
    if (!plan.actions?.length) return plan;
    if (plan.actions.some((a) => a.type === 'send_chat_message')) return plan;
    if (!this.wantsExplicitTeamChatPrompt(prompt)) return plan;
    const email = this.extractEmail(prompt);
    if (
      email &&
      /\b(email|e-mail|mailto|mail\s+to|likh\w+\s+email)\b/i.test(
        prompt.toLowerCase(),
      ) &&
      !/\b(chat|team\s+chat|workspace\s+chat|portal\s+chat)\b/i.test(
        prompt.toLowerCase(),
      )
    ) {
      return plan;
    }
    const bodyT = this.asTrimmedString(this.buildTeamChatBodyFromPrompt(prompt));
    if (!bodyT) return plan;
    const prepend: ActionItem = {
      type: 'send_chat_message',
      label: 'Post to Portal 360 team chat',
      config: { body: bodyT },
    };
    return { ...plan, actions: [prepend, ...plan.actions] };
  }

  private heuristicTeamChatPost(
    normalized: string,
    lower: string,
  ): PromptActionPlan | null {
    const wantsPlatformChat =
      lower.includes('send message') ||
      lower.includes('post message') ||
      lower.includes('post in chat') ||
      /\b(team chat|platform chat|in-app chat|workspace chat|portal chat)\b/i.test(
        lower,
      ) ||
      /\bchat\s*(?:pe|mein|me|par)\b/i.test(lower) ||
      /\bmessage\s+bhej/i.test(lower) ||
      /\bin\s+(?:the\s+)?chat\b/i.test(lower) ||
      (/\b(bhej|bhejo|bhej do|post karo|post krd|post kar|likho|likh)\b/i.test(lower) &&
        /\b(chat|message|msg)\b/i.test(lower));
    if (!wantsPlatformChat) return null;
    const addr = this.extractEmail(normalized);
    if (addr && /\b(email|e-mail|mailto)\b/i.test(lower)) return null;
    const body =
      this.extractQuoted(normalized) ||
      this.extractNamedValue(
        normalized,
        /(?:send|post) message(?: saying)?\s+(.+)$/i,
      ) ||
      this.extractNamedValue(
        normalized,
        /(?:chat pe|in chat|team chat)\s*[:\s]+\s*(.+)$/i,
      ) ||
      (normalized.length > 12 ? normalized.slice(0, 2000) : null) ||
      'Portal360 automated message';
    const trimmed = body.trim();
    if (!trimmed) return null;
    return {
      intent: 'send_chat_message',
      summary: 'Post to Portal 360 team chat',
      parameters: { body: trimmed },
    };
  }

  private parseCopyPolishPatch(raw: string): {
    title?: string;
    description?: string;
    triggerLabel?: string;
    conditionLabels?: string[];
    actions?: Array<{ label?: string; config?: Record<string, string> }>;
  } | null {
    try {
      const o = this.parseJson<Record<string, unknown>>(raw);
      if (!o || typeof o !== 'object') return null;
      const actionsRaw = Array.isArray(o.actions) ? o.actions : null;
      if (!actionsRaw) return null;
      const actions = actionsRaw
        .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
        .map((x) => {
          const label = typeof x.label === 'string' ? x.label : undefined;
          const cfg = x.config;
          let config: Record<string, string> | undefined;
          if (cfg && typeof cfg === 'object' && !Array.isArray(cfg)) {
            config = {};
            for (const [k, v] of Object.entries(cfg)) {
              if (typeof v === 'string') config[k] = v;
            }
          }
          return { label, config };
        });
      const conditionLabels = Array.isArray(o.conditionLabels)
        ? o.conditionLabels.filter((x): x is string => typeof x === 'string')
        : undefined;
      return {
        title: typeof o.title === 'string' ? o.title : undefined,
        description: typeof o.description === 'string' ? o.description : undefined,
        triggerLabel: typeof o.triggerLabel === 'string' ? o.triggerLabel : undefined,
        conditionLabels,
        actions,
      };
    } catch {
      return null;
    }
  }

  private applyCopyPolishPatch(
    plan: MultiActionPlan,
    patch: {
      title?: string;
      description?: string;
      triggerLabel?: string;
      conditionLabels?: string[];
      actions: Array<{ label?: string; config?: Record<string, string> }>;
    },
  ): MultiActionPlan {
    const next: MultiActionPlan = {
      ...plan,
      title:
        typeof patch.title === 'string' && patch.title.trim()
          ? patch.title.trim()
          : plan.title,
      description:
        typeof patch.description === 'string' && patch.description.trim()
          ? patch.description.trim()
          : plan.description,
    };
    if (
      plan.trigger &&
      typeof patch.triggerLabel === 'string' &&
      patch.triggerLabel.trim()
    ) {
      next.trigger = { ...plan.trigger, label: patch.triggerLabel.trim() };
    }
    if (
      plan.conditions?.length &&
      patch.conditionLabels &&
      patch.conditionLabels.length === plan.conditions.length
    ) {
      next.conditions = plan.conditions.map((c, i) => {
        const l = patch.conditionLabels![i];
        return typeof l === 'string' && l.trim() ? { ...c, label: l.trim() } : c;
      });
    }
    if (patch.actions && patch.actions.length === plan.actions.length) {
      next.actions = plan.actions.map((a, i) => {
        const pa = patch.actions![i]!;
        const cfg = { ...a.config } as Record<string, unknown>;
        if (pa?.config) {
          for (const [k, v] of Object.entries(pa.config)) {
            if (
              typeof v === 'string' &&
              v.trim() &&
              this.automationCopyPolishConfigKeys.has(k) &&
              typeof cfg[k] === 'string'
            ) {
              cfg[k] = v.trim();
            }
          }
        }
        const label =
          typeof pa?.label === 'string' && pa.label.trim()
            ? pa.label.trim()
            : a.label;
        return { ...a, label, config: cfg };
      });
    }
    return next;
  }

  /** Second-pass polish: professional English for titles, labels, and string config fields. */
  private async polishMultiActionPlanCopy(
    plan: MultiActionPlan,
    userPrompt: string,
  ): Promise<MultiActionPlan> {
    if (!this.azureOpenAi.isConfigured()) return plan;
    try {
      const raw = await this.azureOpenAi.chat({
        temperature: 0.25,
        maxTokens: 2000,
        messages: [
          {
            role: 'system',
            content: [
              'You improve human-readable strings in a Portal 360 automation plan for a professional tax/accounting practice.',
              'Return ONLY strict JSON with this shape:',
              '{"title":"string","description":"string","triggerLabel":"string or omit","conditionLabels":["string",...] or omit,"actions":[{"label":"string","config":{"key":"value",...}}]}',
              'Array lengths MUST match the input: conditionLabels same length as conditions when conditions exist; actions same length as input actions.',
              'Each actions[].config may only repeat STRING keys that already exist in that action (e.g. title, description, body, bodyText, subject, meetingTitle, notes).',
              'Rewrite in clear, professional English. Preserve meaning. Do not add email addresses, phone numbers, or new steps.',
            ].join('\n'),
          },
          {
            role: 'user',
            content: JSON.stringify({
              userPrompt,
              plan: {
                title: plan.title,
                description: plan.description,
                trigger: plan.trigger,
                conditions: plan.conditions?.map((c) => ({ ...c })),
                actions: plan.actions.map((a) => ({
                  type: a.type,
                  label: a.label,
                  config: Object.fromEntries(
                    Object.entries(a.config).filter(
                      ([k, v]) =>
                        typeof v === 'string' &&
                        this.automationCopyPolishConfigKeys.has(k),
                    ),
                  ),
                })),
              },
            }),
          },
        ],
      });
      const patch = this.parseCopyPolishPatch(raw);
      if (!patch?.actions || patch.actions.length !== plan.actions.length) {
        return plan;
      }
      if (
        plan.conditions?.length &&
        patch.conditionLabels &&
        patch.conditionLabels.length !== plan.conditions.length
      ) {
        return plan;
      }
      return this.applyCopyPolishPatch(plan, {
        title: patch.title,
        description: patch.description,
        triggerLabel: patch.triggerLabel,
        conditionLabels: patch.conditionLabels,
        actions: patch.actions,
      });
    } catch (e) {
      this.logger.debug(
        `Automation copy polish skipped: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
      return plan;
    }
  }

  private multiPlanToDraft(plan: MultiActionPlan): DraftPayload {
    const resolvedTriggerType = (() => {
      const t = plan.trigger?.type?.toUpperCase();
      if (t && Object.values(WorkflowTriggerType).includes(t as WorkflowTriggerType)) {
        return t as WorkflowTriggerType;
      }
      return WorkflowTriggerType.MANUAL;
    })();
    const nodes: WorkflowNode[] = [
      {
        id: 'trigger-1',
        type: 'trigger',
        label: plan.trigger?.label ?? 'Manual Trigger',
        order: 0,
      },
    ];
    plan.actions.forEach((action, index) => {
      nodes.push({
        id: `action-${index + 1}`,
        type: 'action',
        label: action.label,
        actionKey: action.type,
        config: action.config,
        order: index + 1,
      });
    });
    const edges: WorkflowEdge[] = nodes.slice(1).map((node, index) => ({
      id: `edge-${index + 1}`,
      source: index === 0 ? 'trigger-1' : (nodes[index]?.id ?? 'trigger-1'),
      target: node.id,
    }));
    return {
      name: plan.title,
      description: plan.description,
      triggerType: resolvedTriggerType,
      ...(plan.conditions?.length
        ? { triggerConfig: { conditions: plan.conditions } }
        : {}),
      nodes,
      edges,
    };
  }

  private async executeMultiActionPlan(
    actor: AuthenticatedUser,
    clientId: string,
    plan: MultiActionPlan,
    prompt: string,
  ) {
    let runId: string | null = null;
    try {
      const run = await this.prisma.workflowAutomationRun.create({
        data: {
          clientId,
          startedById: actor.userId,
          status: WorkflowRunStatus.RUNNING,
          triggerType: WorkflowTriggerType.MANUAL,
          sourcePrompt: prompt,
          input: { prompt } as Prisma.InputJsonValue,
        },
      });
      runId = run.id;
    } catch (error) {
      if (!this.isWorkflowStorageMissing(error)) throw error;
    }

    const steps: Array<{
      action: string;
      label: string;
      result?: unknown;
      error?: string;
      skipped?: boolean;
      skipReason?: string;
    }> = [];

    for (const action of plan.actions) {
      try {
        const result = await this.executeActionItem(actor, clientId, action);
        const r = result as Record<string, unknown> | undefined;
        if (r?.skipped === true) {
          steps.push({ action: action.type, label: action.label, skipped: true, skipReason: typeof r.reason === 'string' ? r.reason : 'Skipped' });
        } else {
          steps.push({ action: action.type, label: action.label, result });
        }
      } catch (err) {
        steps.push({ action: action.type, label: action.label, error: err instanceof Error ? err.message : String(err) });
      }
    }

    const anyCompleted = steps.some((s) => !s.error && !s.skipped);
    const anyFailed = steps.some((s) => s.error);
    const allSkipped =
      steps.length > 0 && steps.every((s) => s.skipped && !s.error);

    let finalStatus: WorkflowRunStatus;
    if (steps.length === 0) {
      finalStatus = WorkflowRunStatus.SUCCEEDED;
    } else if (!anyCompleted) {
      finalStatus = WorkflowRunStatus.FAILED;
    } else if (anyFailed) {
      finalStatus = WorkflowRunStatus.SUCCEEDED;
    } else {
      finalStatus = WorkflowRunStatus.SUCCEEDED;
    }

    const partialSuccess =
      (anyFailed && anyCompleted) ||
      (anyCompleted && steps.some((s) => s.skipped));

    if (runId) {
      await this.prisma.workflowAutomationRun
        .update({ where: { id: runId }, data: { status: finalStatus, output: { steps } as Prisma.InputJsonValue, finishedAt: new Date() } })
        .catch(() => void 0);
    }

    return {
      executed: true,
      persisted: Boolean(runId),
      ...(runId ? { runId } : {}),
      planSource: 'ai',
      automationType: 'one_time_action',
      plan,
      steps,
      partialSuccess,
      allFailed: steps.length > 0 && steps.every((s) => Boolean(s.error)),
      allSkipped,
      anyCompleted,
    };
  }

  private async executeActionItem(
    actor: AuthenticatedUser,
    clientId: string,
    action: ActionItem,
  ): Promise<unknown> {
    switch (action.type) {
      case 'create_task':
        return this.executeCreateTaskPlan(actor, clientId, action.config);
      case 'create_contact':
        return this.actionCreateContact(actor, clientId, action.config);
      case 'create_client_record':
        return this.actionCreateClientRecord(actor, clientId, action.config);
      case 'add_crm_note':
      case 'create_crm_note':
        return this.actionAddCrmNote(actor, clientId, action.config);
      case 'create_entity':
        return this.actionCreateEntity(actor, clientId, action.config);
      case 'create_worksheet':
        return this.actionCreateWorksheet(actor, clientId, action.config);
      case 'send_chat_message':
        return this.actionSendChatMessage(actor, clientId, action.config);
      case 'send_email':
        return this.actionSendEmail(actor, clientId, action.config);
      case 'schedule_meeting':
        return this.actionScheduleMeeting(actor, clientId, action.config);
      default:
        throw new BadRequestException(`Unsupported action type: ${action.type}`);
    }
  }

  private async filterValidAssigneeIds(
    clientId: string,
    candidateIds: string[],
  ): Promise<string[]> {
    if (!candidateIds.length) return [];
    const rows = await this.prisma.user.findMany({
      where: { id: { in: candidateIds }, clientId },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  private async generateDraftWithAi(
    prompt: string,
    triggerType?: WorkflowTriggerType,
  ): Promise<DraftPayload | null> {
    if (!this.azureOpenAi.isConfigured()) return null;
    const allTriggers = Object.values(WorkflowTriggerType).join(', ');
    try {
      const raw = await this.azureOpenAi.chat({
        temperature: 0.2,
        maxTokens: 1800,
        messages: [
          {
            role: 'system',
            content: [
              'Design a Portal360 workflow automation draft from the user\'s natural-language request.',
              'Return multiple action nodes when the user asks for several steps.',
              '',
              `Available trigger types: ${allTriggers}.`,
              'Choose the most specific trigger: EMAIL_RECEIVED for email-based triggers, TASK_CREATED for task triggers, TASK_STATUS_CHANGED for task status changes, CLIENT_ADDED for new clients, SCHEDULED for time-based/recurring, MANUAL for on-demand.',
              '',
              'Available action keys: create_task, add_crm_note, create_contact, create_client_record, create_entity, create_worksheet, send_chat_message, send_email, schedule_meeting.',
              'create_task config: {title, description?, priority: HIGH|MEDIUM|LOW|URGENT, worksheetName?}',
              'add_crm_note config: {title, description, entityName?}',
              'create_contact config: {fullName, firstName?, lastName?, email?, phone?, role?, entityName?}',
              'create_client_record config: {clientName, clientType?, industry?, clientTier?, primaryEntityName?}',
              'send_email config: {to, subject, bodyText}',
              'send_chat_message config: {body, roomKey?} — Portal 360 in-app workspace chat (team channel); use when user wants a chat post, not an email.',
              'schedule_meeting config: {meetingTitle, dateTime, clientName?, notes?}',
              '',
              'Use polished professional English for automation name, description, node labels, and action config text (Portal 360 / accounting context).',
              'Return strict JSON only:',
              '{"name":"short name","description":"what this automation does","triggerType":"TRIGGER_TYPE","nodes":[{"id":"trigger-1","type":"trigger","label":"human label","order":0},{"id":"action-1","type":"action","label":"human label","actionKey":"action_key","config":{...},"order":1}],"edges":[{"id":"edge-1","source":"trigger-1","target":"action-1"}]}',
              '',
              triggerType ? `Force triggerType to ${triggerType}.` : 'Choose triggerType from the available list based on the prompt.',
            ].join('\n'),
          },
          {
            role: 'user',
            content: prompt.trim(),
          },
        ],
      });
      return this.parseJson<DraftPayload>(raw);
    } catch (error) {
      this.logger.warn(
        `AI draft generation failed, falling back to heuristic: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return null;
    }
  }

  private extractMeetingClientName(prompt: string): string | null {
    if (/\ball\s+clients\b/i.test(prompt) || /\bevery\s+client\b/i.test(prompt)) {
      return 'All clients';
    }
    const quoted = this.extractQuoted(prompt);
    if (
      quoted &&
      quoted.length < 90 &&
      !/^(tomorrow|today|next|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(
        quoted,
      )
    ) {
      return quoted;
    }
    const withM = prompt.match(
      /\bwith\s+([A-Za-z][A-Za-z\s.'-]{1,80}?)(?:\s+on|\s+at|\s+next|\s+tomorrow|\s+Monday|\s+Tuesday|\s+Wednesday|\s+Thursday|\s+Friday|\s+Saturday|\s+Sunday|\s+kal|\s+aaj|$|,)/i,
    );
    if (withM?.[1]?.trim()) return withM[1].trim();
    const clientM = prompt.match(
      /\bclient\s+([A-Za-z][A-Za-z\s.'-]{1,80}?)(?:\s+on|\s+at|\s+next|\s+tomorrow|$|,)/i,
    );
    if (clientM?.[1]?.trim()) return clientM[1].trim();
    return null;
  }

  private extractClockFromPrompt(prompt: string): { h: number; m: number } | null {
    const m24 = prompt.match(/\b(\d{1,2}):(\d{2})\b/);
    if (m24) {
      const h = Math.min(23, Math.max(0, Number.parseInt(m24[1] ?? '0', 10)));
      const m = Math.min(59, Math.max(0, Number.parseInt(m24[2] ?? '0', 10)));
      return { h, m };
    }
    const m12 = prompt.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
    if (m12) {
      let h = Number.parseInt(m12[1] ?? '0', 10);
      const min = m12[2] ? Number.parseInt(m12[2], 10) : 0;
      const ap = m12[3]?.toLowerCase();
      if (ap === 'pm' && h < 12) h += 12;
      if (ap === 'am' && h === 12) h = 0;
      return { h: Math.min(23, Math.max(0, h)), m: Math.min(59, Math.max(0, min)) };
    }
    return null;
  }

  /** Next occurrence of a weekday name, optionally forced by "next". */
  private parseWeekdayAnchor(prompt: string): Date | null {
    const lower = prompt.toLowerCase();
    const map: Record<string, number> = {
      sunday: 0,
      monday: 1,
      tuesday: 2,
      wednesday: 3,
      thursday: 4,
      friday: 5,
      saturday: 6,
    };
    const nextW = lower.match(
      /\bnext\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/,
    );
    const plain = lower.match(
      /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/,
    );
    const token = (nextW?.[1] || plain?.[1]) as keyof typeof map | undefined;
    if (!token || map[token] === undefined) return null;
    const want = map[token];
    const d = new Date();
    const today = d.getDay();
    let delta = (want - today + 7) % 7;
    if (nextW) {
      delta = delta === 0 ? 7 : delta;
    }
    d.setDate(d.getDate() + delta);
    d.setHours(0, 0, 0, 0);
    return d;
  }

  /** "in 2 hours", "after 1 hour", "in one hour" — wall-clock offsets for meetings. */
  private parseMeetingRelativeOffset(prompt: string): Date | null {
    const lower = prompt.toLowerCase();
    const hourNum = lower.match(
      /\b(?:in|after)\s+(\d{1,2})\s*(?:hour|hours|hr|hrs)\b/,
    );
    if (hourNum) {
      const n = Number.parseInt(hourNum[1] ?? '0', 10);
      if (Number.isFinite(n) && n >= 0 && n <= 168) {
        const d = new Date();
        d.setTime(d.getTime() + n * 60 * 60 * 1000);
        return d;
      }
    }
    if (/\b(?:in|after)\s+one\s+hour\b/i.test(lower)) {
      const d = new Date();
      d.setTime(d.getTime() + 60 * 60 * 1000);
      return d;
    }
    const minNum = lower.match(
      /\b(?:in|after)\s+(\d{1,3})\s*(?:minute|minutes|min|mins)\b/,
    );
    if (minNum) {
      const n = Number.parseInt(minNum[1] ?? '0', 10);
      if (Number.isFinite(n) && n >= 0 && n <= 24 * 60) {
        const d = new Date();
        d.setTime(d.getTime() + n * 60 * 1000);
        return d;
      }
    }
    return null;
  }

  private resolveMeetingDateTimeFromPrompt(prompt: string): Date {
    const lower = prompt.toLowerCase();
    const offset = this.parseMeetingRelativeOffset(prompt);
    if (offset) return offset;
    const clock = this.extractClockFromPrompt(prompt);
    const weekday = this.parseWeekdayAnchor(prompt);
    const relIso = this.parseRelativeDate(prompt);
    let d: Date;
    if (weekday) {
      d = weekday;
    } else if (relIso) {
      d = new Date(relIso);
    } else if (/\b(tomorrow|kal|agle din)\b/i.test(lower)) {
      d = new Date();
      d.setDate(d.getDate() + 1);
      d.setHours(0, 0, 0, 0);
    } else if (/\b(today|aaj)\b/i.test(lower)) {
      d = new Date();
      d.setHours(0, 0, 0, 0);
    } else {
      d = new Date();
      d.setDate(d.getDate() + 1);
      d.setHours(0, 0, 0, 0);
    }
    if (clock) {
      d.setHours(clock.h, clock.m, 0, 0);
    } else {
      d.setHours(10, 0, 0, 0);
    }
    return d;
  }

  /**
   * Detects "create task + CRM note" style prompts so Run now performs both (when a CRM entity can be resolved).
   */
  private heuristicTaskPlusCrmNotePlan(
    normalized: string,
    lower: string,
  ): PromptActionPlan | null {
    const mentionsCrm =
      /\b(crm\s+note|crm\s+timeline|client\s+timeline|timeline\s+note)\b/i.test(
        lower,
      );
    const mentionsTask =
      /\b(task|tasks)\b/i.test(lower) &&
      /\b(create|add|make|generate)\b/i.test(lower);
    if (!mentionsCrm || !mentionsTask) return null;

    const noteTitle = /\b(invoice|invoices)\b/i.test(lower)
      ? 'Client email: invoice follow-up'
      : /\b(payment|payments|billing)\b/i.test(lower)
        ? 'Client email: payment follow-up'
        : 'CRM note (from automation)';

    const namedClient = this.extractMeetingClientName(normalized);
    const trimmedNamed = namedClient?.trim() ?? '';
    const badEntityLabel =
      !trimmedNamed ||
      this.isGenericCrmEntityNameHint(trimmedNamed) ||
      /^(all\s+clients|every\s+client)$/i.test(trimmedNamed) ||
      /^(sends?|emails?|messages?|invoices?|payments?|billing)$/i.test(
        trimmedNamed,
      );
    const entityName = !badEntityLabel ? trimmedNamed : undefined;

    return {
      intent: 'create_task',
      summary: 'Task and CRM timeline note',
      parameters: {
        title: 'Review client email: payment or invoice',
        description: `Automation:\n${normalized}`,
        priority: 'HIGH',
        useDefaultWorksheet: true,
        count: 1,
        blankRequested: false,
        crmTimelineNote: {
          title: noteTitle,
          description:
            'Logged from prompt automation: follow up when a client emails about payment or invoice.',
          ...(entityName ? { entityName } : {}),
        },
      },
    };
  }

  private heuristicPromptAction(prompt: string): PromptActionPlan | null {
    const normalized = prompt.trim().replace(/\s+/g, ' ');
    const lower = normalized.toLowerCase();

    const taskPlusCrm = this.heuristicTaskPlusCrmNotePlan(normalized, lower);
    if (taskPlusCrm) return taskPlusCrm;

    const teamChatHeuristic = this.heuristicTeamChatPost(normalized, lower);
    if (teamChatHeuristic) return teamChatHeuristic;

    const meetingWord =
      /\b(meeting|meetings|meet|call|appointment|mulaqat|zoom|teams)\b/i.test(
        normalized,
      );
    const scheduleWord =
      /\b(schedule|scheduled|scheduling|schedul|schule|shedule|schecule|scheule|schdule|schedue|book|booking|arrange|arranged|set\s*up|plan|planned|shecule|skedule|reserv)\b/i.test(
        lower,
      );
    const doVerb =
      /\b(kar|karo|kardo|karod|krdo|kr\s*do|banao|bana|banado|rakh|rakho|lagao|laga)\b/i.test(
        lower,
      );
    /** Avoid treating "create task … meeting …" as a calendar meeting */
    const taskCreatePhrase =
      /\b(create|add|make|bna|banao|bana|bana do|banado|bnado)\b/i.test(lower) &&
      /\b(task|tasks|todo|todos)\b/i.test(lower);
    const hasClientOrAudience =
      /\bclients?\b/i.test(lower) ||
      /\ball\s+clients\b/i.test(lower) ||
      /\bevery\s+client\b/i.test(lower);
    /** "after 1 hour" / "in 30 minutes" strongly suggests a timed meeting, not a worksheet task. */
    const meetingSoonOffset =
      /\b(?:in|after)\s+(?:\d{1,2}|one|two|three|four|five)\s*(?:hour|hours|hr|hrs|minute|minutes|min|mins)\b/i.test(
        lower,
      );
    if (
      meetingWord &&
      !taskCreatePhrase &&
      (scheduleWord ||
        doVerb ||
        /\bwith\b/i.test(lower) ||
        hasClientOrAudience ||
        meetingSoonOffset)
    ) {
      const clientName = this.extractMeetingClientName(normalized);
      const dateTime = this.resolveMeetingDateTimeFromPrompt(normalized);
      const title = clientName
        ? `Meeting with ${clientName}`
        : 'Scheduled meeting';
      return {
        intent: 'schedule_meeting',
        summary: title,
        parameters: {
          meetingTitle: title,
          dateTime: dateTime.toISOString(),
          ...(clientName ? { clientName } : {}),
        },
      };
    }

    const hasTaskKeyword = /\b(task|tasks|todo|todos|kaam|kam)\b/i.test(lower);
    const hasCreateVerb =
      /\b(create|add|make|generate|build|prepare|bna|banao|bana|bana do|banado|bnado|bna do|bna de|bna dy|banade|banady|kar do|kr do|daal do|dal do)\b/i.test(
        lower,
      );
    const hasSheetHint = /\b(sheet|worksheet|board)\b/i.test(lower);
    const wantsTaskCreate =
      (hasTaskKeyword && hasCreateVerb) ||
      (hasSheetHint && hasCreateVerb) ||
      (hasCreateVerb && /\b(blank|empty|khali)\b/i.test(lower));
    if (wantsTaskCreate || lower.includes('create task')) {
      const count = this.extractTaskCount(normalized);
      const blankRequested = /\b(blank|empty|khali)\b/i.test(lower);
      const title =
        this.extractQuoted(normalized) ||
        this.extractNamedValue(
          normalized,
          /task(?: called| named| titled)?\s+(.+?)(?:\s+in\s+.+worksheet|\s+due\s+.+|$)/i,
        ) ||
        (blankRequested ? 'Blank task' : 'New task');
      const worksheetName =
        this.extractWorksheetHintFromPrompt(normalized) ??
        this.extractNamedValue(
          normalized,
          /(?:in|on)\s+(.+?)\s+(?:worksheet|sheet)\b/i,
        );
      const useDefaultWorksheet =
        /\b(this|current|is|iss|isi|ye|yahi)\s+(?:worksheet|sheet|board)\b/i.test(
          lower,
        ) || /\b(?:worksheet|sheet|board)\s+(mein|me)\b/i.test(lower);
      const priorityFromKeywords = this.inferTaskPriorityFromPrompt(lower);
      return {
        intent: 'create_task',
        summary: count > 1 ? `Create ${count} tasks` : `Create task ${title}`,
        parameters: {
          title,
          worksheetName,
          dueDate: this.parseRelativeDate(normalized),
          count,
          blankRequested,
          useDefaultWorksheet,
          ...(priorityFromKeywords
            ? { priority: priorityFromKeywords }
            : {}),
        },
      };
    }
    if (lower.includes('create worksheet')) {
      const name =
        this.extractQuoted(normalized) ||
        this.extractNamedValue(
          normalized,
          /create worksheet(?: called| named)?\s+(.+)$/i,
        ) ||
        'New worksheet';
      return {
        intent: 'create_worksheet',
        summary: `Create worksheet ${name}`,
        parameters: { name },
      };
    }
    if (lower.includes('create entity') || lower.includes('create client')) {
      const entityName =
        this.extractQuoted(normalized) ||
        this.extractNamedValue(
          normalized,
          /create (?:entity|client)(?: called| named)?\s+(.+)$/i,
        ) ||
        'New entity';
      return {
        intent: 'create_entity',
        summary: `Create entity ${entityName}`,
        parameters: {
          entityName,
          email: this.extractEmail(normalized),
        },
      };
    }
    if (lower.includes('send email') || lower.startsWith('email ')) {
      const to = this.extractEmail(normalized);
      const subject =
        this.extractNamedValue(
          normalized,
          /subject\s+[""]?(.+?)[""]?(?:\s+body|\s*$)/i,
        ) || 'Portal360 update';
      const bodyText =
        this.extractNamedValue(normalized, /body\s+[""]?(.+?)[""]?$/i) ||
        this.extractQuoted(normalized) ||
        'Portal360 automated update';
      if (!to) return null;
      return {
        intent: 'send_email',
        summary: `Send email to ${to}`,
        parameters: { to, subject, bodyText },
      };
    }
    return this.heuristicAmbiguousWorkspacePrompt(normalized, lower);
  }

  /**
   * Last-resort interpretation for business-style prompts when AI is off or returns nothing.
   * Creates a task on the workspace default worksheet so "Run now" still does something useful.
   */
  private heuristicAmbiguousWorkspacePrompt(
    normalized: string,
    lower: string,
  ): PromptActionPlan | null {
    if (normalized.length < 18) return null;
    /** Do not turn "meeting with clients …" into a generic worksheet task. */
    if (
      /\b(meeting|meetings|meet|call|appointment|mulaqat)\b/i.test(lower) &&
      !(
        /\b(create|add|make|bna|banao|bana|banado|bnado)\b/i.test(lower) &&
        /\b(task|tasks|todo|todos)\b/i.test(lower)
      )
    ) {
      return null;
    }
    const patterns = [
      /\b(summarize|summary|digest|recap)\b/i,
      /\b(message|messages|email|emails|inbox|notification)\b/i,
      /\b(crm|timeline|client|clients|lead|note|notes)\b/i,
      /\b(remind|follow\s*up|followup|weekly|approval|worksheet|sheet|board)\b/i,
      /\b(when|whenever|if|after|before)\b/i,
      /\b(notify|assign|create|add|send|draft|upload|file|invoice|payment)\b/i,
    ];
    const score = patterns.reduce((acc, re) => acc + (re.test(lower) ? 1 : 0), 0);
    if (score < 2) return null;
    const title = this.synthesizeFallbackTaskTitle(normalized, lower);
    const priorityFromKeywords = this.inferTaskPriorityFromPrompt(lower);
    const description =
      normalized.length > title.length + 20
        ? normalized.length > 2000
          ? `${normalized.slice(0, 1997)}…`
          : normalized
        : undefined;
    return {
      intent: 'create_task',
      summary: 'Track this as a task',
      parameters: {
        title,
        useDefaultWorksheet: true,
        count: 1,
        blankRequested: false,
        ...(description ? { description } : {}),
        ...(priorityFromKeywords
          ? { priority: priorityFromKeywords }
          : {}),
      },
    };
  }

  /** Keyword-only priority hint when AI is unavailable or merged into create_task. */
  private inferTaskPriorityFromPrompt(lower: string): string | undefined {
    if (/\b(urgent|asap|as\s*a\s*p|immediately|right\s+away|critical)\b/i.test(lower)) {
      return 'URGENT';
    }
    if (/\b(high\s+priority|high-priority|priority\s*:\s*high|priority\s+high)\b/i.test(lower)) {
      return 'HIGH';
    }
    if (/\blow\s+priority\b/i.test(lower)) {
      return 'LOW';
    }
    return undefined;
  }

  /**
   * Avoid dumping the entire prompt into the task title (built-in fallback when AI is off).
   */
  private synthesizeFallbackTaskTitle(normalized: string, lower: string): string {
    const quoted = this.extractQuoted(normalized);
    if (quoted && quoted.length <= 120) {
      const p = this.inferTaskPriorityFromPrompt(lower);
      const prefix =
        p === 'URGENT' || p === 'HIGH' ? 'Priority: ' : '';
      return `${prefix}${quoted}`.slice(0, 120);
    }
    const stripped = normalized.replace(/^\s*(when|if|whenever|every|on)\s+/i, '').trim();
    const firstChunk = stripped.split(/(?<=[.!?])\s+/)[0] ?? stripped;
    let base = firstChunk.replace(/\s+/g, ' ').trim();
    if (base.length < 8) {
      base = stripped.replace(/\s+/g, ' ').trim();
    }
    if (base.length > 110) {
      base = `${base.slice(0, 107).trimEnd()}…`;
    }
    const p = this.inferTaskPriorityFromPrompt(lower);
    const prefix =
      p === 'URGENT' || p === 'HIGH' ? 'Automation: ' : 'Next step: ';
    const out = `${prefix}${base || 'Follow-up from automation'}`.slice(0, 120);
    return out;
  }

  private heuristicDraftFromPrompt(
    prompt: string,
    triggerType?: WorkflowTriggerType,
  ): DraftPayload {
    const lower = prompt.toLowerCase();
    const resolvedTrigger =
      triggerType ??
      (lower.includes('task created')
        ? WorkflowTriggerType.TASK_CREATED
        : WorkflowTriggerType.MANUAL);
    const nodes: WorkflowNode[] = [
      {
        id: 'trigger-1',
        type: 'trigger',
        label:
          resolvedTrigger === WorkflowTriggerType.TASK_CREATED
            ? 'Task Created'
            : 'Manual Trigger',
        order: 0,
      },
    ];
    if (lower.includes('chat') || lower.includes('message')) {
      nodes.push({
        id: 'action-chat-1',
        type: 'action',
        label: 'Send team chat message',
        actionKey: 'send_chat_message',
        order: 1,
        config: {
          roomKey: 'general',
          body:
            resolvedTrigger === WorkflowTriggerType.TASK_CREATED
              ? 'Task {{trigger.task.title}} was created in {{trigger.task.worksheetName}}.'
              : 'Manual automation triggered from Portal360.',
        },
      });
    }
    if (lower.includes('email')) {
      nodes.push({
        id: 'action-email-1',
        type: 'action',
        label: 'Send email',
        actionKey: 'send_email',
        order: nodes.length,
        config: {
          to: this.extractEmail(prompt) || '',
          subject:
            resolvedTrigger === WorkflowTriggerType.TASK_CREATED
              ? 'Task created: {{trigger.task.title}}'
              : 'Portal360 automation update',
          bodyText:
            resolvedTrigger === WorkflowTriggerType.TASK_CREATED
              ? 'A new task was created in {{trigger.task.worksheetName}}.'
              : 'Automation completed from Portal360.',
        },
      });
    }
    if (nodes.length === 1) {
      nodes.push({
        id: 'action-chat-default',
        type: 'action',
        label: 'Send confirmation chat message',
        actionKey: 'send_chat_message',
        order: 1,
        config: {
          roomKey: 'general',
          body: 'Automation ran successfully.',
        },
      });
    }
    const edges = nodes.slice(1).map((node, index) => ({
      id: `edge-${index + 1}`,
      source: index === 0 ? 'trigger-1' : nodes[index].id,
      target: node.id,
    }));
    return {
      name: this.toWorkflowName(prompt, resolvedTrigger),
      description: prompt.trim(),
      triggerType: resolvedTrigger,
      nodes,
      edges,
    };
  }

  private toWorkflowName(prompt: string, triggerType: WorkflowTriggerType) {
    const raw = prompt.trim().replace(/\s+/g, ' ');
    const base =
      raw.length > 72
        ? `${raw.slice(0, 69).trimEnd()}...`
        : raw || 'Automation';
    return triggerType === WorkflowTriggerType.TASK_CREATED
      ? `Task Trigger: ${base}`
      : base;
  }

  private normalizeWorkflowShape(
    nodes: Record<string, unknown>[],
    edges?: Record<string, unknown>[] | null,
  ): { nodes: WorkflowNode[]; edges: WorkflowEdge[] } {
    if (!Array.isArray(nodes) || nodes.length === 0) {
      throw new BadRequestException('Workflow requires at least one node');
    }
    const normalizedNodes = nodes
      .map((raw, index) => ({
        id: this.asTrimmedString(raw.id) || `node-${index + 1}`,
        type:
          this.asTrimmedString(raw.type) === 'action'
            ? ('action' as const)
            : ('trigger' as const),
        label: this.asTrimmedString(raw.label) || `Node ${index + 1}`,
        actionKey: this.asTrimmedString(raw.actionKey) || undefined,
        config:
          raw.config && typeof raw.config === 'object'
            ? (raw.config as Record<string, unknown>)
            : {},
        order:
          typeof raw.order === 'number' && Number.isFinite(raw.order)
            ? raw.order
            : index,
      }))
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const triggerCount = normalizedNodes.filter(
      (node) => node.type === 'trigger',
    ).length;
    if (triggerCount === 0) {
      throw new BadRequestException('Workflow requires one trigger node');
    }
    const normalizedEdges = Array.isArray(edges)
      ? edges.map((raw, index) => ({
          id: this.asTrimmedString(raw.id) || `edge-${index + 1}`,
          source: this.asTrimmedString(raw.source) || '',
          target: this.asTrimmedString(raw.target) || '',
          label: this.asTrimmedString(raw.label) || undefined,
        }))
      : [];
    return { nodes: normalizedNodes, edges: normalizedEdges };
  }

  private resolveRuntimeValue(
    value: unknown,
    runtime: RuntimeContext,
  ): unknown {
    if (typeof value === 'string') {
      return value.replace(/\{\{\s*([^}]+)\s*\}\}/g, (_match, pathRaw) => {
        const lookedUp = this.lookupRuntimePath(
          runtime,
          String(pathRaw).trim(),
        );
        if (lookedUp == null) return '';
        return typeof lookedUp === 'string'
          ? lookedUp
          : JSON.stringify(lookedUp);
      });
    }
    if (Array.isArray(value)) {
      return value.map((item) => this.resolveRuntimeValue(item, runtime));
    }
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([key, item]) => [
          key,
          this.resolveRuntimeValue(item, runtime),
        ]),
      );
    }
    return value;
  }

  private lookupRuntimePath(runtime: RuntimeContext, path: string): unknown {
    const source = {
      trigger: runtime.trigger,
      outputs: runtime.outputs,
      workflow: {
        name: runtime.workflowName,
      },
      now: runtime.now,
    } as Record<string, unknown>;
    return path.split('.').reduce<unknown>((acc, segment) => {
      if (!segment) return acc;
      if (!acc || typeof acc !== 'object') return undefined;
      return (acc as Record<string, unknown>)[segment];
    }, source);
  }

  private async getWorkflowOrThrow(clientId: string, workflowId: string) {
    let workflow: Awaited<
      ReturnType<typeof this.prisma.workflowAutomation.findFirst>
    >;
    try {
      workflow = await this.prisma.workflowAutomation.findFirst({
        where: { id: workflowId, clientId },
      });
    } catch (error) {
      this.rethrowIfWorkflowStorageMissing(error);
      throw error;
    }
    if (!workflow) {
      throw new NotFoundException('Workflow not found');
    }
    return workflow;
  }

  private isWorkflowStorageMissing(error: unknown): boolean {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
      return false;
    }
    if (error.code !== 'P2021') {
      return false;
    }
    return /WorkflowAutomationRun|WorkflowAutomation/i.test(error.message);
  }

  private rethrowIfWorkflowStorageMissing(error: unknown): void {
    if (!this.isWorkflowStorageMissing(error)) return;
    this.logger.warn(
      'Workflow automation tables are missing. Run pending Prisma migrations.',
    );
    throw new ServiceUnavailableException(
      'Workflow automation setup is pending. Please run database migrations and try again.',
    );
  }

  private async resolveWorksheet(
    clientId: string,
    worksheetId?: string | null,
    worksheetName?: string | null,
  ): Promise<{ id: string; name: string }> {
    const idTry = worksheetId?.trim();

    /** Worksheet IDs are CUID-shaped; AI may hallucinate invalid IDs — retry by name below */
    if (idTry?.length) {
      const byId = await this.prisma.worksheet.findFirst({
        where: {
          id: idTry,
          clientId,
          isDeleted: false,
        },
        select: { id: true, name: true },
      });
      if (byId) return byId;
    }

    const nameHints = this.expandWorksheetNameHintsForLookup(
      worksheetName?.trim(),
    );

    for (const segment of nameHints) {
      if (segment.length < 2) continue;
      const exact = await this.prisma.worksheet.findFirst({
        where: {
          clientId,
          isDeleted: false,
          name: { equals: segment, mode: 'insensitive' },
        },
        select: { id: true, name: true },
      });
      if (exact) return exact;
    }

    for (const segment of nameHints) {
      if (segment.length < 2) continue;
      const contains = await this.prisma.worksheet.findFirst({
        where: {
          clientId,
          isDeleted: false,
          name: { contains: segment, mode: 'insensitive' },
        },
        select: { id: true, name: true },
        orderBy: { updatedAt: 'desc' },
      });
      if (contains) return contains;
    }

    const allSheets = await this.prisma.worksheet.findMany({
      where: { clientId, isDeleted: false },
      select: { id: true, name: true },
      orderBy: [{ updatedAt: 'desc' }],
      take: 250,
    });

    for (const segment of nameHints) {
      if (segment.length < 3) continue;
      const best = this.pickClosestWorksheetName(allSheets, segment);
      if (best) return best;
    }

    if (allSheets.length === 0) {
      throw new BadRequestException(
        'Your workspace does not have any worksheets yet. Create one in Tasks before running this automation.',
      );
    }

    const sample = allSheets
      .slice(0, 12)
      .map((s) => `"${s.name}"`)
      .join(', ');
    throw new BadRequestException(
      `Could not find that worksheet.${nameHints[0]?.length ? ` Nothing matched "${nameHints[0]}". ` : ` `}${sample ? `Open Tasks and choose a worksheet name similar to one of yours: ${sample}.` : 'Choose a worksheet from Tasks and try again.'}`,
    );
  }

  /** Strips fuzzy noise ("the sheet", OCR quotes) so "Saddnat sheet" resolves. */
  private expandWorksheetNameHintsForLookup(
    raw?: string | null,
  ): string[] {
    if (!raw?.trim()) return [];
    const s = raw.replace(/^["'"]+|["'"]+$/g, '').trim();
    const out = new Set<string>();

    const add = (t: string) => {
      const x = t.replace(/\s+/g, ' ').trim();
      if (x.length) out.add(x);
    };

    add(s);

    /** Remove generic tail words humans (and GPT) sprinkle in */
    const strippedTrailing = s.replace(
      /\s+(sheet|worksheet|board)$/i,
      '',
    ).trim();
    add(strippedTrailing);

    const strippedHead = strippedTrailing.replace(
      /^(the|a|an|this|that|mere|iski|iski)\s+/i,
      '',
    ).trim();
    add(strippedHead);

    return [...out];
  }

  /** Best-effort typo / partial match when substring search fails */
  private pickClosestWorksheetName(
    worksheets: ReadonlyArray<{ id: string; name: string }>,
    needle: string,
  ): { id: string; name: string } | null {
    const compactNeedle =
      WorkflowAutomationService.compactLetters(needle).toLowerCase();
    if (compactNeedle.length < 3) return null;

    let bestRow: { id: string; name: string; dist: number } | null = null;

    const maxSkip = needle.length <= 6 ? 2 : needle.length <= 12 ? 3 : 5;

    for (const ws of worksheets) {
      const compactSheet = WorkflowAutomationService.compactLetters(
        ws.name,
      ).toLowerCase();

      if (
        compactSheet.includes(compactNeedle) ||
        compactNeedle.includes(compactSheet)
      ) {
        return { id: ws.id, name: ws.name };
      }

      let d =
        compactSheet.length > compactNeedle.length + 3
          ? WorkflowAutomationService.minSubstringLevenshtein(
              compactNeedle,
              compactSheet,
            )
          : WorkflowAutomationService.levenshtein(compactNeedle, compactSheet);

      if (d <= maxSkip && (!bestRow || d < bestRow.dist)) {
        bestRow = { id: ws.id, name: ws.name, dist: d };
      }
    }

    return bestRow ?? null;
  }

  /** Scan windows so "Sandbox‑Saddnat" still matches typed "Sadnat". */
  private static minSubstringLevenshtein(needleC: string, hayC: string): number {
    const n = needleC.length;
    if (n <= 2) return WorkflowAutomationService.levenshtein(needleC, hayC);
    let best = 999;
    const maxHay = hayC.length;
    /** Allow slight length mismatch for OCR / typos */
    for (
      let w = Math.max(n - 2, 2);
      w <= Math.min(n + 4, Math.min(40, maxHay));
      w++
    ) {
      for (let i = 0; i + w <= maxHay && i <= 80; i++) {
        const win = hayC.slice(i, i + w);
        best = Math.min(best, WorkflowAutomationService.levenshtein(needleC, win));
      }
    }
    return best;
  }

  private static compactLetters(text: string): string {
    return text.replace(/[^a-zà-ż\u0600-\u06FF\d]/gi, '').toLowerCase();
  }

  private static levenshtein(a: string, b: string): number {
    const aa = [...a.normalize('NFKC').slice(0, 56)];
    const bb = [...b.normalize('NFKC').slice(0, 56)];
    const m = aa.length;
    const n = bb.length;
    if (m === 0) return n;
    if (n === 0) return m;
    const dp: number[][] = Array.from({ length: m + 1 }, () =>
      Array(n + 1).fill(0),
    );
    for (let i = 0; i <= m; i += 1) dp[i][0] = i;
    for (let j = 0; j <= n; j += 1) dp[0][j] = j;
    for (let i = 1; i <= m; i += 1) {
      for (let j = 1; j <= n; j += 1) {
        const cost =
          aa[i - 1] === bb[j - 1] ? 0 : 1;
        dp[i][j] = Math.min(
          dp[i - 1][j] + 1,
          dp[i][j - 1] + 1,
          dp[i - 1][j - 1] + cost,
        );
      }
    }
    return dp[m][n];
  }

  private async resolveDefaultWorksheet(clientId: string) {
    const row = await this.prisma.worksheet.findFirst({
      where: {
        clientId,
        isDeleted: false,
      },
      orderBy: [{ updatedAt: 'desc' }],
      select: { id: true, name: true },
    });
    if (!row) {
      throw new BadRequestException(
        'No active worksheet found in this workspace for task creation',
      );
    }
    return row;
  }

  private async pickAvailableEmailProvider(
    clientId: string,
  ): Promise<'GMAIL' | 'OUTLOOK' | null> {
    const connection = await this.prisma.integrationConnection.findFirst({
      where: {
        clientId,
        provider: {
          in: [IntegrationProvider.GMAIL, IntegrationProvider.OUTLOOK],
        },
      },
      orderBy: { updatedAt: 'desc' },
      select: { provider: true },
    });
    if (!connection) return null;
    return connection.provider === IntegrationProvider.OUTLOOK
      ? 'OUTLOOK'
      : 'GMAIL';
  }

  private resolveEmailProvider(value: unknown): 'GMAIL' | 'OUTLOOK' | null {
    const normalized = this.asTrimmedString(value)?.toUpperCase();
    if (normalized === 'GMAIL' || normalized === 'OUTLOOK') {
      return normalized;
    }
    return null;
  }

  private resolveTaskStatus(value: unknown): TaskStatus {
    const normalized = this.asTrimmedString(value)?.toUpperCase();
    return Object.values(TaskStatus).includes(normalized as TaskStatus)
      ? (normalized as TaskStatus)
      : TaskStatus.TODO;
  }

  private resolveTaskPriority(value: unknown): TaskPriority {
    const normalized = this.asTrimmedString(value)?.toUpperCase();
    return Object.values(TaskPriority).includes(normalized as TaskPriority)
      ? (normalized as TaskPriority)
      : TaskPriority.MEDIUM;
  }

  private resolveEntityType(value: unknown): CrmEntityTypeV2 {
    const normalized = this.asTrimmedString(value)?.toUpperCase();
    return Object.values(CrmEntityTypeV2).includes(
      normalized as CrmEntityTypeV2,
    )
      ? (normalized as CrmEntityTypeV2)
      : CrmEntityTypeV2.COMPANY;
  }

  private resolveEntityStatus(value: unknown): CrmEntityStatusV2 {
    const normalized = this.asTrimmedString(value)?.toUpperCase();
    return Object.values(CrmEntityStatusV2).includes(
      normalized as CrmEntityStatusV2,
    )
      ? (normalized as CrmEntityStatusV2)
      : CrmEntityStatusV2.ACTIVE;
  }

  private asTrimmedString(value: unknown): string | null {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  }

  private asStringArray(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return [
      ...new Set(
        value
          .map((item) => (typeof item === 'string' ? item.trim() : ''))
          .filter(Boolean),
      ),
    ];
  }

  private toDateOrNull(value: unknown): Date | null {
    if (typeof value !== 'string' || !value.trim()) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  private parseJson<T>(raw: string): T | null {
    const trimmed = raw.trim();
    const fenced =
      trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim() ?? '';
    const candidate = fenced || trimmed;
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start === -1 || end <= start) return null;
    const block = candidate.slice(start, end + 1);
    try {
      return JSON.parse(block) as T;
    } catch {
      return null;
    }
  }

  private extractQuoted(value: string): string | null {
    return (
      value.match(/[""](.+?)[""]/)?.[1]?.trim() ||
      value.match(/'(.+?)'/)?.[1]?.trim() ||
      null
    );
  }

  private extractNamedValue(value: string, pattern: RegExp): string | null {
    const match = value.match(pattern)?.[1]?.trim();
    return match || null;
  }

  private extractEmail(value: string): string | null {
    return value.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] ?? null;
  }

  private parseRelativeDate(value: string): string | null {
    const lower = value.toLowerCase();
    const now = new Date();
    if (lower.includes('tomorrow')) {
      now.setDate(now.getDate() + 1);
      return now.toISOString();
    }
    if (lower.includes('today')) {
      return now.toISOString();
    }
    if (lower.includes('next week')) {
      now.setDate(now.getDate() + 7);
      return now.toISOString();
    }
    return null;
  }

  private extractTaskCount(value: string): number {
    const nearTasks = value.match(/\b(\d{1,3})\s+(?:tasks?|task\b)/i);
    if (nearTasks) {
      return this.resolveTaskBatchCount(Number(nearTasks[1]));
    }
    const numeric = value.match(/\b(\d{1,3})\b/);
    if (numeric) {
      return this.resolveTaskBatchCount(Number(numeric[1]));
    }
    const lower = value.toLowerCase();
    const words: Array<[RegExp, number]> = [
      [/\bone\b/, 1],
      [/\btwo\b|\bdo\b/, 2],
      [/\bthree\b|\bteen\b/, 3],
      [/\bfour\b|\bchar\b|\bchaar\b/, 4],
      [/\bfive\b|\bpanch\b|\bpaanch\b/, 5],
      [/\bsix\b|\bche\b|\bchhe\b/, 6],
      [/\bseven\b|\bsaat\b/, 7],
      [/\beight\b|\baath\b/, 8],
      [/\bnine\b|\bnau\b/, 9],
      [/\bten\b|\bdas\b/, 10],
    ];
    for (const [pattern, count] of words) {
      if (pattern.test(lower)) return count;
    }
    return 1;
  }

  private resolveTaskBatchCount(value: unknown): number {
    const numberValue =
      typeof value === 'number'
        ? value
        : typeof value === 'string'
          ? Number.parseInt(value, 10)
          : Number.NaN;
    if (!Number.isFinite(numberValue) || numberValue <= 1) return 1;
    return Math.min(Math.max(Math.floor(numberValue), 1), 50);
  }
}
