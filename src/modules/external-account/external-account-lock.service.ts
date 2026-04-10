import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { RedisService } from '../../redis/redis.service';

const EXTERNAL_ACCOUNT_LOCK_PREFIX = 'external_account_lock';
const EXTERNAL_ACCOUNT_LOCK_TTL_SECONDS = 300;

@Injectable()
export class ExternalAccountLockService {
  private readonly logger = new Logger(ExternalAccountLockService.name);
  readonly lockTtlSeconds = EXTERNAL_ACCOUNT_LOCK_TTL_SECONDS;

  constructor(private readonly redis: RedisService) {}

  async acquireLock(accountId: string, userId: string): Promise<boolean> {
    const key = this.lockKey(accountId);

    try {
      const acquired = await this.redis.setNxEx(
        key,
        EXTERNAL_ACCOUNT_LOCK_TTL_SECONDS,
        userId,
      );
      if (acquired) {
        this.logger.debug(
          `External account lock acquired accountId=${accountId} userId=${userId}`,
        );
      } else {
        this.logger.warn(
          `External account lock busy accountId=${accountId} requestedBy=${userId}`,
        );
      }
      return acquired;
    } catch (e) {
      return this.handleRedisFailure(
        `Failed to acquire external account lock accountId=${accountId} userId=${userId}`,
        e,
      );
    }
  }

  async releaseLock(accountId: string, userId: string): Promise<boolean> {
    const key = this.lockKey(accountId);

    try {
      const released = await this.redis.compareAndDelete(key, userId);
      if (released) {
        this.logger.debug(
          `External account lock released accountId=${accountId} userId=${userId}`,
        );
      } else {
        this.logger.warn(
          `External account lock release skipped accountId=${accountId} userId=${userId}`,
        );
      }
      return released;
    } catch (e) {
      return this.handleRedisFailure(
        `Failed to release external account lock accountId=${accountId} userId=${userId}`,
        e,
      );
    }
  }

  async forceReleaseLock(
    accountId: string,
    adminUserId: string,
  ): Promise<boolean> {
    const key = this.lockKey(accountId);

    try {
      const currentUser = await this.redis.get(key);
      const released = currentUser !== null;
      if (released) {
        await this.redis.del(key);
      }
      this.logger.warn(
        `External account lock force release accountId=${accountId} adminUserId=${adminUserId} released=${released}`,
      );
      return released;
    } catch (e) {
      return this.handleRedisFailure(
        `Failed to force release external account lock accountId=${accountId} adminUserId=${adminUserId}`,
        e,
      );
    }
  }

  async refreshLock(accountId: string, userId: string): Promise<boolean> {
    const key = this.lockKey(accountId);

    try {
      const refreshed = await this.redis.compareAndExpire(
        key,
        userId,
        EXTERNAL_ACCOUNT_LOCK_TTL_SECONDS,
      );
      if (refreshed) {
        this.logger.debug(
          `External account lock refreshed accountId=${accountId} userId=${userId}`,
        );
      } else {
        this.logger.warn(
          `External account lock refresh skipped accountId=${accountId} userId=${userId}`,
        );
      }
      return refreshed;
    } catch (e) {
      return this.handleRedisFailure(
        `Failed to refresh external account lock accountId=${accountId} userId=${userId}`,
        e,
      );
    }
  }

  async getCurrentUser(accountId: string): Promise<string | null> {
    const key = this.lockKey(accountId);

    try {
      return await this.redis.get(key);
    } catch (e) {
      return this.handleRedisFailure(
        `Failed to fetch external account lock owner accountId=${accountId}`,
        e,
      );
    }
  }

  private lockKey(accountId: string): string {
    return `${EXTERNAL_ACCOUNT_LOCK_PREFIX}:${accountId}`;
  }

  private handleRedisFailure(message: string, error: unknown): never {
    const details = error instanceof Error ? error.message : String(error);
    this.logger.error(`${message} (${details})`);
    throw new ServiceUnavailableException(
      'External account locking is temporarily unavailable',
    );
  }
}
