import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PortalCallKind, TenantMemberKind, UserRole } from '@prisma/client';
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
import { WorkspacePresenceService } from '../common/services/workspace-presence.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { CallsService } from './calls.service';

type CallsSocketData = {
  userId?: string;
  clientId?: string | null;
  isClientPortal?: boolean;
};

type InviteBody = {
  roomId?: string;
  kind?: 'audio' | 'video';
  fromName?: string;
  entityId?: string;
  /** When set, only this user receives the invite + signals (1:1). */
  targetUserId?: string;
};

type SignalBody = {
  roomId?: string;
  data?: unknown;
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
    private readonly presence: WorkspacePresenceService,
    private readonly prisma: PrismaService,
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
      const socketData = client.data as CallsSocketData;
      socketData.userId = payload.sub;
      socketData.clientId = payload.clientId ?? null;
      socketData.isClientPortal =
        payload.memberKind === TenantMemberKind.CLIENT_PORTAL;
      if (!payload.clientId) {
        client.disconnect(true);
        return;
      }
      // CLIENT_PORTAL: skip the workspace-wide `client:` room so they do not
      // receive broadcast call invites or call_signal messages intended for
      // staff. Per-user routing still works via the `user:{sub}` room.
      if (!socketData.isClientPortal) {
        await client.join(`client:${payload.clientId}`);
      }
      await client.join(`user:${payload.sub}`);
      this.presence.registerSocket(
        'calls',
        client.id,
        payload.clientId,
        payload.sub,
      );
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
    this.presence.unregisterSocket(client.id);
    this.logger.log({ msg: 'calls_ws_disconnected', id: client.id });
  }

  @SubscribeMessage('invite')
  async invite(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: InviteBody,
  ) {
    const socketData = client.data as CallsSocketData;
    const clientId = socketData.clientId ?? undefined;
    const userId = socketData.userId;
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
      entityId: body.entityId?.trim() || undefined,
      fromUserId: userId,
      fromName,
    };
    const targetId = body.targetUserId?.trim();

    // CLIENT_PORTAL users may only place 1:1 calls to a USER/STAFF teammate
    // inside the same tenant. Workspace-wide invites (`targetId` empty) and
    // calls to other CLIENT_PORTAL accounts are rejected.
    if (socketData.isClientPortal) {
      if (!targetId) {
        return { ok: false as const, error: 'target_required' };
      }
      const target = await this.prisma.user.findFirst({
        where: { id: targetId, clientId },
        select: { role: true, memberKind: true },
      });
      if (!target) {
        return { ok: false as const, error: 'target_not_in_tenant' };
      }
      const targetIsStaff =
        target.role === UserRole.USER ||
        (target.role === UserRole.CLIENT &&
          target.memberKind === TenantMemberKind.STAFF);
      if (!targetIsStaff) {
        return { ok: false as const, error: 'target_not_staff' };
      }
    }

    if (targetId) {
      const sockets = await this.server.in(`user:${targetId}`).fetchSockets();
      this.server.to(`user:${targetId}`).emit('incoming_call', payload);
      if (sockets.length === 0) {
        const startedAt = new Date();
        await this.callsService.recordMissedIncomingForOfflinePeer({
          clientId,
          crmEntityId: body.entityId?.trim() || null,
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
        meta: {
          roomId,
          kind,
          entityId: body.entityId?.trim() || undefined,
          fromUserId: userId,
          targetUserId: targetId,
        },
      },
    });
    return { ok: true as const };
  }

  @SubscribeMessage('signal')
  signal(@ConnectedSocket() client: Socket, @MessageBody() body: SignalBody) {
    const socketData = client.data as CallsSocketData;
    const clientId = socketData.clientId ?? undefined;
    const userId = socketData.userId;
    if (!clientId || !userId || !body?.roomId?.trim()) {
      return { ok: false as const };
    }
    const roomId = body.roomId.trim();
    const toUserId = body.toUserId?.trim();
    // CLIENT_PORTAL must point WebRTC signalling at a specific peer. We never
    // broadcast SDP/ICE data into the workspace-wide room from a portal user.
    if (socketData.isClientPortal && !toUserId) {
      return { ok: false as const };
    }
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

  @SubscribeMessage('call:presence')
  callPresence(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { roomId?: string; active?: boolean },
  ) {
    const socketData = client.data as CallsSocketData;
    const clientId = socketData.clientId ?? undefined;
    const userId = socketData.userId;
    const roomId = body?.roomId?.trim();
    if (!clientId || !userId || !roomId) {
      return { ok: false as const };
    }
    if (body.active) {
      this.presence.markCallActive(clientId, roomId, userId);
    } else {
      this.presence.markCallInactive(roomId, userId);
    }
    return { ok: true as const };
  }

  @SubscribeMessage('end')
  end(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { roomId?: string; toUserId?: string },
  ) {
    const socketData = client.data as CallsSocketData;
    const clientId = socketData.clientId ?? undefined;
    if (!clientId || !body?.roomId?.trim()) {
      return { ok: false as const };
    }
    const roomId = body.roomId.trim();
    const toUserId = body.toUserId?.trim();
    // Portal users only end the call for their specific peer, never the
    // workspace.
    if (socketData.isClientPortal && !toUserId) {
      return { ok: false as const };
    }
    this.presence.markCallEnded(roomId);
    if (toUserId) {
      this.server.to(`user:${toUserId}`).emit('call_ended', { roomId });
    } else {
      client.to(`client:${clientId}`).emit('call_ended', { roomId });
    }
    return { ok: true as const };
  }

  // ─── Meeting room (multi-party) ───────────────────────────────────────────

  @SubscribeMessage('meeting:join')
  async meetingJoin(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { meetingId?: string; displayName?: string },
  ) {
    const socketData = client.data as CallsSocketData;
    const userId = socketData.userId;
    if (!userId || !body?.meetingId?.trim()) {
      return { ok: false as const, error: 'invalid' };
    }
    const meetingId = body.meetingId.trim();
    const roomKey = `meeting:${meetingId}`;
    await client.join(roomKey);

    const sockets = await this.server.in(roomKey).fetchSockets();
    const existingPeers = sockets
      .filter((s) => s.id !== client.id)
      .map((s) => ({ userId: (s.data as CallsSocketData).userId }))
      .filter((p): p is { userId: string } => !!p.userId);

    client.to(roomKey).emit('meeting:peer_joined', {
      userId,
      displayName: body.displayName?.trim() || 'Teammate',
      meetingId,
    });

    return { ok: true as const, peers: existingPeers };
  }

  @SubscribeMessage('meeting:signal')
  meetingSignal(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { meetingId?: string; toUserId?: string; data?: unknown },
  ) {
    const socketData = client.data as CallsSocketData;
    const userId = socketData.userId;
    if (!userId || !body?.toUserId?.trim() || !body?.meetingId?.trim()) {
      return { ok: false as const };
    }
    this.server.to(`user:${body.toUserId.trim()}`).emit('meeting:signal', {
      fromUserId: userId,
      meetingId: body.meetingId.trim(),
      data: body.data,
    });
    return { ok: true as const };
  }

  @SubscribeMessage('meeting:leave')
  async meetingLeave(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { meetingId?: string },
  ) {
    const socketData = client.data as CallsSocketData;
    const userId = socketData.userId;
    const meetingId = body?.meetingId?.trim();
    if (!meetingId || !userId) return { ok: false as const };
    const roomKey = `meeting:${meetingId}`;
    await client.leave(roomKey);
    client.to(roomKey).emit('meeting:peer_left', { userId, meetingId });
    return { ok: true as const };
  }
}
