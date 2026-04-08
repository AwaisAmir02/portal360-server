import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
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
import { CreateWorkflowDto } from './dto/create-workflow.dto';
import { GenerateWorkflowFromPromptDto } from './dto/generate-workflow-from-prompt.dto';
import { RunWorkflowPromptDto } from './dto/run-workflow-prompt.dto';
import { RunWorkflowDto } from './dto/run-workflow.dto';
import { UpdateWorkflowDto } from './dto/update-workflow.dto';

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
  nodes: WorkflowNode[];
  edges?: WorkflowEdge[];
};

type PromptActionPlan = {
  intent:
    | 'create_task'
    | 'create_entity'
    | 'create_worksheet'
    | 'send_chat_message'
    | 'send_email';
  summary: string;
  parameters: Record<string, unknown>;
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
  constructor(
    private readonly prisma: PrismaService,
    private readonly azureOpenAi: AzureOpenAiService,
    private readonly chatService: ChatService,
    private readonly emailSendService: EmailSendService,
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
    return this.prisma.workflowAutomation.findMany({
      where: { clientId, status: { not: WorkflowAutomationStatus.ARCHIVED } },
      orderBy: { updatedAt: 'desc' },
      include: {
        runs: {
          take: 5,
          orderBy: { startedAt: 'desc' },
        },
      },
    });
  }

  async create(actor: AuthenticatedUser, dto: CreateWorkflowDto) {
    const clientId = await this.assertWorkspaceMember(actor);
    const normalized = this.normalizeWorkflowShape(dto.nodes, dto.edges);
    return this.prisma.workflowAutomation.create({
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
  }

  async update(
    actor: AuthenticatedUser,
    workflowId: string,
    dto: UpdateWorkflowDto,
  ) {
    const clientId = await this.assertWorkspaceMember(actor);
    await this.getWorkflowOrThrow(clientId, workflowId);
    const normalized =
      dto.nodes || dto.edges
        ? this.normalizeWorkflowShape(dto.nodes ?? [], dto.edges)
        : null;
    return this.prisma.workflowAutomation.update({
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
  }

  async archive(actor: AuthenticatedUser, workflowId: string) {
    const clientId = await this.assertWorkspaceMember(actor);
    await this.getWorkflowOrThrow(clientId, workflowId);
    return this.prisma.workflowAutomation.update({
      where: { id: workflowId },
      data: { status: WorkflowAutomationStatus.ARCHIVED },
    });
  }

  async generateDraftFromPrompt(
    actor: AuthenticatedUser,
    dto: GenerateWorkflowFromPromptDto,
  ) {
    const clientId = await this.assertWorkspaceMember(actor);
    const draft =
      (await this.generateDraftWithAi(dto.prompt, dto.triggerType)) ??
      this.heuristicDraftFromPrompt(dto.prompt, dto.triggerType);
    const normalized = this.normalizeWorkflowShape(draft.nodes, draft.edges);
    if (!dto.saveDraft) {
      return {
        saved: false,
        draft: {
          ...draft,
          nodes: normalized.nodes,
          edges: normalized.edges,
        },
      };
    }
    const created = await this.prisma.workflowAutomation.create({
      data: {
        clientId,
        createdById: actor.userId,
        name: draft.name,
        description: draft.description,
        status: WorkflowAutomationStatus.DRAFT,
        triggerType: draft.triggerType,
        triggerConfig: {} as Prisma.InputJsonValue,
        sourcePrompt: dto.prompt.trim(),
        nodes: normalized.nodes as Prisma.InputJsonValue,
        edges: normalized.edges as Prisma.InputJsonValue,
      },
    });
    return { saved: true, workflow: created };
  }

  async runPrompt(actor: AuthenticatedUser, dto: RunWorkflowPromptDto) {
    const clientId = await this.assertWorkspaceMember(actor);
    const plan =
      (await this.interpretPromptWithAi(dto.prompt)) ??
      this.heuristicPromptAction(dto.prompt);
    if (!plan) {
      throw new BadRequestException(
        'Could not understand that automation prompt yet. Try being more explicit about the action you want.',
      );
    }
    if (dto.dryRun) {
      return { executed: false, plan };
    }

    const run = await this.prisma.workflowAutomationRun.create({
      data: {
        clientId,
        startedById: actor.userId,
        status: WorkflowRunStatus.RUNNING,
        triggerType: WorkflowTriggerType.MANUAL,
        sourcePrompt: dto.prompt.trim(),
        input: { prompt: dto.prompt.trim() } as Prisma.InputJsonValue,
      },
    });

    try {
      const result = await this.executeActionPlan(actor, clientId, plan);
      await this.prisma.workflowAutomationRun.update({
        where: { id: run.id },
        data: {
          status: WorkflowRunStatus.SUCCEEDED,
          output: result as Prisma.InputJsonValue,
          finishedAt: new Date(),
        },
      });
      return {
        executed: true,
        runId: run.id,
        plan,
        result,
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

  async runSavedWorkflow(
    actor: AuthenticatedUser,
    workflowId: string,
    dto: RunWorkflowDto,
  ) {
    const clientId = await this.assertWorkspaceMember(actor);
    const workflow = await this.getWorkflowOrThrow(clientId, workflowId);
    return this.executeWorkflowDefinition(actor, workflow, {
      triggerType: WorkflowTriggerType.MANUAL,
      input: dto.input ?? {},
      eventKey: 'manual.run',
    });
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
    const workflows = await this.prisma.workflowAutomation.findMany({
      where: {
        clientId,
        status: WorkflowAutomationStatus.ACTIVE,
        triggerType: WorkflowTriggerType.TASK_CREATED,
      },
    });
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

  private async executeWorkflowDefinition(
    actor: AuthenticatedUser,
    workflow: {
      id: string;
      clientId: string;
      name: string;
      triggerType: WorkflowTriggerType;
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
      case 'create_entity':
        return this.actionCreateEntity(actor, clientId, config);
      case 'create_worksheet':
        return this.actionCreateWorksheet(actor, clientId, config);
      case 'send_chat_message':
        return this.actionSendChatMessage(actor, clientId, config);
      case 'send_email':
        return this.actionSendEmail(actor, clientId, config);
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
    const title = this.asTrimmedString(config.title) || 'New task';
    const worksheet = await this.resolveWorksheet(
      clientId,
      this.asTrimmedString(config.worksheetId),
      this.asTrimmedString(config.worksheetName),
    );
    const assigneeIds = this.asStringArray(config.assignedToIds);
    const dueDate = this.toDateOrNull(config.dueDate);
    const task = await this.prisma.$transaction(async (tx) => {
      const created = await tx.task.create({
        data: {
          title,
          description: this.asTrimmedString(config.description) || null,
          status: this.resolveTaskStatus(config.status),
          priority: this.resolveTaskPriority(config.priority),
          dueDate,
          startDate: this.toDateOrNull(config.startDate),
          endDate: this.toDateOrNull(config.endDate),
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
    return {
      kind: 'task',
      id: task.id,
      title: task.title,
      worksheetId: worksheet.id,
      worksheetName: worksheet.name,
    };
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

  private async executeActionPlan(
    actor: AuthenticatedUser,
    clientId: string,
    plan: PromptActionPlan,
  ) {
    switch (plan.intent) {
      case 'create_task':
        return this.actionCreateTask(actor, clientId, plan.parameters);
      case 'create_entity':
        return this.actionCreateEntity(actor, clientId, plan.parameters);
      case 'create_worksheet':
        return this.actionCreateWorksheet(actor, clientId, plan.parameters);
      case 'send_chat_message':
        return this.actionSendChatMessage(actor, clientId, plan.parameters);
      case 'send_email':
        return this.actionSendEmail(actor, clientId, plan.parameters);
      default:
        throw new BadRequestException('Unsupported prompt action');
    }
  }

  private async interpretPromptWithAi(
    prompt: string,
  ): Promise<PromptActionPlan | null> {
    if (!this.azureOpenAi.isConfigured()) return null;
    const raw = await this.azureOpenAi.chat({
      temperature: 0.1,
      maxTokens: 700,
      messages: [
        {
          role: 'system',
          content: [
            'Convert the user request into one Portal360 action.',
            'Allowed intents: create_task, create_entity, create_worksheet, send_chat_message, send_email.',
            'Return strict JSON only: {"intent":"...","summary":"...","parameters":{...}}.',
            'Use worksheetName instead of worksheetId when only the worksheet name is mentioned.',
            'Use ISO timestamps only when the user clearly specified a date; otherwise omit dates.',
          ].join(' '),
        },
        {
          role: 'user',
          content: prompt.trim(),
        },
      ],
    });
    return this.parseJson<PromptActionPlan>(raw);
  }

  private async generateDraftWithAi(
    prompt: string,
    triggerType?: WorkflowTriggerType,
  ): Promise<DraftPayload | null> {
    if (!this.azureOpenAi.isConfigured()) return null;
    const raw = await this.azureOpenAi.chat({
      temperature: 0.2,
      maxTokens: 900,
      messages: [
        {
          role: 'system',
          content: [
            'Design a Portal360 workflow draft from the prompt.',
            'Allowed trigger types: MANUAL, TASK_CREATED.',
            'Allowed action keys: create_task, create_entity, create_worksheet, send_chat_message, send_email.',
            'Return strict JSON only: {"name":"...","description":"...","triggerType":"MANUAL","nodes":[...],"edges":[...]}.',
            'Each node must have id, type, label, optional actionKey, optional config, optional order.',
            'Include one trigger node first, then one or more action nodes.',
            triggerType
              ? `Force triggerType to ${triggerType}.`
              : 'Infer triggerType from the prompt.',
          ].join(' '),
        },
        {
          role: 'user',
          content: prompt.trim(),
        },
      ],
    });
    return this.parseJson<DraftPayload>(raw);
  }

  private heuristicPromptAction(prompt: string): PromptActionPlan | null {
    const normalized = prompt.trim();
    const lower = normalized.toLowerCase();
    if (lower.includes('create task')) {
      const title =
        this.extractQuoted(normalized) ||
        this.extractNamedValue(
          normalized,
          /task(?: called| named| titled)?\s+(.+?)(?:\s+in\s+.+worksheet|\s+due\s+.+|$)/i,
        ) ||
        'New task';
      const worksheetName = this.extractNamedValue(
        normalized,
        /in\s+(.+?)\s+worksheet/i,
      );
      return {
        intent: 'create_task',
        summary: `Create task ${title}`,
        parameters: {
          title,
          worksheetName,
          dueDate: this.parseRelativeDate(normalized),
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
          /subject\s+["“]?(.+?)["”]?(?:\s+body|\s*$)/i,
        ) || 'Portal360 update';
      const bodyText =
        this.extractNamedValue(normalized, /body\s+["“]?(.+?)["”]?$/i) ||
        this.extractQuoted(normalized) ||
        'Portal360 automated update';
      if (!to) return null;
      return {
        intent: 'send_email',
        summary: `Send email to ${to}`,
        parameters: { to, subject, bodyText },
      };
    }
    if (lower.includes('send message') || lower.includes('post message')) {
      const body =
        this.extractQuoted(normalized) ||
        this.extractNamedValue(
          normalized,
          /(?:send|post) message(?: saying)?\s+(.+)$/i,
        ) ||
        'Portal360 automated message';
      return {
        intent: 'send_chat_message',
        summary: 'Send chat message',
        parameters: { body },
      };
    }
    return null;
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
    const workflow = await this.prisma.workflowAutomation.findFirst({
      where: { id: workflowId, clientId },
    });
    if (!workflow) {
      throw new NotFoundException('Workflow not found');
    }
    return workflow;
  }

  private async resolveWorksheet(
    clientId: string,
    worksheetId?: string | null,
    worksheetName?: string | null,
  ) {
    if (worksheetId?.trim()) {
      const row = await this.prisma.worksheet.findFirst({
        where: {
          id: worksheetId.trim(),
          clientId,
          isDeleted: false,
        },
        select: { id: true, name: true },
      });
      if (row) return row;
    }
    if (worksheetName?.trim()) {
      const exact = await this.prisma.worksheet.findFirst({
        where: {
          clientId,
          isDeleted: false,
          name: { equals: worksheetName.trim(), mode: 'insensitive' },
        },
        select: { id: true, name: true },
      });
      if (exact) return exact;
      const fuzzy = await this.prisma.worksheet.findFirst({
        where: {
          clientId,
          isDeleted: false,
          name: { contains: worksheetName.trim(), mode: 'insensitive' },
        },
        select: { id: true, name: true },
        orderBy: { createdAt: 'desc' },
      });
      if (fuzzy) return fuzzy;
    }
    throw new BadRequestException(
      'Could not resolve the target worksheet for this automation',
    );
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
    const block =
      raw.match(/```json\s*([\s\S]*?)\s*```/i)?.[1] ??
      raw.match(/\{[\s\S]*\}/)?.[0];
    if (!block) return null;
    try {
      return JSON.parse(block) as T;
    } catch {
      return null;
    }
  }

  private extractQuoted(value: string): string | null {
    return (
      value.match(/["“](.+?)["”]/)?.[1]?.trim() ||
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
}
