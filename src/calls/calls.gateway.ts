import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PortalCallKind } from '@prisma/client';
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
import { JwtPayload } from '../common/interfaces/jwt-payload.interface';
import { RedisService } from '../redis/redis.service';
import { CallsService } from './calls.service';

type InviteBody = {
  roomId?: string;
  kind?: 'audio' | 'video';
  fromName?: string;
  /** When set, only this user receives the invite + signals (1:1). */
  targetUserId?: string;
};

type SignalBody = {
  roomId?: string;
  data?: unknown;
  /** Other party’s user id — required for targeted 1:1 routing. */
  toUserId?: string;
};

/**
 * WebRTC signaling (SDP/ICE relay). Peers run in the browser; this only forwards messages.
 */
@WebSocketGateway({
  namespace: '/calls',
  cors: { origin: true, credentials: true },
})
export class CallsGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(CallsGateway.name);

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly redis: RedisService,
    private readonly callsService: CallsService,
  ) {}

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
      client.join(`user:${payload.sub}`);
      this.logger.log({
        msg: 'calls_ws_connected',
        userId: payload.sub,
        clientId: payload.clientId,
      });
    } catch {
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket): void {
    this.logger.log({ msg: 'calls_ws_disconnected', id: client.id });
  }

  @SubscribeMessage('invite')
  async invite(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: InviteBody,
  ) {
    const clientId = client.data['clientId'] as string | undefined;
    const userId = client.data['userId'] as string | undefined;
    if (!clientId || !userId || !body?.roomId?.trim()) {
      return { ok: false as const, error: 'invalid_invite' };
    }
    const roomId = body.roomId.trim();
    const kind = body.kind === 'audio' ? 'audio' : 'video';
    const fromName =
      body.fromName?.trim() ||
      (client.handshake.auth?.['fromName'] as string | undefined) ||
      'Teammate';
    const payload = {
      roomId,
      kind,
      fromUserId: userId,
      fromName,
    };
    const targetId = body.targetUserId?.trim();

    if (targetId) {
      const sockets = await this.server.in(`user:${targetId}`).fetchSockets();
      this.server.to(`user:${targetId}`).emit('incoming_call', payload);
      if (sockets.length === 0) {
        const startedAt = new Date();
        await this.callsService.recordMissedIncomingForOfflinePeer({
          clientId,
          targetUserId: targetId,
          fromUserId: userId,
          fromName,
          roomId,
          kind: kind === 'audio' ? PortalCallKind.audio : PortalCallKind.video,
          startedAt,
        });
      }
    } else {
      client.to(`client:${clientId}`).emit('incoming_call', payload);
    }

    await this.redis.publishWs({
      event: 'notification',
      clientId,
      payload: {
        title: 'Incoming call',
        body: `${fromName} — ${kind === 'video' ? 'Video' : 'Audio'} call`,
        event: 'incoming_call',
        meta: { roomId, kind, fromUserId: userId, targetUserId: targetId },
      },
    });
    return { ok: true as const };
  }

  @SubscribeMessage('signal')
  signal(@ConnectedSocket() client: Socket, @MessageBody() body: SignalBody) {
    const clientId = client.data['clientId'] as string | undefined;
    const userId = client.data['userId'] as string | undefined;
    if (!clientId || !userId || !body?.roomId?.trim()) {
      return { ok: false as const };
    }
    const roomId = body.roomId.trim();
    const toUserId = body.toUserId?.trim();
    if (toUserId) {
      this.server.to(`user:${toUserId}`).emit('call_signal', {
        roomId,
        fromUserId: userId,
        data: body.data,
      });
    } else {
      client.to(`client:${clientId}`).emit('call_signal', {
        roomId,
        fromUserId: userId,
        data: body.data,
      });
    }
    return { ok: true as const };
  }

  @SubscribeMessage('end')
  end(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { roomId?: string; toUserId?: string },
  ) {
    const clientId = client.data['clientId'] as string | undefined;
    if (!clientId || !body?.roomId?.trim()) {
      return { ok: false as const };
    }
    const roomId = body.roomId.trim();
    const toUserId = body.toUserId?.trim();
    if (toUserId) {
      this.server.to(`user:${toUserId}`).emit('call_ended', { roomId });
    } else {
      client.to(`client:${clientId}`).emit('call_ended', { roomId });
    }
    return { ok: true as const };
  }
}
