import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { RealtimeEventsService } from '../../common/services/realtime-events.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';
import { AddFolderMemberDto } from './dto/add-folder-member.dto';
import { CreateCommunicationFileDto } from './dto/create-communication-file.dto';
import { CreateFolderDto } from './dto/create-folder.dto';
import { UpdateCommunicationFolderDto } from './dto/update-folder.dto';

@Injectable()
export class CommunicationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeEventsService,
  ) {}

  private statsPulse(clientId: string) {
    this.realtime.emitDashboardStatsUpdated(clientId, 'communication');
  }

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId) {
      throw new ForbiddenException('Client context required');
    }
    return actor.clientId;
  }

  private requireUser(actor: AuthenticatedUser): void {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException(
        'Only client owners can manage communication folders',
      );
    }
  }

  private async getFolderForClient(folderId: string, clientId: string) {
    const folder = await this.prisma.communicationFolder.findFirst({
      where: { id: folderId, clientId, isActive: true },
    });
    if (!folder) throw new NotFoundException('Folder not found');
    return folder;
  }

  private async assertFolderAccess(actor: AuthenticatedUser, folderId: string) {
    const clientId = this.requireClient(actor);
    const folder = await this.getFolderForClient(folderId, clientId);
    if (actor.role === UserRole.USER) {
      return folder;
    }
    const member = await this.prisma.communicationFolderMember.findFirst({
      where: { folderId, userId: actor.userId },
    });
    if (!member && folder.createdById !== actor.userId) {
      throw new ForbiddenException('No access to this folder');
    }
    return folder;
  }

  listFolders(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    if (actor.role === UserRole.USER) {
      return this.prisma.communicationFolder.findMany({
        where: { clientId, isActive: true },
        orderBy: { updatedAt: 'desc' },
        include: {
          _count: { select: { members: true, files: true } },
        },
      });
    }
    return this.prisma.communicationFolder.findMany({
      where: {
        clientId,
        isActive: true,
        OR: [
          { createdById: actor.userId },
          { members: { some: { userId: actor.userId } } },
        ],
      },
      orderBy: { updatedAt: 'desc' },
      include: {
        _count: { select: { members: true, files: true } },
      },
    });
  }

  async createFolder(actor: AuthenticatedUser, dto: CreateFolderDto) {
    this.requireUser(actor);
    const clientId = this.requireClient(actor);
    const row = await this.prisma.communicationFolder.create({
      data: {
        clientId,
        name: dto.name,
        description: dto.description,
        createdById: actor.userId,
      },
    });
    this.statsPulse(clientId);
    return row;
  }

  async addMember(
    actor: AuthenticatedUser,
    folderId: string,
    dto: AddFolderMemberDto,
  ) {
    this.requireUser(actor);
    const clientId = this.requireClient(actor);
    await this.getFolderForClient(folderId, clientId);
    const target = await this.prisma.user.findFirst({
      where: { id: dto.userId, clientId },
    });
    if (!target) {
      throw new ForbiddenException('User must belong to this client');
    }
    const row = await this.prisma.communicationFolderMember.upsert({
      where: {
        folderId_userId: { folderId, userId: dto.userId },
      },
      create: {
        folderId,
        userId: dto.userId,
        role: dto.role ?? 'viewer',
      },
      update: { role: dto.role ?? 'viewer' },
    });
    this.statsPulse(clientId);
    return row;
  }

  async removeMember(
    actor: AuthenticatedUser,
    folderId: string,
    userId: string,
  ) {
    this.requireUser(actor);
    const clientId = this.requireClient(actor);
    await this.getFolderForClient(folderId, clientId);
    await this.prisma.communicationFolderMember.deleteMany({
      where: { folderId, userId },
    });
    this.statsPulse(clientId);
    return { removed: true };
  }

  async listFiles(actor: AuthenticatedUser, folderId: string) {
    await this.assertFolderAccess(actor, folderId);
    return this.prisma.communicationFile.findMany({
      where: { folderId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async addFile(
    actor: AuthenticatedUser,
    folderId: string,
    dto: CreateCommunicationFileDto,
  ) {
    this.requireUser(actor);
    const clientId = this.requireClient(actor);
    await this.getFolderForClient(folderId, clientId);
    const file = await this.prisma.communicationFile.create({
      data: {
        clientId,
        folderId,
        fileName: dto.fileName,
        fileUrl: dto.fileUrl,
        mimeType: dto.mimeType,
        sizeBytes: dto.sizeBytes,
        uploadedById: actor.userId,
      },
    });
    this.statsPulse(clientId);
    return file;
  }

  async getFolderDetail(actor: AuthenticatedUser, folderId: string) {
    const clientId = this.requireClient(actor);
    const folder = await this.prisma.communicationFolder.findFirst({
      where: { id: folderId, clientId, isActive: true },
      include: {
        members: {
          include: {
            user: {
              select: {
                id: true,
                email: true,
                firstName: true,
                lastName: true,
                fullName: true,
              },
            },
          },
        },
        creator: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
            fullName: true,
          },
        },
        _count: { select: { files: true } },
      },
    });
    if (!folder) throw new NotFoundException('Folder not found');
    if (actor.role === UserRole.USER) {
      return folder;
    }
    const member = await this.prisma.communicationFolderMember.findFirst({
      where: { folderId, userId: actor.userId },
    });
    if (!member && folder.createdById !== actor.userId) {
      throw new ForbiddenException('No access to this folder');
    }
    return folder;
  }

  async updateFolder(
    actor: AuthenticatedUser,
    folderId: string,
    dto: UpdateCommunicationFolderDto,
  ) {
    this.requireUser(actor);
    const clientId = this.requireClient(actor);
    await this.getFolderForClient(folderId, clientId);
    const folder = await this.prisma.communicationFolder.update({
      where: { id: folderId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description?.trim() ?? null }
          : {}),
      },
    });
    this.statsPulse(clientId);
    return folder;
  }

  async archiveFolder(actor: AuthenticatedUser, folderId: string) {
    this.requireUser(actor);
    const clientId = this.requireClient(actor);
    await this.getFolderForClient(folderId, clientId);
    const archived = await this.prisma.communicationFolder.update({
      where: { id: folderId },
      data: { isActive: false },
    });
    this.statsPulse(clientId);
    return archived;
  }

  async removeFile(actor: AuthenticatedUser, folderId: string, fileId: string) {
    this.requireUser(actor);
    const clientId = this.requireClient(actor);
    await this.getFolderForClient(folderId, clientId);
    const file = await this.prisma.communicationFile.findFirst({
      where: { id: fileId, folderId, clientId },
    });
    if (!file) throw new NotFoundException('File not found');
    await this.prisma.communicationFile.delete({ where: { id: fileId } });
    this.statsPulse(clientId);
    return { deleted: true, id: fileId };
  }
}
