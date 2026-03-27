import { Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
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
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { REDIS_CHANNEL_WS } from '../common/constants/redis.constants';
import { JwtPayload } from '../common/interfaces/jwt-payload.interface';
import { Portal360WsMessage, RedisService } from '../redis/redis.service';
import { ChatService } from './chat.service';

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
    private readonly chatService: ChatService,
  ) {}

  onModuleInit(): void {
    this.unsubscribeRedis = this.redis.subscribeChannel(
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
        this.server.to(`client:${clientId}`).emit(event, payload);
      },
    );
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
      client.data['userId'] = payload.sub;
      client.data['clientId'] = payload.clientId ?? null;
      if (!payload.clientId) {
        client.disconnect(true);
        return;
      }
      client.join(`client:${payload.clientId}`);
      this.logger.log({
        msg: 'chat_ws_connected',
        userId: payload.sub,
        clientId: payload.clientId,
      });
    } catch {
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket): void {
    this.logger.log({ msg: 'chat_ws_disconnected', id: client.id });
  }

  @SubscribeMessage('chat:send')
  async send(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { text?: string; roomKey?: string },
  ) {
    const clientId = client.data['clientId'] as string | null | undefined;
    const userId = client.data['userId'] as string | undefined;
    const text = body?.text?.trim();
    if (!clientId || !userId || !text) {
      return { ok: false as const, error: 'invalid_payload' };
    }
    try {
      await this.chatService.postFromSocket(
        clientId,
        userId,
        text,
        body.roomKey,
      );
      return { ok: true as const };
    } catch {
      return { ok: false as const, error: 'persist_failed' };
    }
  }

  @SubscribeMessage('chat:typing')
  typing(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { typing?: boolean },
  ) {
    const clientId = client.data['clientId'] as string | null | undefined;
    const userId = client.data['userId'] as string | undefined;
    if (!clientId || !userId) {
      return { ok: false as const };
    }
    void this.redis.publishWs({
      event: 'chat:typing',
      clientId,
      payload: { userId, typing: body?.typing === true },
    });
    return { ok: true as const };
  }
}
