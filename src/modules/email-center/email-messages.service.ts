import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CrmActivityStatusV2,
  EmailAccountStatus,
  EmailFolder,
  Prisma,
  SharedMailboxType,
  TaskStatus,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { isClientPortalUser } from '../../common/utils/tenant-member-policy.util';
import { PrismaService } from '../../prisma/prisma.service';
import { WorkflowAutomationService } from '../workflow-automation/workflow-automation.service';
import { AzureOpenAiService } from '../../common/services/azure-openai.service';
import { ListEmailMessagesDto } from './dto/list-email-messages.dto';
import { SaveDraftDto } from './dto/save-draft.dto';
import {
  BulkUpdateMessagesDto,
  UpdateMessageDto,
} from './dto/update-message.dto';
import { RedisService } from '../../redis/redis.service';

const MESSAGE_SELECT = {
  id: true,
  accountId: true,
  threadId: true,
  externalId: true,
  externalThreadId: true,
  subject: true,
  snippet: true,
  fromName: true,
  fromAddress: true,
  toAddresses: true,
  ccAddresses: true,
  folder: true,
  isRead: true,
  isStarred: true,
  isPinned: true,
  isFlagged: true,
  isPrivate: true,
  status: true,
  hasAttachments: true,
  receivedAt: true,
  sentAt: true,
  assignedToId: true,
  crmEntityId: true,
  createdAt: true,
  tags: {
    select: {
      tag: { select: { id: true, name: true, color: true } },
    },
  },
  account: {
    select: { emailAddress: true, provider: true, displayName: true },
  },
  assignedTo: {
    select: { id: true, firstName: true, lastName: true, email: true },
  },
} as const;

@Injectable()
export class EmailMessagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workflowAutomation: WorkflowAutomationService,
    private readonly azureOpenAi: AzureOpenAiService,
    private readonly redis: RedisService,
  ) {}

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId)
      throw new ForbiddenException('Client context required');
    return actor.clientId;
  }

  private async visibleMessageScope(
    actor: AuthenticatedUser,
  ): Promise<Prisma.EmailMessageWhereInput> {
    // CLIENT_PORTAL users only ever see mail on their own connected account.
    // The org-visible / shared-mailbox / CRM-mapped branches below are
    // explicitly for tenant staff — exposing them would surface staff inboxes
    // (or the shared mailbox queue) to an external customer.
    if (await isClientPortalUser(actor, this.prisma)) {
      return { account: { userId: actor.userId } };
    }
    return {
      OR: [
        { account: { userId: actor.userId } },
        { account: { orgVisible: true } },
        { account: { sharedMailboxId: { not: null } } },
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

  private async requireManageableMessage(
    actor: AuthenticatedUser,
    messageId: string,
  ) {
    const clientId = this.requireClient(actor);
    const scope = await this.visibleMessageScope(actor);
    const message = await this.prisma.emailMessage.findFirst({
      where: {
        AND: [{ id: messageId }, { clientId }, scope],
      },
      select: {
        id: true,
        externalId: true,
        receivedAt: true,
        crmEntityId: true,
      },
    });
    if (!message) throw new NotFoundException('Message not found');
    return message;
  }

  private async getDefaultAccountId(
    clientId: string,
    userId: string,
  ): Promise<string | null> {
    const account = await this.prisma.emailAccount.findFirst({
      where: {
        clientId,
        userId,
        isDefault: true,
        status: { not: EmailAccountStatus.DISCONNECTED },
      },
      select: { id: true },
    });
    if (account?.id) return account.id;

    const fallbackAccount = await this.prisma.emailAccount.findFirst({
      where: {
        clientId,
        userId,
        status: { not: EmailAccountStatus.DISCONNECTED },
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    return fallbackAccount?.id ?? null;
  }

  private normalizeAddresses(addresses?: string[]) {
    return [
      ...new Set(
        (addresses ?? []).map((value) => value.trim()).filter(Boolean),
      ),
    ];
  }

  private stripHtml(html?: string | null) {
    if (!html) return '';
    return html
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  async list(actor: AuthenticatedUser, dto: ListEmailMessagesDto) {
    const clientId = this.requireClient(actor);
    const skip = ((dto.page ?? 1) - 1) * (dto.pageSize ?? 30);
    const take = dto.pageSize ?? 30;
    const orderByField = dto.sortBy ?? 'receivedAt';
    const orderByDirection = dto.sortDir ?? 'desc';
    const and: Prisma.EmailMessageWhereInput[] = [
      { clientId },
      { folder: dto.folder ?? EmailFolder.INBOX },
      await this.visibleMessageScope(actor),
    ];

    const where: Prisma.EmailMessageWhereInput = {
      AND: and,
    };

    if (dto.accountId) {
      where.accountId = dto.accountId;
    } else if (!dto.sharedMailboxId && !dto.mailboxScope) {
      const defaultAccountId = await this.getDefaultAccountId(
        clientId,
        actor.userId,
      );
      if (defaultAccountId) {
        where.accountId = defaultAccountId;
      }
    }

    if (dto.unreadOnly) where.isRead = false;
    if (dto.starredOnly) where.isStarred = true;
    if (dto.from) {
      where.fromAddress = { contains: dto.from, mode: 'insensitive' };
    }
    if (dto.tagId) {
      where.tags = { some: { tagId: dto.tagId } };
    }
    if (dto.q) {
      and.push({
        OR: [
          { subject: { contains: dto.q, mode: 'insensitive' } },
          { snippet: { contains: dto.q, mode: 'insensitive' } },
          { fromAddress: { contains: dto.q, mode: 'insensitive' } },
          { fromName: { contains: dto.q, mode: 'insensitive' } },
        ],
      });
    }
    if (dto.sharedMailboxId) {
      where.account = { sharedMailboxId: dto.sharedMailboxId };
    } else if (dto.mailboxScope === 'shared') {
      and.push({ account: { sharedMailboxId: { not: null } } });
    } else if (dto.mailboxScope === 'accounts') {
      and.push({ account: { sharedMailboxId: null } });
    }

    const [messages, total, unreadCount] = await this.prisma.$transaction([
      this.prisma.emailMessage.findMany({
        where,
        select: MESSAGE_SELECT,
        orderBy: { [orderByField]: orderByDirection },
        skip,
        take,
      }),
      this.prisma.emailMessage.count({ where }),
      this.prisma.emailMessage.count({
        where: { ...where, isRead: false },
      }),
    ]);

    return {
      data: messages.map((m) => ({
        ...m,
        tags: m.tags.map((t) => t.tag),
      })),
      total,
      unreadCount,
      page: dto.page ?? 1,
      pageSize: take,
      totalPages: Math.ceil(total / take),
    };
  }

  async getDetail(actor: AuthenticatedUser, messageId: string) {
    const clientId = this.requireClient(actor);
    const scope = await this.visibleMessageScope(actor);
    const message = await this.prisma.emailMessage.findFirst({
      where: {
        AND: [{ id: messageId }, { clientId }, scope],
      },
      include: {
        tags: { include: { tag: true } },
        account: {
          select: { emailAddress: true, provider: true, displayName: true },
        },
        assignedTo: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
        thread: { select: { id: true, subject: true, messageCount: true } },
      },
    });
    if (!message) throw new NotFoundException('Message not found');

    if (!message.isRead) {
      await this.prisma.emailMessage.update({
        where: { id: messageId },
        data: { isRead: true },
      });
    }

    return { ...message, tags: message.tags.map((t) => t.tag) };
  }

  async update(
    actor: AuthenticatedUser,
    messageId: string,
    dto: UpdateMessageDto,
  ) {
    await this.requireManageableMessage(actor, messageId);

    const updated = await this.prisma.emailMessage.update({
      where: { id: messageId },
      data: {
        ...(dto.isRead !== undefined && { isRead: dto.isRead }),
        ...(dto.isStarred !== undefined && { isStarred: dto.isStarred }),
        ...(dto.isPinned !== undefined && { isPinned: dto.isPinned }),
        ...(dto.isFlagged !== undefined && { isFlagged: dto.isFlagged }),
        ...(dto.isPrivate !== undefined && { isPrivate: dto.isPrivate }),
        ...(dto.folder !== undefined && { folder: dto.folder }),
        ...(dto.status !== undefined && { status: dto.status }),
        ...(dto.assignedToId !== undefined && {
          assignedToId: dto.assignedToId,
        }),
        ...(dto.internalNote !== undefined && {
          internalNote: dto.internalNote,
        }),
        ...(dto.crmEntityId !== undefined && { crmEntityId: dto.crmEntityId }),
      },
      select: MESSAGE_SELECT,
    });
    return { ...updated, tags: updated.tags.map((t) => t.tag) };
  }

  async bulkUpdate(actor: AuthenticatedUser, dto: BulkUpdateMessagesDto) {
    const clientId = this.requireClient(actor);
    const data: Prisma.EmailMessageUpdateManyMutationInput = {};
    if (dto.isRead !== undefined) data.isRead = dto.isRead;
    if (dto.folder !== undefined) data.folder = dto.folder;

    const scope = await this.visibleMessageScope(actor);
    await this.prisma.emailMessage.updateMany({
      where: {
        clientId,
        AND: [scope],
        ...(dto.messageIds?.length ? { id: { in: dto.messageIds } } : {}),
      },
      data,
    });
    return { success: true };
  }

  async trash(actor: AuthenticatedUser, messageId: string) {
    return this.update(actor, messageId, { folder: EmailFolder.TRASH });
  }

  async addTag(actor: AuthenticatedUser, messageId: string, tagId: string) {
    const clientId = this.requireClient(actor);
    await this.requireManageableMessage(actor, messageId);
    const tag = await this.prisma.emailTag.findFirst({
      where: { id: tagId, clientId },
    });
    if (!tag) throw new NotFoundException('Tag not found');

    await this.prisma.emailMessageTag.upsert({
      where: { messageId_tagId: { messageId, tagId } },
      create: { messageId, tagId },
      update: {},
    });
    return { success: true };
  }

  async removeTag(actor: AuthenticatedUser, messageId: string, tagId: string) {
    await this.requireManageableMessage(actor, messageId);
    await this.prisma.emailMessageTag.deleteMany({
      where: { messageId, tagId },
    });
    return { success: true };
  }

  async saveDraft(actor: AuthenticatedUser, dto: SaveDraftDto) {
    const clientId = this.requireClient(actor);
    const account = await this.prisma.emailAccount.findFirst({
      where: {
        id: dto.accountId,
        clientId,
        OR: [
          { userId: actor.userId },
          { allowOrgSend: true },
          { orgVisible: true },
        ],
      },
      select: {
        id: true,
        emailAddress: true,
        displayName: true,
      },
    });
    if (!account) throw new NotFoundException('Email account not found');

    const toAddresses = this.normalizeAddresses(dto.to);
    const ccAddresses = this.normalizeAddresses(dto.cc);
    const bccAddresses = this.normalizeAddresses(dto.bcc);
    const bodyHtml = dto.bodyHtml?.trim() || null;
    const bodyText = dto.bodyText?.trim() || this.stripHtml(bodyHtml) || null;
    const attachments = [
      ...(dto.attachmentUrls ?? []).map((fileUrl) => ({
        kind: 'file-center',
        id: `fc:${fileUrl}`,
        fileUrl,
      })),
      ...(dto.attachmentFiles ?? []).map((file) => ({
        kind: 'local',
        ...file,
      })),
    ];
    const subject = dto.subject?.trim() || '(no subject)';
    const snippet =
      (bodyText ?? this.stripHtml(bodyHtml)).slice(0, 240) || null;

    if (dto.draftId) {
      const existing = await this.requireManageableMessage(actor, dto.draftId);
      const updated = await this.prisma.emailMessage.update({
        where: { id: existing.id },
        data: {
          accountId: account.id,
          subject,
          snippet,
          fromName: account.displayName,
          fromAddress: account.emailAddress,
          toAddresses: toAddresses as Prisma.InputJsonValue,
          ccAddresses: ccAddresses as Prisma.InputJsonValue,
          bccAddresses: bccAddresses as Prisma.InputJsonValue,
          bodyHtml,
          bodyText,
          folder: EmailFolder.DRAFT,
          isRead: true,
          hasAttachments: attachments.length > 0,
          attachments: attachments as Prisma.InputJsonValue,
        },
        select: { id: true },
      });
      return updated;
    }

    return this.prisma.emailMessage.create({
      data: {
        clientId,
        accountId: account.id,
        externalId: `draft_${randomUUID()}`,
        subject,
        snippet,
        fromName: account.displayName,
        fromAddress: account.emailAddress,
        toAddresses: toAddresses as Prisma.InputJsonValue,
        ccAddresses: ccAddresses as Prisma.InputJsonValue,
        bccAddresses: bccAddresses as Prisma.InputJsonValue,
        bodyHtml,
        bodyText,
        folder: EmailFolder.DRAFT,
        isRead: true,
        receivedAt: new Date(),
        hasAttachments: attachments.length > 0,
        attachments: attachments as Prisma.InputJsonValue,
      },
      select: { id: true },
    });
  }

  async getUnreadCountByFolder(actor: AuthenticatedUser, accountId?: string) {
    const clientId = this.requireClient(actor);
    const where: Prisma.EmailMessageWhereInput = {
      clientId,
      AND: [await this.visibleMessageScope(actor)],
      isRead: false,
      ...(accountId ? { accountId } : {}),
    };
    const rows = await this.prisma.emailMessage.groupBy({
      by: ['folder'],
      where,
      _count: { id: true },
    });
    return Object.fromEntries(rows.map((r) => [r.folder, r._count.id]));
  }

  async importMessage(data: {
    clientId: string;
    accountId: string;
    externalId: string;
    externalThreadId?: string;
    subject: string;
    snippet?: string;
    fromName?: string;
    fromAddress: string;
    toAddresses: string[];
    ccAddresses?: string[];
    bodyHtml?: string;
    bodyText?: string;
    folder: EmailFolder;
    isRead: boolean;
    receivedAt: Date;
    hasAttachments?: boolean;
    attachments?: object[];
    providerLabels?: string[];
    threadId?: string;
    /** Explicit CRM link (e.g. after send or manual mapping). Overrides shared-mailbox mapping only when set. */
    crmEntityId?: string | null;
  }) {
    const account = await this.prisma.emailAccount.findFirst({
      where: { id: data.accountId, clientId: data.clientId },
      select: {
        userId: true,
        sharedMailbox: {
          select: {
            mailboxType: true,
            crmEntityId: true,
            autoCreateTasks: true,
            defaultTaskAssigneeIds: true,
            defaultTaskDueDays: true,
            defaultTaskBillingType: true,
            defaultTaskValue: true,
            defaultTaskStatus: true,
            defaultTaskPriority: true,
          },
        },
      },
    });
    const sharedMailbox = account?.sharedMailbox;
    const mappedClientId =
      data.crmEntityId !== undefined
        ? data.crmEntityId
        : sharedMailbox?.mailboxType === SharedMailboxType.CLIENT
          ? sharedMailbox.crmEntityId
          : null;

    const existedBefore = await this.prisma.emailMessage.findUnique({
      where: {
        accountId_externalId: {
          accountId: data.accountId,
          externalId: data.externalId,
        },
      },
      select: { id: true },
    });

    const message = await this.prisma.emailMessage.upsert({
      where: {
        accountId_externalId: {
          accountId: data.accountId,
          externalId: data.externalId,
        },
      },
      create: {
        clientId: data.clientId,
        accountId: data.accountId,
        externalId: data.externalId,
        externalThreadId: data.externalThreadId,
        subject: data.subject,
        snippet: data.snippet,
        fromName: data.fromName,
        fromAddress: data.fromAddress,
        toAddresses: data.toAddresses,
        ccAddresses: data.ccAddresses ?? [],
        bodyHtml: data.bodyHtml,
        bodyText: data.bodyText,
        folder: data.folder,
        isRead: data.isRead,
        receivedAt: data.receivedAt,
        hasAttachments: data.hasAttachments ?? false,
        attachments: (data.attachments ?? []) as Prisma.InputJsonValue,
        providerLabels: (data.providerLabels ?? []) as Prisma.InputJsonValue,
        threadId: data.threadId,
        crmEntityId: mappedClientId,
      },
      update: {
        isRead: data.isRead,
        snippet: data.snippet,
        folder: data.folder,
        providerLabels: (data.providerLabels ?? []) as Prisma.InputJsonValue,
        ...(mappedClientId ? { crmEntityId: mappedClientId } : {}),
      },
    });

    if (
      sharedMailbox?.mailboxType === SharedMailboxType.CLIENT &&
      sharedMailbox.autoCreateTasks &&
      mappedClientId &&
      account?.userId
    ) {
      const existingTask = await this.prisma.crmActivityV2.findFirst({
        where: {
          clientId: data.clientId,
          entityId: mappedClientId,
          type: 'TASK',
          metadata: {
            path: ['sourceEmailMessageId'],
            equals: message.id,
          },
        },
        select: { id: true },
      });

      if (!existingTask) {
        const dueDate =
          typeof sharedMailbox.defaultTaskDueDays === 'number'
            ? new Date(
                Date.now() + sharedMailbox.defaultTaskDueDays * 86_400_000,
              )
            : null;
        const status =
          sharedMailbox.defaultTaskStatus === TaskStatus.COMPLETED
            ? CrmActivityStatusV2.COMPLETED
            : CrmActivityStatusV2.OPEN;

        await this.prisma.crmActivityV2.create({
          data: {
            clientId: data.clientId,
            entityId: mappedClientId,
            type: 'TASK',
            title: data.subject || '(no subject)',
            description: data.bodyText ?? data.snippet ?? data.bodyHtml ?? null,
            body: data.bodyHtml ?? data.bodyText ?? data.snippet ?? null,
            dueDate,
            status,
            happenedAt: new Date(),
            createdById: account.userId,
            metadata: {
              source: 'client_shared_mailbox',
              sourceEmailMessageId: message.id,
              sourceMailboxAccountId: data.accountId,
              defaultAssigneeIds: sharedMailbox.defaultTaskAssigneeIds,
              taskBillingType: sharedMailbox.defaultTaskBillingType,
              taskValue: sharedMailbox.defaultTaskValue?.toString() ?? null,
              taskPriority: sharedMailbox.defaultTaskPriority,
              taskStatus: sharedMailbox.defaultTaskStatus,
            },
          },
        });
      }
    }

    const isNewInbox =
      !existedBefore && data.folder === EmailFolder.INBOX && account?.userId;
    if (isNewInbox) {
      void this.workflowAutomation.handleEmailReceived(
        data.clientId,
        account.userId,
        {
          messageId: message.id,
          subject: data.subject,
          snippet: data.snippet ?? null,
          bodyText: data.bodyText ?? null,
          fromAddress: data.fromAddress,
          folder: data.folder,
          crmEntityId: message.crmEntityId ?? mappedClientId,
        },
      );

      // Real-time push: notify connected clients of new email
      void this.redis
        .publishWs({
          event: 'email:new',
          clientId: data.clientId,
          payload: {
            messageId: message.id,
            accountId: data.accountId,
            subject: data.subject,
            fromAddress: data.fromAddress,
            fromName: data.fromName ?? null,
            snippet: data.snippet ?? null,
            receivedAt: data.receivedAt.toISOString(),
            folder: data.folder,
            isRead: data.isRead,
            timestamp: new Date().toISOString(),
          },
        })
        .catch(() => undefined);
    }

    return message;
  }

  async markMessage(
    clientId: string,
    messageId: string,
    data: { markedEntityId: string | null; markLabel: string | null },
  ) {
    const message = await this.prisma.emailMessage.findFirst({
      where: { id: messageId, clientId },
    });
    if (!message) throw new NotFoundException('Message not found');
    return this.prisma.emailMessage.update({
      where: { id: messageId },
      data: {
        markedEntityId: data.markedEntityId,
        markLabel: data.markLabel,
      },
    });
  }

  async draftWithAi(
    clientId: string,
    userId: string,
    opts: {
      prompt: string;
      entityId?: string;
      existingBody?: string;
      tone?: 'professional' | 'friendly' | 'formal';
    },
  ) {
    let entityContext = '';
    if (opts.entityId) {
      const entity = await this.prisma.crmEntityV2.findFirst({
        where: { id: opts.entityId, clientId },
        select: {
          entityName: true,
          entityType: true,
          email: true,
          notes: true,
          activities: {
            orderBy: { happenedAt: 'desc' },
            take: 5,
            select: { title: true, notes: true, happenedAt: true, type: true },
          },
        },
      });
      if (entity) {
        entityContext = `\nClient: ${entity.entityName} (${entity.entityType})\nEmail: ${entity.email ?? 'N/A'}\n`;
        if (entity.notes) entityContext += `Notes: ${entity.notes}\n`;
        if (entity.activities.length > 0) {
          entityContext += `Recent activity:\n${entity.activities.map((a) => `- [${a.type}] ${a.title}: ${a.notes ?? ''}`).join('\n')}\n`;
        }
      }
    }

    const toneInstruction =
      opts.tone === 'formal'
        ? 'Use formal, professional language.'
        : opts.tone === 'friendly'
          ? 'Use a warm, friendly tone.'
          : 'Use clear and professional language.';

    const systemPrompt = `You are an email drafting assistant for an accounting firm. ${toneInstruction} Write only the email body (no subject line, no greeting unless requested). Keep it concise.`;
    const userContent = `${entityContext}\nRequest: ${opts.prompt}${opts.existingBody ? `\n\nExisting draft:\n${opts.existingBody}` : ''}`;

    const draft = await this.azureOpenAi.chat({
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
      maxTokens: 800,
    });

    return { draft };
  }
}
