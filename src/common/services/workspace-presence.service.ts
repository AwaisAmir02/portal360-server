import { Injectable, Logger } from '@nestjs/common';
import type { Server } from 'socket.io';

export type WorkspacePresenceStatus = 'online' | 'offline' | 'on_call';

type PresenceNamespace = 'chat' | 'calls';

type SocketPresenceRecord = {
  clientId: string;
  userId: string;
  namespace: PresenceNamespace;
};

type ActiveCallRoom = {
  clientId: string;
  participants: Set<string>;
};

@Injectable()
export class WorkspacePresenceService {
  private readonly logger = new Logger(WorkspacePresenceService.name);
  private readonly sockets = new Map<string, SocketPresenceRecord>();
  private readonly activeCalls = new Map<string, ActiveCallRoom>();
  private chatServer?: Server;

  registerChatServer(server: Server): void {
    this.chatServer = server;
  }

  registerSocket(
    namespace: PresenceNamespace,
    socketId: string,
    clientId: string,
    userId: string,
  ): void {
    this.sockets.set(socketId, { namespace, clientId, userId });
    this.emitPresenceUpdate(clientId, [userId]);
  }

  unregisterSocket(socketId: string): void {
    const socket = this.sockets.get(socketId);
    if (!socket) return;

    this.sockets.delete(socketId);
    const changedUserIds = new Set<string>([socket.userId]);

    if (
      socket.namespace === 'calls' &&
      !this.hasSocket(socket.clientId, socket.userId, 'calls')
    ) {
      for (const [roomId, room] of this.activeCalls.entries()) {
        if (room.clientId !== socket.clientId) continue;
        if (!room.participants.delete(socket.userId)) continue;
        changedUserIds.add(socket.userId);
        if (room.participants.size === 0) {
          this.activeCalls.delete(roomId);
        }
      }
    }

    this.emitPresenceUpdate(socket.clientId, [...changedUserIds]);
  }

  markCallActive(clientId: string, roomId: string, userId: string): void {
    const room = this.activeCalls.get(roomId) ?? {
      clientId,
      participants: new Set<string>(),
    };
    room.clientId = clientId;
    room.participants.add(userId);
    this.activeCalls.set(roomId, room);
    this.emitPresenceUpdate(clientId, [userId]);
  }

  markCallInactive(roomId: string, userId: string): void {
    const room = this.activeCalls.get(roomId);
    if (!room) return;

    const removed = room.participants.delete(userId);
    if (room.participants.size === 0) {
      this.activeCalls.delete(roomId);
    }
    if (removed) {
      this.emitPresenceUpdate(room.clientId, [userId]);
    }
  }

  markCallEnded(roomId: string): void {
    const room = this.activeCalls.get(roomId);
    if (!room) return;
    this.activeCalls.delete(roomId);
    this.emitPresenceUpdate(room.clientId, [...room.participants]);
  }

  getStatuses(
    clientId: string,
    userIds: string[],
  ): Record<string, WorkspacePresenceStatus> {
    const out: Record<string, WorkspacePresenceStatus> = {};
    for (const userId of userIds) {
      out[userId] = this.getStatus(clientId, userId);
    }
    return out;
  }

  private getStatus(clientId: string, userId: string): WorkspacePresenceStatus {
    for (const room of this.activeCalls.values()) {
      if (room.clientId === clientId && room.participants.has(userId)) {
        return 'on_call';
      }
    }
    return this.hasAnySocket(clientId, userId) ? 'online' : 'offline';
  }

  private hasAnySocket(clientId: string, userId: string): boolean {
    for (const socket of this.sockets.values()) {
      if (socket.clientId === clientId && socket.userId === userId) {
        return true;
      }
    }
    return false;
  }

  private hasSocket(
    clientId: string,
    userId: string,
    namespace: PresenceNamespace,
  ): boolean {
    for (const socket of this.sockets.values()) {
      if (
        socket.clientId === clientId &&
        socket.userId === userId &&
        socket.namespace === namespace
      ) {
        return true;
      }
    }
    return false;
  }

  private emitPresenceUpdate(clientId: string, userIds: string[]): void {
    const uniqueUserIds = [...new Set(userIds.filter(Boolean))];
    if (!this.chatServer || uniqueUserIds.length === 0) return;
    try {
      this.chatServer.to(`client:${clientId}`).emit('chat:presence', {
        userIds: uniqueUserIds,
      });
    } catch (e) {
      this.logger.warn(
        `emitPresenceUpdate failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
}
