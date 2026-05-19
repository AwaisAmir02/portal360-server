import { Logger, type INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { createClient, createCluster } from 'redis';
import type { Server } from 'socket.io';
import { isRedisCluster } from '../config/runtime-flags';

/**
 * Multi-node Socket.IO fan-out when `REDIS_URL` is available.
 * Falls back to default in-process adapter if connect fails.
 * Uses `createCluster` for Azure Managed Redis OSS Cluster policy (REDIS_CLUSTER=true).
 */
export class RedisIoAdapter extends IoAdapter {
  private readonly logger = new Logger(RedisIoAdapter.name);
  private redisAdapter: ReturnType<typeof createAdapter> | null = null;

  constructor(app: INestApplicationContext) {
    super(app);
  }

  async connectToRedis(url: string): Promise<void> {
    const useTls = url.startsWith('rediss://');

    if (isRedisCluster()) {
      const hostname = new URL(url).hostname;
      const socketOpts = useTls
        ? { tls: true, rejectUnauthorized: true, servername: hostname }
        : undefined;
      const pubClient = createCluster({
        rootNodes: [{ url }],
        defaults: socketOpts ? { socket: socketOpts } : undefined,
      });
      const subClient = createCluster({
        rootNodes: [{ url }],
        defaults: socketOpts ? { socket: socketOpts } : undefined,
      });
      await Promise.all([pubClient.connect(), subClient.connect()]);
      this.redisAdapter = createAdapter(pubClient as never, subClient as never);
      this.logger.log('Socket.IO using @socket.io/redis-adapter (cluster mode)');
      return;
    }

    const pubClient = createClient({
      url,
      socket: useTls ? { tls: true, rejectUnauthorized: true } : undefined,
    });
    const subClient = pubClient.duplicate();
    await Promise.all([pubClient.connect(), subClient.connect()]);
    this.redisAdapter = createAdapter(pubClient, subClient);
    this.logger.log('Socket.IO using @socket.io/redis-adapter');
  }

  createIOServer(port: number, options?: Record<string, unknown>): Server {
    const server = super.createIOServer(port, options) as Server;
    if (this.redisAdapter) {
      server.adapter(this.redisAdapter);
    }
    return server;
  }
}
