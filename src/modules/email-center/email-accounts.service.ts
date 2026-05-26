import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EmailAccountProvider,
  EmailAccountStatus,
  IntegrationProvider,
} from '@prisma/client';
import { encryptIntegrationSecret } from '../../common/crypto/integration-token.crypto';
import type { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateEmailAccountDto } from './dto/create-email-account.dto';
import {
  emailAccountSettingsCreateData,
  emailAccountSettingsUpdateData,
} from './email-account-settings';
import { UpdateEmailAccountDto } from './dto/update-email-account.dto';

@Injectable()
export class EmailAccountsService {
  constructor(private readonly prisma: PrismaService) { }

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId)
      throw new ForbiddenException('Client context required');
    return actor.clientId;
  }

  private encryptToken(token: string): string {
    return encryptIntegrationSecret(
      token,
      process.env.INTEGRATION_ENCRYPTION_KEY ?? '',
    );
  }

  private async resolveSharedMailboxId(
    clientId: string,
    sharedMailboxId?: string | null,
  ): Promise<string | null> {
    const trimmed = sharedMailboxId?.trim();
    if (!trimmed) return null;
    const mailbox = await this.prisma.sharedMailbox.findFirst({
      where: { id: trimmed, clientId, isActive: true },
      select: { id: true },
    });
    if (!mailbox) {
      throw new NotFoundException('Shared mailbox not found');
    }
    return mailbox.id;
  }

  private async mirrorMarketplaceMailConnections(
    clientId: string,
    userId: string,
  ) {
    const connections = await this.prisma.integrationConnection.findMany({
      where: {
        clientId,
        connectedByUserId: userId,
        provider: {
          in: [IntegrationProvider.GMAIL, IntegrationProvider.OUTLOOK],
        },
        status: 'connected',
      },
      select: {
        provider: true,
        connectedByUserId: true,
        externalOrgId: true,
        externalOrgName: true,
        accessTokenEnc: true,
        refreshTokenEnc: true,
        tokenExpiresAt: true,
      },
    });

    for (const connection of connections) {
      const emailAddress =
        connection.externalOrgId?.trim() || connection.externalOrgName?.trim();
      if (!emailAddress || !connection.connectedByUserId) continue;

      const provider =
        connection.provider === IntegrationProvider.GMAIL
          ? EmailAccountProvider.GMAIL
          : EmailAccountProvider.OUTLOOK;
      const isFirstAccount =
        (await this.prisma.emailAccount.count({
          where: { clientId, userId: connection.connectedByUserId },
        })) === 0;

      await this.prisma.emailAccount.upsert({
        where: {
          clientId_userId_emailAddress: {
            clientId,
            userId: connection.connectedByUserId,
            emailAddress: emailAddress.toLowerCase(),
          },
        },
        create: {
          clientId,
          userId: connection.connectedByUserId,
          provider,
          emailAddress: emailAddress.toLowerCase(),
          displayName: connection.externalOrgName ?? emailAddress,
          accessTokenEnc: connection.accessTokenEnc,
          refreshTokenEnc: connection.refreshTokenEnc,
          tokenExpiresAt: connection.tokenExpiresAt,
          isDefault: isFirstAccount,
          status: EmailAccountStatus.ACTIVE,
        },
        update: {
          provider,
          displayName: connection.externalOrgName ?? emailAddress,
          accessTokenEnc: connection.accessTokenEnc,
          refreshTokenEnc: connection.refreshTokenEnc,
          tokenExpiresAt: connection.tokenExpiresAt,
          // Do NOT touch status here — if the user manually disconnected the
          // account we must respect that. ACTIVE is only set on first create.
          lastSyncError: null,
        },
      });
    }
  }

  async list(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    await this.mirrorMarketplaceMailConnections(clientId, actor.userId);
    const accounts = await this.prisma.emailAccount.findMany({
      where: {
        clientId,
        status: { not: EmailAccountStatus.DISCONNECTED },
        OR: [
          { userId: actor.userId },
          { orgVisible: true },
          { allowOrgSend: true },
          { sharedMailboxId: { not: null } },
        ],
      },
      select: {
        id: true,
        userId: true,
        provider: true,
        emailAddress: true,
        displayName: true,
        status: true,
        isDefault: true,
        isShared: true,
        syncTimeframe: true,
        syncFromDate: true,
        saveAttachments: true,
        orgVisible: true,
        orgVisibleClientMapped: true,
        allowOrgSend: true,
        sharedMailboxId: true,
        lastSyncAt: true,
        lastSyncError: true,
        createdAt: true,
      },
      orderBy: [
        { orgVisible: 'desc' },
        { isDefault: 'desc' },
        { createdAt: 'asc' },
      ],
    });
    return accounts.map((account) => ({
      ...account,
      isOwner: account.userId === actor.userId,
      canViewAll:
        account.userId === actor.userId ||
        account.orgVisible ||
        !!account.sharedMailboxId,
      canSend:
        account.userId === actor.userId ||
        account.allowOrgSend ||
        !!account.sharedMailboxId,
    }));
  }

  async connect(actor: AuthenticatedUser, dto: CreateEmailAccountDto) {
    const clientId = this.requireClient(actor);
    const sharedMailboxId = await this.resolveSharedMailboxId(
      clientId,
      dto.sharedMailboxId,
    );

    const existing = await this.prisma.emailAccount.findFirst({
      where: {
        clientId,
        userId: actor.userId,
        emailAddress: dto.emailAddress,
        status: { not: EmailAccountStatus.DISCONNECTED },
      },
    });
    if (existing) {
      throw new ConflictException('This email account is already connected');
    }

    // Check for a previously disconnected account to reactivate
    const disconnected = await this.prisma.emailAccount.findFirst({
      where: {
        clientId,
        userId: actor.userId,
        emailAddress: dto.emailAddress,
        status: EmailAccountStatus.DISCONNECTED,
      },
    });

    const isFirstAccount =
      (await this.prisma.emailAccount.count({
        where: { clientId, userId: actor.userId, status: { not: EmailAccountStatus.DISCONNECTED } },
      })) === 0;

    let account;

    if (disconnected) {
      // Reactivate the disconnected account instead of creating a new one
      account = await this.prisma.emailAccount.update({
        where: { id: disconnected.id },
        data: {
          provider: dto.provider,
          displayName: dto.displayName ?? dto.emailAddress,
          accessTokenEnc: this.encryptToken(dto.accessToken),
          refreshTokenEnc: dto.refreshToken
            ? this.encryptToken(dto.refreshToken)
            : null,
          isDefault: dto.isDefault ?? isFirstAccount,
          ...emailAccountSettingsCreateData(dto),
          sharedMailboxId,
          isShared: !!sharedMailboxId,
          status: EmailAccountStatus.ACTIVE,
          lastSyncError: null,
        },
        select: {
          id: true,
          provider: true,
          emailAddress: true,
          displayName: true,
          status: true,
          isDefault: true,
          syncTimeframe: true,
          syncFromDate: true,
          saveAttachments: true,
          orgVisible: true,
          orgVisibleClientMapped: true,
          allowOrgSend: true,
          createdAt: true,
        },
      });
    } else {
      // Create a new account
      account = await this.prisma.emailAccount.create({
        data: {
          clientId,
          userId: actor.userId,
          provider: dto.provider,
          emailAddress: dto.emailAddress.toLowerCase(),
          displayName: dto.displayName ?? dto.emailAddress,
          accessTokenEnc: this.encryptToken(dto.accessToken),
          refreshTokenEnc: dto.refreshToken
            ? this.encryptToken(dto.refreshToken)
            : null,
          isDefault: dto.isDefault ?? isFirstAccount,
          ...emailAccountSettingsCreateData(dto),
          sharedMailboxId,
          isShared: !!sharedMailboxId,
          status: EmailAccountStatus.ACTIVE,
        },
        select: {
          id: true,
          provider: true,
          emailAddress: true,
          displayName: true,
          status: true,
          isDefault: true,
          syncTimeframe: true,
          syncFromDate: true,
          saveAttachments: true,
          orgVisible: true,
          orgVisibleClientMapped: true,
          allowOrgSend: true,
          createdAt: true,
        },
      });
    }

    if (dto.isDefault) {
      await this.prisma.emailAccount.updateMany({
        where: { clientId, userId: actor.userId, id: { not: account.id } },
        data: { isDefault: false },
      });
    }

    return account;
  }

  async update(
    actor: AuthenticatedUser,
    accountId: string,
    dto: UpdateEmailAccountDto,
  ) {
    const clientId = this.requireClient(actor);
    const account = await this.prisma.emailAccount.findFirst({
      where: { id: accountId, clientId, userId: actor.userId },
    });
    if (!account) throw new NotFoundException('Email account not found');

    const sharedMailboxId = await this.resolveSharedMailboxId(
      clientId,
      dto.sharedMailboxId,
    );

    const data: Prisma.EmailAccountUpdateInput = {
      ...(dto.displayName !== undefined
        ? { displayName: dto.displayName.trim() || account.emailAddress }
        : {}),
      ...(dto.syncTimeframe !== undefined ||
        dto.syncFromDate !== undefined ||
        dto.saveAttachments !== undefined ||
        dto.orgVisible !== undefined ||
        dto.orgVisibleClientMapped !== undefined ||
        dto.allowOrgSend !== undefined
        ? emailAccountSettingsUpdateData({
          syncTimeframe: dto.syncTimeframe ?? account.syncTimeframe,
          syncFromDate:
            dto.syncFromDate ?? account.syncFromDate?.toISOString() ?? null,
          saveAttachments: dto.saveAttachments ?? account.saveAttachments,
          orgVisible: dto.orgVisible ?? account.orgVisible,
          orgVisibleClientMapped:
            dto.orgVisibleClientMapped ?? account.orgVisibleClientMapped,
          allowOrgSend: dto.allowOrgSend ?? account.allowOrgSend,
        })
        : {}),
      ...(dto.sharedMailboxId !== undefined
        ? {
          sharedMailboxId,
          isShared: Boolean(sharedMailboxId),
        }
        : {}),
      ...(dto.isDefault === true ? { isDefault: true } : {}),
    };

    if (dto.isDefault === true) {
      await this.prisma.emailAccount.updateMany({
        where: { clientId, userId: actor.userId, id: { not: accountId } },
        data: { isDefault: false },
      });
    }

    const updated = await this.prisma.emailAccount.update({
      where: { id: accountId },
      data,
      select: {
        id: true,
        userId: true,
        provider: true,
        emailAddress: true,
        displayName: true,
        status: true,
        isDefault: true,
        isShared: true,
        syncTimeframe: true,
        syncFromDate: true,
        saveAttachments: true,
        orgVisible: true,
        orgVisibleClientMapped: true,
        allowOrgSend: true,
        sharedMailboxId: true,
        lastSyncAt: true,
        lastSyncError: true,
        createdAt: true,
      },
    });

    return {
      ...updated,
      isOwner: updated.userId === actor.userId,
      canViewAll:
        updated.userId === actor.userId ||
        updated.orgVisible ||
        !!updated.sharedMailboxId,
      canSend:
        updated.userId === actor.userId ||
        updated.allowOrgSend ||
        !!updated.sharedMailboxId,
    };
  }

  async setDefault(actor: AuthenticatedUser, accountId: string) {
    const clientId = this.requireClient(actor);
    const account = await this.prisma.emailAccount.findFirst({
      where: { id: accountId, clientId, userId: actor.userId },
    });
    if (!account) throw new NotFoundException('Email account not found');

    await this.prisma.$transaction([
      this.prisma.emailAccount.updateMany({
        where: { clientId, userId: actor.userId },
        data: { isDefault: false },
      }),
      this.prisma.emailAccount.update({
        where: { id: accountId },
        data: { isDefault: true },
      }),
    ]);
    return { success: true };
  }

  async disconnect(actor: AuthenticatedUser, accountId: string) {
    const clientId = this.requireClient(actor);
    const account = await this.prisma.emailAccount.findFirst({
      where: { id: accountId, clientId, userId: actor.userId },
    });
    if (!account) throw new NotFoundException('Email account not found');

    await this.prisma.emailAccount.update({
      where: { id: accountId },
      data: { status: EmailAccountStatus.DISCONNECTED },
    });
    return { success: true };
  }

  async markError(accountId: string, errorMsg: string) {
    await this.prisma.emailAccount.update({
      where: { id: accountId },
      data: { status: EmailAccountStatus.ERROR, lastSyncError: errorMsg },
    });
  }

  async updateSyncMeta(accountId: string, meta: Prisma.InputJsonValue) {
    await this.prisma.emailAccount.update({
      where: { id: accountId },
      data: { syncMetadata: meta, lastSyncAt: new Date(), lastSyncError: null },
    });
  }

  async getActiveAccounts(clientId: string) {
    return this.prisma.emailAccount.findMany({
      where: { clientId, status: EmailAccountStatus.ACTIVE },
    });
  }

  async setOutOfOffice(
    clientId: string,
    accountId: string,
    userId: string,
    opts: {
      enabled: boolean;
      message?: string;
      startDate?: Date;
      endDate?: Date;
    },
  ) {
    const account = await this.prisma.emailAccount.findFirst({
      where: { id: accountId, clientId, userId },
    });
    if (!account) throw new NotFoundException('Account not found');
    return this.prisma.emailAccount.update({
      where: { id: accountId },
      data: {
        outOfOfficeEnabled: opts.enabled,
        outOfOfficeMessage: opts.message ?? null,
        outOfOfficeStartDate: opts.startDate ?? null,
        outOfOfficeEndDate: opts.endDate ?? null,
        oooPublicUntil: opts.enabled && opts.endDate ? opts.endDate : null,
      },
    });
  }
}
