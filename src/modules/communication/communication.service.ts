import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { StoredAssetResourceType, UserRole } from '@prisma/client';
import { RealtimeEventsService } from '../../common/services/realtime-events.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from '../../storage/storage.service';
import { AddFolderMemberDto } from './dto/add-folder-member.dto';
import { CreateCommunicationFileDto } from './dto/create-communication-file.dto';
import { CreateFolderDto } from './dto/create-folder.dto';
import { UpdateCommunicationFolderDto } from './dto/update-folder.dto';

@Injectable()
export class CommunicationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeEventsService,
    private readonly storage: StorageService,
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

  private async resolveEntityContext(
    clientId: string,
    entityId?: string | null,
  ): Promise<string | null> {
    const trimmed = entityId?.trim();
    if (!trimmed) return null;
    const entity = await this.prisma.crmEntityV2.findFirst({
      where: { id: trimmed, clientId },
      select: { id: true },
    });
    if (!entity) {
      throw new NotFoundException('CRM client not found');
    }
    return entity.id;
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

  private async attachStoredAsset(
    fileUrl: string,
    resourceId: string,
  ): Promise<void> {
    const assetId = this.storage.assetIdFromUrl(fileUrl);
    if (!assetId) return;
    await this.storage.attachResource(assetId, resourceId);
  }

  listFolders(actor: AuthenticatedUser, entityId?: string) {
    const clientId = this.requireClient(actor);
    const crmEntityId = entityId?.trim() || undefined;
    const whereBase = {
      clientId,
      isActive: true,
      ...(crmEntityId ? { crmEntityId } : {}),
    };
    if (actor.role === UserRole.USER) {
      return this.prisma.communicationFolder.findMany({
        where: whereBase,
        orderBy: { updatedAt: 'desc' },
        include: {
          _count: { select: { members: true, files: true } },
          tagsRelation: {
            include: {
              tag: true,
            },
          },
        },
      });
    }
    return this.prisma.communicationFolder.findMany({
      where: {
        ...whereBase,
        OR: [
          { createdById: actor.userId },
          { members: { some: { userId: actor.userId } } },
        ],
      },
      orderBy: { updatedAt: 'desc' },
      include: {
        _count: { select: { members: true, files: true } },
        tagsRelation: {
          include: {
            tag: true,
          },
        },
      },
    });
  }

  async createFolder(actor: AuthenticatedUser, dto: CreateFolderDto) {
    this.requireUser(actor);
    const clientId = this.requireClient(actor);
    const crmEntityId = await this.resolveEntityContext(clientId, dto.entityId);
    const row = await this.prisma.communicationFolder.create({
      data: {
        clientId,
        crmEntityId,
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
      include: {
        tagsRelation: {
          include: {
            tag: true,
          },
        },
      },
    });
  }

  async addFile(
    actor: AuthenticatedUser,
    folderId: string,
    dto: CreateCommunicationFileDto,
  ) {
    this.requireUser(actor);
    const clientId = this.requireClient(actor);
    const folder = await this.getFolderForClient(folderId, clientId);
    const resolved = await this.storage.resolveInputUrl({
      fileUrl: dto.fileUrl.trim(),
      fileName: dto.fileName.trim(),
      mimeType: dto.mimeType?.trim() || null,
      sizeBytes: dto.sizeBytes ?? null,
      clientId,
      ownerUserId: actor.userId,
      resourceType: StoredAssetResourceType.COMMUNICATION_FILE,
      metadata: { folderId },
      scope: `communication-${folderId}`,
      cloneExistingAsset: true,
    });
    const file = await this.prisma.communicationFile.create({
      data: {
        clientId,
        crmEntityId: folder.crmEntityId,
        folderId,
        fileName: resolved.fileName,
        fileUrl: resolved.fileUrl,
        mimeType: resolved.mimeType,
        sizeBytes: resolved.sizeBytes,
        uploadedById: actor.userId,
      },
    });
    await this.attachStoredAsset(file.fileUrl, file.id);
    this.statsPulse(clientId);
    return file;
  }

  async uploadFile(
    actor: AuthenticatedUser,
    folderId: string,
    file: Express.Multer.File,
  ) {
    this.requireUser(actor);
    const clientId = this.requireClient(actor);
    const folder = await this.getFolderForClient(folderId, clientId);
    if (!file?.buffer?.length) {
      throw new BadRequestException('File is required');
    }
    const uploaded = await this.storage.uploadBuffer({
      buffer: file.buffer,
      fileName: file.originalname,
      mimeType: file.mimetype || null,
      clientId,
      ownerUserId: actor.userId,
      resourceType: StoredAssetResourceType.COMMUNICATION_FILE,
      metadata: { folderId, source: 'multipart-upload' },
      scope: `communication-${folderId}`,
    });
    const created = await this.prisma.communicationFile.create({
      data: {
        clientId,
        crmEntityId: folder.crmEntityId,
        folderId,
        fileName: uploaded.fileName,
        fileUrl: uploaded.fileUrl,
        mimeType: uploaded.mimeType,
        sizeBytes: uploaded.sizeBytes,
        uploadedById: actor.userId,
      },
    });
    await this.attachStoredAsset(created.fileUrl, created.id);
    this.statsPulse(clientId);
    return created;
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
        tagsRelation: {
          include: {
            tag: true,
          },
        },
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
    const existing = await this.getFolderForClient(folderId, clientId);
    if (existing.isSystemLocked && (dto.name !== undefined || dto.description !== undefined)) {
      throw new BadRequestException('System mailbox folders cannot be renamed');
    }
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
    const existing = await this.getFolderForClient(folderId, clientId);
    if (existing.isSystemLocked) {
      throw new BadRequestException('System mailbox folders cannot be deleted');
    }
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
    await this.storage.deactivateAssetByUrl(file.fileUrl);
    await this.prisma.communicationFile.delete({ where: { id: fileId } });
    this.statsPulse(clientId);
    return { deleted: true, id: fileId };
  }
}
