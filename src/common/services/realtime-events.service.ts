import { Injectable } from '@nestjs/common';
import { RedisService } from '../../redis/redis.service';

/** Cross-cutting Socket.IO + Redis pub/sub helpers (dashboard refresh, tenant chat). */
@Injectable()
export class RealtimeEventsService {
  constructor(private readonly redis: RedisService) {}

  /** Clients should refetch `GET /dashboard/overview?metrics=full` (or their cached stats). */
  emitDashboardStatsUpdated(clientId: string, hint?: string): void {
    void this.redis.publishWs({
      event: 'dashboard:stats_updated',
      clientId,
      payload: {
        hint: hint ?? null,
        at: new Date().toISOString(),
      },
    });
  }
}
