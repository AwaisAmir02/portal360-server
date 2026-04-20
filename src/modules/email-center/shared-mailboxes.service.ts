import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  SharedMailboxRole,
  SharedMailboxTaskBillingType,
  SharedMailboxType,
  TaskPriority,
  TaskStatus,
  UserRole,
} from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';
import {
  AddSharedMailboxMemberDto,
  CreateSharedMailboxDto,
} from './dto/create-shared-mailbox.dto';

@Injectable()
export class SharedMailboxesService {
  constructor(private readonly prisma: PrismaService) {}

  private requireUser(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new ForbiddenException('Client context required');
    if (actor.role !== UserRole.USER)
      throw new ForbiddenException('Only staff can manage shared mailboxes');
    return actor.clientId;
  }

  async list(actor: AuthenticatedUser) {
    if (!actor.clientId) throw new ForbiddenException('Client context required');
    const clientId = actor.clientId;

    if (actor.role === UserRole.USER) {
      return this.prisma.sharedMailbox.findMany({
        where: { clientId, isActive: true },
        include: {
          _count: { select: { members: true, accounts: true } },
          members: {
            where: { userId: actor.userId },
            select: { role: true },
          },
        },
        orderBy: { createdAt: 'asc' },
      });
    }

    return this.prisma.sharedMailbox.findMany({
      where: {
        clientId,
        isActive: true,
        members: { some: { userId: actor.userId } },
      },
      include: {
        _count: { select: { members: true, accounts: true } },
        members: {
          where: { userId: actor.userId },
          select: { role: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async create(actor: AuthenticatedUser, dto: CreateSharedMailboxDto) {
    const clientId = this.requireUser(actor);
    const mailboxType = dto.mailboxType ?? SharedMailboxType.INTERNAL;
    const existing = await this.prisma.sharedMailbox.findFirst({
      where: { clientId, emailAddress: dto.emailAddress },
    });
    if (existing) throw new ConflictException('A shared mailbox with this email already exists');

    if (mailboxType === SharedMailboxType.CLIENT) {
      if (!dto.crmEntityId) {
        throw new ForbiddenException('Client mailbox must be assigned to a client');
      }
      const entity = await this.prisma.crmEntityV2.findFirst({
        where: { id: dto.crmEntityId, clientId },
        select: { id: true },
      });
      if (!entity) throw new NotFoundException('Assigned client not found');
    }

    return this.prisma.$transaction(async (tx) => {
      const folder = await tx.communicationFolder.create({
        data: {
          clientId,
          crmEntityId: mailboxType === SharedMailboxType.CLIENT ? dto.crmEntityId : null,
          name: `Mailbox - ${dto.name}`,
          description: `System folder for attachments received by ${dto.emailAddress.toLowerCase()}`,
          createdById: actor.userId,
          isSystemLocked: true,
        },
        select: { id: true },
      });

      return tx.sharedMailbox.create({
      data: {
        clientId,
        name: dto.name,
        emailAddress: dto.emailAddress.toLowerCase(),
        description: dto.description,
        mailboxType,
        crmEntityId: mailboxType === SharedMailboxType.CLIENT ? dto.crmEntityId : null,
        autoCreateTasks:
          mailboxType === SharedMailboxType.CLIENT ? (dto.autoCreateTasks ?? false) : false,
        defaultTaskAssigneeIds: dto.defaultTaskAssigneeIds ?? [],
        defaultTaskDueDays: dto.defaultTaskDueDays ?? null,
        defaultTaskBillingType:
          dto.defaultTaskBillingType ?? SharedMailboxTaskBillingType.TIME_BASED,
        defaultTaskValue:
          dto.defaultTaskBillingType === SharedMailboxTaskBillingType.VALUE_BASED
            ? dto.defaultTaskValue ?? null
            : null,
        defaultTaskStatus: dto.defaultTaskStatus ?? TaskStatus.TODO,
        defaultTaskPriority: dto.defaultTaskPriority ?? TaskPriority.MEDIUM,
        saveAttachmentsToFileCenter: true,
        fileCenterFolderId: folder.id,
        fileCenterFolderLocked: true,
        createdById: actor.userId,
        members: {
          create: {
            userId: actor.userId,
            role: SharedMailboxRole.OWNER,
          },
        },
      },
    });
    });
  }

  async addMember(actor: AuthenticatedUser, mailboxId: string, dto: AddSharedMailboxMemberDto) {
    const clientId = this.requireUser(actor);
    const mailbox = await this.prisma.sharedMailbox.findFirst({
      where: { id: mailboxId, clientId, isActive: true },
    });
    if (!mailbox) throw new NotFoundException('Shared mailbox not found');

    const user = await this.prisma.user.findFirst({
      where: { id: dto.userId, clientId },
    });
    if (!user) throw new ForbiddenException('User must belong to this client');

    return this.prisma.sharedMailboxMember.upsert({
      where: { mailboxId_userId: { mailboxId, userId: dto.userId } },
      create: { mailboxId, userId: dto.userId, role: dto.role },
      update: { role: dto.role },
    });
  }

  async removeMember(actor: AuthenticatedUser, mailboxId: string, userId: string) {
    this.requireUser(actor);
    await this.prisma.sharedMailboxMember.deleteMany({ where: { mailboxId, userId } });
    return { success: true };
  }

  async archive(actor: AuthenticatedUser, mailboxId: string) {
    const clientId = this.requireUser(actor);
    const mailbox = await this.prisma.sharedMailbox.findFirst({
      where: { id: mailboxId, clientId },
    });
    if (!mailbox) throw new NotFoundException('Shared mailbox not found');
    await this.prisma.sharedMailbox.update({ where: { id: mailboxId }, data: { isActive: false } });
    return { success: true };
  }

  async getDetail(actor: AuthenticatedUser, mailboxId: string) {
    if (!actor.clientId) throw new ForbiddenException('Client context required');
    const mailbox = await this.prisma.sharedMailbox.findFirst({
      where: { id: mailboxId, clientId: actor.clientId, isActive: true },
      include: {
        members: {
          include: {
            user: {
              select: { id: true, firstName: true, lastName: true, email: true, profileImage: true },
            },
          },
        },
        accounts: {
          select: { id: true, emailAddress: true, provider: true, status: true },
        },
        _count: { select: { members: true } },
      },
    });
    if (!mailbox) throw new NotFoundException('Shared mailbox not found');
    return mailbox;
  }
}
