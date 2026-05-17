import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  forwardRef,
} from '@nestjs/common';
import { WorkflowAutomationService } from '../modules/workflow-automation/workflow-automation.service';
import { UserRole } from '@prisma/client';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import type { ListChatQueryDto } from './dto/list-chat-query.dto';
import type { PostChatMessageDto } from './dto/post-chat-message.dto';

const userMini = {
  select: { id: true, email: true, fullName: true },
} as const;

const replyToInclude = {
  select: {
    id: true,
    body: true,
    userId: true,
    user: { select: { id: true, fullName: true, email: true } },
  },
} as const;
const CHAT_RICH_PREFIX = 'chat_rich:v1:';

@Injectable()
export class ChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    @Inject(forwardRef(() => WorkflowAutomationService))
    private readonly workflowAutomation: WorkflowAutomationService,
  ) { }

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId) {
      throw new ForbiddenException('Client context required for chat');
    }
    return actor.clientId;
  }

  async list(actor: AuthenticatedUser, query?: ListChatQueryDto) {
    const clientId = this.requireClient(actor);
    const roomKey = query?.roomKey?.trim() || 'general';
    const limit = query?.limit ?? 50;
    const before = query?.before ? new Date(query.before) : null;
    if (before && Number.isNaN(before.getTime())) {
      throw new BadRequestException('Invalid before cursor');
    }

    const rows = await this.prisma.tenantChatMessage.findMany({
      where: {
        clientId,
        roomKey,
        ...(before ? { createdAt: { lt: before } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: { user: userMini, replyTo: replyToInclude },
    });

    return { roomKey, messages: rows.reverse() };
  }

  async post(actor: AuthenticatedUser, dto: PostChatMessageDto) {
    const clientId = this.requireClient(actor);
    if (actor.role === UserRole.ADMIN) {
      throw new ForbiddenException('Platform admin has no tenant chat');
    }

    const hasAttachments = (dto.attachments ?? []).some(
      (a) => a.fileName?.trim() && a.fileUrl?.trim(),
    );
    if (!dto.body?.trim() && !hasAttachments) {
      throw new BadRequestException('Message body or attachment is required');
    }

    const roomKey = dto.roomKey?.trim() || 'general';
    const encodedBody = this.encodeMessageBody(dto);
    const row = await this.prisma.tenantChatMessage.create({
      data: {
        clientId,
        userId: actor.userId,
        roomKey,
        body: encodedBody,
        ...(dto.replyToId ? { replyToId: dto.replyToId } : {}),
      },
      include: { user: userMini, replyTo: replyToInclude },
    });

    await this.broadcastMessage(clientId, row);
    void this.workflowAutomation.dispatchChatMessageAutomation(
      clientId,
      actor.userId,
      { id: row.id, roomKey, body: row.body },
    );

    const fileAttachments = (dto.attachments ?? []).filter(
      (a) => a.fileUrl?.trim() && a.fileName?.trim(),
    );
    if (fileAttachments.length > 0) {
      void this.saveChatFilesToFileCenter(actor.userId, fileAttachments);
    }

    return row;
  }

  async exportCsv(actor: AuthenticatedUser, query?: ListChatQueryDto): Promise<string> {
    const clientId = this.requireClient(actor);
    const roomKey = query?.roomKey?.trim() || 'general';
    const rows = await this.prisma.tenantChatMessage.findMany({
      where: { clientId, roomKey },
      orderBy: { createdAt: 'asc' },
      take: 5000,
      include: { user: userMini },
    });

    const escape = (v: string) => `"${v.replace(/"/g, '""').replace(/\n/g, ' ')}"`;
    const header = 'Date,Sender,Message';
    const lines = rows.map((m) => {
      const sender = m.user?.fullName?.trim() || m.user?.email || 'Unknown';
      const body = m.body.startsWith('chat_rich:v1:')
        ? (() => { try { return (JSON.parse(m.body.slice('chat_rich:v1:'.length)) as { body?: string })?.body ?? m.body; } catch { return m.body; } })()
        : m.body;
      return [
        escape(new Date(m.createdAt).toISOString()),
        escape(sender),
        escape(body),
      ].join(',');
    });
    return [header, ...lines].join('\n');
  }

  private encodeMessageBody(dto: PostChatMessageDto): string {
    const body = (dto.body ?? '').trim();
    const attachments = (dto.attachments ?? [])
      .map((a) => ({
        fileName: a.fileName?.trim() || '',
        fileUrl: a.fileUrl?.trim() || '',
        mimeType: a.mimeType?.trim() || null,
        sizeBytes:
          typeof a.sizeBytes === 'number' && Number.isFinite(a.sizeBytes)
            ? a.sizeBytes
            : null,
      }))
      .filter((a) => a.fileName && a.fileUrl)
      .slice(0, 5);
    const messageType =
      dto.messageType === 'file' || dto.messageType === 'voice'
        ? dto.messageType
        : attachments.length > 0
          ? 'file'
          : 'text';
    if (attachments.length === 0 && messageType === 'text') {
      if (!body) {
        throw new BadRequestException('Message body is required');
      }
      return body;
    }
    return `${CHAT_RICH_PREFIX}${JSON.stringify({
      body,
      messageType,
      attachments,
    })}`;
  }

  /** Used by Socket.IO `chat:send` (same persistence + fan-out). */
  async postFromSocket(
    clientId: string,
    userId: string,
    text: string,
    roomKey = 'general',
  ) {
    const row = await this.prisma.tenantChatMessage.create({
      data: {
        clientId,
        userId,
        roomKey: roomKey.trim() || 'general',
        body: text.trim(),
      },
      include: { user: userMini },
    });
    await this.broadcastMessage(clientId, row);
    void this.workflowAutomation.dispatchChatMessageAutomation(clientId, userId, {
      id: row.id,
      roomKey: row.roomKey,
      body: row.body,
    });
    return row;
  }

  private async getOrCreateChatSharedFolder(userId: string): Promise<string> {
    const existing = await this.prisma.userPersonalFolder.findFirst({
      where: { userId, name: 'Chat Shared Files' },
      select: { id: true },
    });
    if (existing) return existing.id;
    const created = await this.prisma.userPersonalFolder.create({
      data: { userId, name: 'Chat Shared Files', colorKey: 'violet' },
    });
    return created.id;
  }

  private async saveChatFilesToFileCenter(
    userId: string,
    attachments: Array<{ fileName: string; fileUrl: string; mimeType?: string; sizeBytes?: number }>,
  ): Promise<void> {
    try {
      const folderId = await this.getOrCreateChatSharedFolder(userId);
      for (const a of attachments) {
        await this.prisma.userPersonalFile.create({
          data: {
            userId,
            folderId,
            fileName: a.fileName.trim(),
            fileUrl: a.fileUrl.trim(),
            mimeType: a.mimeType?.trim() ?? null,
            sizeBytes: typeof a.sizeBytes === 'number' ? a.sizeBytes : null,
          },
        });
      }
    } catch {
      // Non-fatal: file center save must not block chat
    }
  }

  private async broadcastMessage(
    clientId: string,
    row: {
      id: string;
      userId: string;
      body: string;
      roomKey: string;
      createdAt: Date;
      user: { id: string; email: string; fullName: string | null };
    },
  ) {
    const chatPayload = {
      id: row.id,
      userId: row.userId,
      text: row.body,
      roomKey: row.roomKey,
      sentAt: row.createdAt.toISOString(),
      user: row.user,
    };
    /** Socket.IO: publish so every API instance emits `chat:message` (Redis or in-process fallback). */
    await this.redis.publishWs({
      event: 'chat:message',
      clientId,
      payload: chatPayload as unknown as Record<string, unknown>,
    });
    const preview =
      row.body.length > 160 ? `${row.body.slice(0, 157)}…` : row.body;
    const fromName =
      row.user.fullName?.trim() ||
      row.user.email?.split('@')[0] ||
      'Someone';
    await this.redis.publishWs({
      event: 'notification',
      clientId,
      payload: {
        title: 'Team chat',
        body: `${fromName}: ${preview}`,
        event: 'chat_message',
        meta: { roomKey: row.roomKey },
      },
    });
  }
}
