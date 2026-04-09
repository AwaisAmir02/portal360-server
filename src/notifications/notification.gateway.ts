import { Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { REDIS_CHANNEL_WS } from '../common/constants/redis.constants';
import { JwtPayload } from '../common/interfaces/jwt-payload.interface';
import { Portal360WsMessage, RedisService } from '../redis/redis.service';

@WebSocketGateway({
  namespace: '/notifications',
  cors: { origin: true, credentials: true },
})
export class NotificationGateway
  implements
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnModuleInit,
    OnModuleDestroy
{
  private readonly logger = new Logger(NotificationGateway.name);
  private unsubscribeRedis?: () => void;

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly redis: RedisService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.redis.setLocalNotificationEmitter((msg) =>
      this.dispatchFromRedis(msg),
    );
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
          this.dispatchFromRedis(msg);
        },
      );
    } catch (e) {
      this.logger.warn(
        `Redis notification subscription unavailable; continuing without cross-node fan-out (${e instanceof Error ? e.message : String(e)})`,
      );
    }
  }

  onModuleDestroy(): void {
    this.redis.setLocalNotificationEmitter(undefined);
    this.unsubscribeRedis?.();
  }

  private dispatchFromRedis(msg: Portal360WsMessage): void {
    const { event, clientId, userId, payload } = msg;
    if (event?.startsWith('chat:')) {
      return;
    }
    /** User-targeted first — avoids duplicate emits when both rooms are set. */
    if (userId) {
      this.server.to(`user:${userId}`).emit(event, payload);
    } else if (clientId) {
      this.server.to(`client:${clientId}`).emit(event, payload);
    }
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
      client.join(`user:${payload.sub}`);
      if (payload.clientId) {
        client.join(`client:${payload.clientId}`);
      }
      this.logger.log({
        msg: 'ws_connected',
        userId: payload.sub,
        clientId: payload.clientId,
      });
    } catch {
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket): void {
    this.logger.log({ msg: 'ws_disconnected', id: client.id });
  }

  /** Emit directly on this node (same as pub/sub fan-out for local-only tests). */
  emitToClient(clientId: string, event: string, payload: unknown): void {
    this.server.to(`client:${clientId}`).emit(event, payload);
  }
}
