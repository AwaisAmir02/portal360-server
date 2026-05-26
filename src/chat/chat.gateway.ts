import {
  forwardRef,
  Inject,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
} from '@nestjs/websockets';
import { TenantMemberKind } from '@prisma/client';
import { Server, Socket } from 'socket.io';
import { REDIS_CHANNEL_WS } from '../common/constants/redis.constants';
import { JwtPayload } from '../common/interfaces/jwt-payload.interface';
import { WorkspacePresenceService } from '../common/services/workspace-presence.service';
import { Portal360WsMessage, RedisService } from '../redis/redis.service';
import { ChatService } from './chat.service';

type ChatSocketData = {
  userId?: string;
  clientId?: string | null;
  isClientPortal?: boolean;
};

/**
 * Tenant-wide realtime messages (legacy `chat:*` parity). Persist messages in DB if product requires history.
 */
@WebSocketGateway({
  namespace: '/chat',
  cors: { origin: true, credentials: true },
})
export class ChatGateway
  implements
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnGatewayInit,
    OnModuleInit,
    OnModuleDestroy
{
  private readonly logger = new Logger(ChatGateway.name);
  private unsubscribeRedis?: () => void;

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly redis: RedisService,
    private readonly presence: WorkspacePresenceService,
    @Inject(forwardRef(() => ChatService))
    private readonly chatService: ChatService,
  ) {}

  afterInit(server: Server): void {
    this.presence.registerChatServer(server);
  }

  async onModuleInit(): Promise<void> {
    try {
      this.unsubscribeRedis = await this.redis.subscribeChannelAsync(
        REDIS_CHANNEL_WS,
        (_ch, raw) => {
          let msg: Portal360WsMessage;
          try {
            msg = JSON.parse(raw) as Portal360WsMessage;
          } catch {
            return;
          }
          const { event, clientId, payload } = msg;
          if (!event?.startsWith('chat:') || !clientId) {
            return;
          }
          /** Fan-out from {@link ChatService.broadcastMessage} via Redis — works across Nest instances. */
          if (event === 'chat:message') {
            try {
              this.server.to(`client:${clientId}`).emit('chat:message', payload);
            } catch (e) {
              this.logger.warn(
                `redis chat:message emit failed: ${e instanceof Error ? e.message : String(e)}`,
              );
            }
            return;
          }
          this.server.to(`client:${clientId}`).emit(event, payload);
        },
      );
    } catch (e) {
      this.logger.warn(
        `Redis chat subscription unavailable; continuing without cross-node fan-out (${e instanceof Error ? e.message : String(e)})`,
      );
    }
  }

  onModuleDestroy(): void {
    this.unsubscribeRedis?.();
  }

  async handleConnection(client: Socket): Promise<void> {
    try {
      const token =
        (client.handshake.auth?.['token'] as string | undefined) ||
        (typeof client.handshake.headers.authorization === 'string'
          ? client.handshake.headers.authorization.replace(/^Bearer\s+/i, '')
          : undefined);
      if (!token) {
        client.disconnect(true);
        return;
      }
      const secret = this.config.getOrThrow<string>('jwt.accessSecret');
      const payload = await this.jwt.verifyAsync<JwtPayload>(token, { secret });
      const socketData = client.data as ChatSocketData;
      socketData.userId = payload.sub;
      socketData.clientId = payload.clientId ?? null;
      socketData.isClientPortal =
        payload.memberKind === TenantMemberKind.CLIENT_PORTAL;
      if (!payload.clientId) {
        client.disconnect(true);
        return;
      }
      // CLIENT_PORTAL users must NOT join the tenant-wide `client:{clientId}`
      // room — that room receives every chat:message + notification fan-out
      // for the workspace, which would leak staff conversations. They still
      // join a per-user room so direct mentions and DMs can reach them.
      if (!socketData.isClientPortal) {
        await client.join(`client:${payload.clientId}`);
      }
      await client.join(`user:${payload.sub}`);
      this.presence.registerSocket(
        'chat',
        client.id,
        payload.clientId,
        payload.sub,
      );
      this.logger.log({
        msg: 'chat_ws_connected',
        userId: payload.sub,
        clientId: payload.clientId,
        memberKind: payload.memberKind ?? null,
      });
    } catch {
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket): void {
    this.presence.unregisterSocket(client.id);
    this.logger.log({ msg: 'chat_ws_disconnected', id: client.id });
  }

  @SubscribeMessage('chat:send')
  async send(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { text?: string; roomKey?: string },
  ) {
    const socketData = client.data as ChatSocketData;
    const clientId = socketData.clientId;
    const userId = socketData.userId;
    const text = body?.text?.trim();
    if (!clientId || !userId || !text) {
      return { ok: false as const, error: 'invalid_payload' };
    }
    // CLIENT_PORTAL users cannot post into the workspace-wide chat room.
    // Future per-entity DM channels will whitelist their own roomKey.
    const roomKey = (body.roomKey ?? 'general').trim() || 'general';
    if (socketData.isClientPortal && roomKey === 'general') {
      return { ok: false as const, error: 'forbidden_room' };
    }
    try {
      await this.chatService.postFromSocket(clientId, userId, text, roomKey);
      return { ok: true as const };
    } catch {
      return { ok: false as const, error: 'persist_failed' };
    }
  }

  @SubscribeMessage('chat:typing')
  typing(
    @ConnectedSocket() client: Socket,
    @MessageBody()
    body: { typing?: boolean; roomKey?: string; displayName?: string },
  ) {
    const socketData = client.data as ChatSocketData;
    const clientId = socketData.clientId;
    const userId = socketData.userId;
    if (!clientId || !userId) {
      return { ok: false as const };
    }
    // Same restriction as chat:send — portal users never broadcast typing
    // into the workspace-wide room.
    if (socketData.isClientPortal) {
      return { ok: false as const };
    }
    const roomKey = (body?.roomKey ?? 'general').trim() || 'general';
    const displayName =
      typeof body?.displayName === 'string'
        ? body.displayName.trim().slice(0, 120)
        : undefined;
    /** Same-process fan-out; excludes sender (Teams-style typing). */
    client.to(`client:${clientId}`).emit('chat:typing', {
      userId,
      typing: body?.typing === true,
      roomKey,
      displayName,
    });
    return { ok: true as const };
  }
}
