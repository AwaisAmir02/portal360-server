import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { ReleaseExternalAccountDto } from './dto/release-external-account.dto';
import { RefreshExternalAccountLockDto } from './dto/refresh-external-account-lock.dto';
import { StartExternalAccountDto } from './dto/start-external-account.dto';
import { ExternalAccountLockService } from './external-account-lock.service';

@ApiTags('External Account Locks')
@ApiBearerAuth('access-token')
@Controller('external-account')
export class ExternalAccountController {
  constructor(
    private readonly externalAccountLocks: ExternalAccountLockService,
  ) {}

  @Post('start')
  @ApiOperation({
    summary: 'Acquire a scoped lock before using a shared external account',
  })
  @ApiBody({ type: StartExternalAccountDto })
  @ApiResponse({ status: 200, description: 'Lock acquired or already held' })
  @ApiResponse({
    status: 409,
    description: 'Another user already holds the lock',
  })
  async start(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: StartExternalAccountDto,
  ) {
    this.assertActorMatchesUser(actor, dto.userId);

    const acquired = await this.externalAccountLocks.acquireLock(
      dto.accountId,
      dto.userId,
    );
    if (acquired) {
      return {
        accountId: dto.accountId,
        userId: dto.userId,
        allowed: true,
        lockAcquired: true,
        alreadyHeldByUser: false,
        expiresInSeconds: this.externalAccountLocks.lockTtlSeconds,
      };
    }

    const currentUser = await this.externalAccountLocks.getCurrentUser(
      dto.accountId,
    );
    if (currentUser === dto.userId) {
      await this.externalAccountLocks.refreshLock(dto.accountId, dto.userId);
      return {
        accountId: dto.accountId,
        userId: dto.userId,
        allowed: true,
        lockAcquired: false,
        alreadyHeldByUser: true,
        expiresInSeconds: this.externalAccountLocks.lockTtlSeconds,
      };
    }

    throw new ConflictException({
      message: currentUser
        ? `External account ${dto.accountId} is already in use by user ${currentUser}.`
        : `External account ${dto.accountId} is already in use by another user.`,
      error: 'EXTERNAL_ACCOUNT_LOCKED',
      accountId: dto.accountId,
      currentUser,
    });
  }

  @Post('release')
  @ApiOperation({
    summary: 'Release a scoped lock after external account usage completes',
  })
  @ApiBody({ type: ReleaseExternalAccountDto })
  @ApiResponse({ status: 200, description: 'Lock released or already absent' })
  async release(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: ReleaseExternalAccountDto,
  ) {
    this.assertActorMatchesUser(actor, dto.userId);

    if (dto.force) {
      this.assertAdmin(actor);
      const currentUser = await this.externalAccountLocks.getCurrentUser(
        dto.accountId,
      );
      const released = await this.externalAccountLocks.forceReleaseLock(
        dto.accountId,
        actor.userId,
      );
      return {
        accountId: dto.accountId,
        released,
        forced: true,
        previousUser: currentUser,
      };
    }

    const released = await this.externalAccountLocks.releaseLock(
      dto.accountId,
      dto.userId,
    );
    if (released) {
      return {
        accountId: dto.accountId,
        userId: dto.userId,
        released: true,
        forced: false,
      };
    }

    const currentUser = await this.externalAccountLocks.getCurrentUser(
      dto.accountId,
    );
    if (currentUser && currentUser !== dto.userId) {
      throw new ConflictException({
        message: `External account ${dto.accountId} lock is held by user ${currentUser}; only the current holder can release it.`,
        error: 'EXTERNAL_ACCOUNT_LOCK_OWNED_BY_ANOTHER_USER',
        accountId: dto.accountId,
        currentUser,
      });
    }

    return {
      accountId: dto.accountId,
      userId: dto.userId,
      released: false,
      forced: false,
      message: 'No active external account lock found.',
    };
  }

  @Get('status/:accountId')
  @ApiOperation({
    summary: 'Check who currently holds a scoped external account lock',
  })
  @ApiParam({
    name: 'accountId',
    description: 'Scoped external account identifier',
  })
  async status(@Param('accountId') accountId: string) {
    const currentUser = await this.externalAccountLocks.getCurrentUser(
      accountId,
    );
    return {
      accountId,
      currentUser,
      isLocked: currentUser !== null,
    };
  }

  @Post('heartbeat')
  @ApiOperation({
    summary: 'Refresh the lock TTL while the current user is still active',
  })
  @ApiBody({ type: RefreshExternalAccountLockDto })
  async heartbeat(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: RefreshExternalAccountLockDto,
  ) {
    this.assertActorMatchesUser(actor, dto.userId);

    const refreshed = await this.externalAccountLocks.refreshLock(
      dto.accountId,
      dto.userId,
    );
    if (refreshed) {
      return {
        accountId: dto.accountId,
        userId: dto.userId,
        refreshed: true,
        expiresInSeconds: this.externalAccountLocks.lockTtlSeconds,
      };
    }

    const currentUser = await this.externalAccountLocks.getCurrentUser(
      dto.accountId,
    );
    if (currentUser && currentUser !== dto.userId) {
      throw new ConflictException({
        message: `External account ${dto.accountId} lock is currently held by user ${currentUser}.`,
        error: 'EXTERNAL_ACCOUNT_LOCKED',
        accountId: dto.accountId,
        currentUser,
      });
    }

    throw new NotFoundException(
      `No active external account lock exists for account ${dto.accountId}.`,
    );
  }

  private assertActorMatchesUser(
    actor: AuthenticatedUser,
    requestedUserId: string,
  ): void {
    if (actor.userId !== requestedUserId) {
      throw new ForbiddenException(
        'userId must match the authenticated user',
      );
    }
  }

  private assertAdmin(actor: AuthenticatedUser): void {
    if (actor.role !== UserRole.ADMIN) {
      throw new ForbiddenException(
        'Only ADMIN users can force release external account locks',
      );
    }
  }
}
