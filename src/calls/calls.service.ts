import { ForbiddenException, Injectable } from '@nestjs/common';
import { PortalCallKind } from '@prisma/client';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../prisma/prisma.service';
import { PostCallLogDto } from './dto/post-call-log.dto';

@Injectable()
export class CallsService {
  constructor(private readonly prisma: PrismaService) {}

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId) {
      throw new ForbiddenException('Client context required');
    }
    return actor.clientId;
  }

  private async resolveEntityContext(
    clientId: string,
    entityId?: string | null,
  ): Promise<string | null> {
    const trimmed = entityId?.trim();
    if (!trimmed) return null;
    const entity = await this.prisma.crmEntityV2.findFirst({
      where: { id: trimmed, clientId },
      select: { id: true },
    });
    if (!entity) {
      throw new ForbiddenException('CRM client not found in this workspace');
    }
    return entity.id;
  }

  async list(actor: AuthenticatedUser, limit = 80, entityId?: string) {
    const clientId = this.requireClient(actor);
    const take = Math.min(200, Math.max(1, limit));
    const crmEntityId = entityId?.trim() || undefined;
    const rows = await this.prisma.portalCallLog.findMany({
      where: {
        clientId,
        userId: actor.userId,
        ...(crmEntityId ? { crmEntityId } : {}),
      },
      orderBy: { startedAt: 'desc' },
      take,
      select: {
        id: true,
        crmEntityId: true,
        peerName: true,
        peerUserId: true,
        roomId: true,
        kind: true,
        direction: true,
        outcome: true,
        startedAt: true,
        endedAt: true,
        durationSec: true,
      },
    });
    return { logs: rows };
  }

  async append(actor: AuthenticatedUser, dto: PostCallLogDto) {
    const clientId = this.requireClient(actor);
    const crmEntityId = await this.resolveEntityContext(clientId, dto.entityId);
    const startedAt = new Date(dto.startedAt);
    const endedAt = dto.endedAt ? new Date(dto.endedAt) : new Date();
    if (Number.isNaN(startedAt.getTime()) || Number.isNaN(endedAt.getTime())) {
      return { ok: false as const, error: 'invalid_dates' };
    }
    const row = await this.prisma.portalCallLog.create({
      data: {
        clientId,
        crmEntityId,
        userId: actor.userId,
        peerUserId: dto.peerUserId?.trim() || null,
        peerName: dto.peerName.trim().slice(0, 200),
        roomId: dto.roomId.trim().slice(0, 80),
        kind: dto.kind,
        direction: dto.direction,
        outcome: dto.outcome,
        startedAt,
        endedAt,
        durationSec:
          dto.durationSec != null && dto.durationSec >= 0
            ? Math.min(dto.durationSec, 86400)
            : null,
      },
      select: { id: true },
    });
    return { ok: true as const, id: row.id };
  }

  /**
   * Server-side missed call for a specific user when they are offline (no `/calls` socket).
   * Used by CallsGateway after a targeted invite.
   */
  async recordMissedIncomingForOfflinePeer(params: {
    clientId: string;
    crmEntityId?: string | null;
    targetUserId: string;
    fromUserId: string;
    fromName: string;
    roomId: string;
    kind: PortalCallKind;
    startedAt: Date;
  }) {
    const [caller, callee] = await Promise.all([
      this.prisma.user.findFirst({
        where: { id: params.fromUserId, clientId: params.clientId },
        select: { id: true },
      }),
      this.prisma.user.findFirst({
        where: { id: params.targetUserId, clientId: params.clientId },
        select: { id: true },
      }),
    ]);
    if (!caller || !callee) {
      return { ok: false as const, error: 'invalid_peers' };
    }
    const endedAt = new Date();
    await this.prisma.portalCallLog.create({
      data: {
        clientId: params.clientId,
        crmEntityId: params.crmEntityId?.trim() || null,
        userId: params.targetUserId,
        peerUserId: params.fromUserId,
        peerName: params.fromName.trim().slice(0, 200),
        roomId: params.roomId.trim().slice(0, 80),
        kind: params.kind,
        direction: 'incoming',
        outcome: 'missed',
        startedAt: params.startedAt,
        endedAt,
        durationSec: null,
      },
      select: { id: true },
    });
    return { ok: true as const };
  }
}
