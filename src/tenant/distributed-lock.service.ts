import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { RedisService } from '../redis/redis.service';

/**
 * Lightweight distributed mutex using Redis SET NX + compare-and-delete (fallback in-memory when Redis is off).
 */
@Injectable()
export class DistributedLockService {
  private readonly logger = new Logger(DistributedLockService.name);

  constructor(private readonly redis: RedisService) {}

  /**
   * Runs `fn` while holding `lockKey` (best-effort). If lock cannot be acquired, returns `null`.
   */
  async tryWithLock<T>(
    lockKey: string,
    ttlSeconds: number,
    fn: () => Promise<T>,
  ): Promise<T | null> {
    const token = randomUUID();
    const acquired = await this.redis.setNxEx(lockKey, ttlSeconds, token);
    if (!acquired) {
      return null;
    }
    try {
      return await fn();
    } finally {
      const released = await this.redis.compareAndDelete(lockKey, token);
      if (!released) {
        this.logger.warn(`Lock release failed or key changed: ${lockKey}`);
      }
    }
  }

  /**
   * Runs `fn` or throws if lock is held (caller should treat as duplicate / in-flight).
   */
  async withLockOrThrow<T>(
    lockKey: string,
    ttlSeconds: number,
    fn: () => Promise<T>,
    message = 'Another operation is in progress. Try again shortly.',
  ): Promise<T> {
    const result = await this.tryWithLock(lockKey, ttlSeconds, fn);
    if (result === null) {
      throw new ServiceUnavailableException(message);
    }
    return result;
  }
}
