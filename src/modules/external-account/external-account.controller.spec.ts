import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { ExternalAccountController } from './external-account.controller';
import { ExternalAccountLockService } from './external-account-lock.service';

describe('ExternalAccountController', () => {
  let service: jest.Mocked<ExternalAccountLockService>;
  let controller: ExternalAccountController;
  const actor: AuthenticatedUser = {
    userId: 'usr_1',
    email: 'user@example.com',
    clientId: 'client_1',
    role: UserRole.USER,
    memberKind: null,
  };

  beforeEach(() => {
    service = {
      lockTtlSeconds: 300,
      acquireLock: jest.fn(),
      releaseLock: jest.fn(),
      forceReleaseLock: jest.fn(),
      refreshLock: jest.fn(),
      getCurrentUser: jest.fn(),
    } as unknown as jest.Mocked<ExternalAccountLockService>;
    controller = new ExternalAccountController(service);
  });

  it('allows the user when the lock is acquired', async () => {
    service.acquireLock.mockResolvedValue(true);

    await expect(
      controller.start(actor, {
        accountId: 'quickbooks:company-1',
        userId: 'usr_1',
      }),
    ).resolves.toEqual({
      accountId: 'quickbooks:company-1',
      userId: 'usr_1',
      allowed: true,
      lockAcquired: true,
      alreadyHeldByUser: false,
      expiresInSeconds: 300,
    });
  });

  it('refreshes the TTL when the same user already owns the lock', async () => {
    service.acquireLock.mockResolvedValue(false);
    service.getCurrentUser.mockResolvedValue('usr_1');
    service.refreshLock.mockResolvedValue(true);

    await expect(
      controller.start(actor, {
        accountId: 'quickbooks:company-1',
        userId: 'usr_1',
      }),
    ).resolves.toEqual({
      accountId: 'quickbooks:company-1',
      userId: 'usr_1',
      allowed: true,
      lockAcquired: false,
      alreadyHeldByUser: true,
      expiresInSeconds: 300,
    });
  });

  it('throws a conflict when another user owns the lock', async () => {
    service.acquireLock.mockResolvedValue(false);
    service.getCurrentUser.mockResolvedValue('usr_2');

    await expect(
      controller.start(actor, {
        accountId: 'quickbooks:company-1',
        userId: 'usr_1',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects force release for non-admin users', async () => {
    await expect(
      controller.release(actor, {
        accountId: 'quickbooks:company-1',
        userId: 'usr_1',
        force: true,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('force releases a lock for admins', async () => {
    const adminActor: AuthenticatedUser = {
      ...actor,
      userId: 'admin_1',
      role: UserRole.ADMIN,
    };
    service.getCurrentUser.mockResolvedValue('usr_2');
    service.forceReleaseLock.mockResolvedValue(true);

    await expect(
      controller.release(adminActor, {
        accountId: 'quickbooks:company-1',
        userId: 'admin_1',
        force: true,
      }),
    ).resolves.toEqual({
      accountId: 'quickbooks:company-1',
      released: true,
      forced: true,
      previousUser: 'usr_2',
    });
  });

  it('returns lock status', async () => {
    service.getCurrentUser.mockResolvedValue('usr_2');

    await expect(
      controller.status('quickbooks:company-1'),
    ).resolves.toEqual({
      accountId: 'quickbooks:company-1',
      currentUser: 'usr_2',
      isLocked: true,
    });
  });

  it('throws not found when heartbeat is sent without an active lock', async () => {
    service.refreshLock.mockResolvedValue(false);
    service.getCurrentUser.mockResolvedValue(null);

    await expect(
      controller.heartbeat(actor, {
        accountId: 'quickbooks:company-1',
        userId: 'usr_1',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
