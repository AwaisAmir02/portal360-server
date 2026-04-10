import { ServiceUnavailableException } from '@nestjs/common';
import { RedisService } from '../../redis/redis.service';
import { ExternalAccountLockService } from './external-account-lock.service';

describe('ExternalAccountLockService', () => {
  let redisService: jest.Mocked<RedisService>;
  let service: ExternalAccountLockService;

  beforeEach(() => {
    redisService = {
      client: {} as RedisService['client'],
      setNxEx: jest.fn(),
      get: jest.fn(),
      compareAndDelete: jest.fn(),
      compareAndExpire: jest.fn(),
      del: jest.fn(),
    } as unknown as jest.Mocked<RedisService>;
    service = new ExternalAccountLockService(redisService);
  });

  it('acquires a lock with NX and EX semantics', async () => {
    redisService.setNxEx.mockResolvedValue(true);

    await expect(
      service.acquireLock('quickbooks:company-1', 'usr_1'),
    ).resolves.toBe(true);

    expect(redisService.setNxEx).toHaveBeenCalledWith(
      'external_account_lock:quickbooks:company-1',
      300,
      'usr_1',
    );
  });

  it('returns false when another user already holds the lock', async () => {
    redisService.setNxEx.mockResolvedValue(false);

    await expect(
      service.acquireLock('quickbooks:company-1', 'usr_1'),
    ).resolves.toBe(false);
  });

  it('releases a lock only when the same user owns it', async () => {
    redisService.compareAndDelete.mockResolvedValue(true);

    await expect(
      service.releaseLock('quickbooks:company-1', 'usr_1'),
    ).resolves.toBe(true);
  });

  it('refreshes a lock only for the current lock owner', async () => {
    redisService.compareAndExpire.mockResolvedValue(true);

    await expect(
      service.refreshLock('quickbooks:company-1', 'usr_1'),
    ).resolves.toBe(true);
  });

  it('returns the current lock owner', async () => {
    redisService.get.mockResolvedValue('usr_2');

    await expect(
      service.getCurrentUser('quickbooks:company-1'),
    ).resolves.toBe('usr_2');
  });

  it('force releases a lock', async () => {
    redisService.get.mockResolvedValue('usr_2');
    redisService.del.mockResolvedValue(undefined);

    await expect(
      service.forceReleaseLock('quickbooks:company-1', 'admin_1'),
    ).resolves.toBe(true);
  });

  it('fails closed when Redis operations throw', async () => {
    redisService.setNxEx.mockRejectedValue(new Error('connect ETIMEDOUT'));

    await expect(
      service.acquireLock('quickbooks:company-1', 'usr_1'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
