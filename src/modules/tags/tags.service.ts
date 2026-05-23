import { Injectable, NotFoundException, ForbiddenException, ConflictException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { CreateTagDto, UpdateTagDto, AssignTagsDto } from './dto/tag.dto';
import { TagModule } from '@prisma/client';

@Injectable()
export class TagsService {
  constructor(private readonly prisma: PrismaService) {}

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId) {
      throw new ForbiddenException('Client tenant required');
    }
    return actor.clientId;
  }

  async list(actor: AuthenticatedUser, module?: TagModule) {
    const clientId = this.requireClient(actor);
    return this.prisma.tag.findMany({
      where: {
        clientId,
        ...(module ? { module } : {}),
      },
      orderBy: { name: 'asc' },
    });
  }

  async create(actor: AuthenticatedUser, dto: CreateTagDto) {
    const clientId = this.requireClient(actor);
    const existing = await this.prisma.tag.findFirst({
      where: {
        clientId,
        name: dto.name.trim(),
        module: dto.module,
      },
    });

    if (existing) {
      throw new ConflictException(`Tag with name "${dto.name}" already exists in module ${dto.module}.`);
    }

    return this.prisma.tag.create({
      data: {
        clientId,
        name: dto.name.trim(),
        color: dto.color,
        module: dto.module,
        description: dto.description?.trim() || null,
      },
    });
  }

  async update(actor: AuthenticatedUser, id: string, dto: UpdateTagDto) {
    const clientId = this.requireClient(actor);
    const tag = await this.prisma.tag.findFirst({
      where: { id, clientId },
    });

    if (!tag) {
      throw new NotFoundException('Tag not found');
    }

    if (dto.name) {
      const existingName = await this.prisma.tag.findFirst({
        where: {
          clientId,
          name: dto.name.trim(),
          module: tag.module,
          id: { not: id },
        },
      });
      if (existingName) {
        throw new ConflictException(`Tag with name "${dto.name}" already exists in this module.`);
      }
    }

    return this.prisma.tag.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        color: dto.color,
        description: dto.description !== undefined ? (dto.description?.trim() || null) : undefined,
      },
    });
  }

  async remove(actor: AuthenticatedUser, id: string) {
    const clientId = this.requireClient(actor);
    const tag = await this.prisma.tag.findFirst({
      where: { id, clientId },
    });

    if (!tag) {
      throw new NotFoundException('Tag not found');
    }

    await this.prisma.tag.delete({
      where: { id },
    });

    return { deleted: true };
  }

  async assign(actor: AuthenticatedUser, dto: AssignTagsDto) {
    const clientId = this.requireClient(actor);

    // 1. Verify all tagIds belong to this client and module
    if (dto.tagIds.length > 0) {
      const matchedTags = await this.prisma.tag.findMany({
        where: {
          id: { in: dto.tagIds },
          clientId,
          module: dto.module,
        },
      });

      if (matchedTags.length !== dto.tagIds.length) {
        throw new BadRequestException('Some tags could not be verified or do not belong to this module.');
      }
    }

    // 2. Verify target record exists and belongs to the client tenant
    switch (dto.module) {
      case TagModule.CRM_CLIENT: {
        const record = await this.prisma.crmClientRecordV2.findFirst({
          where: { id: dto.recordId, clientId },
        });
        if (!record) throw new NotFoundException('Client record not found');
        break;
      }
      case TagModule.CRM_CONTACT: {
        const record = await this.prisma.crmContactV2.findFirst({
          where: { id: dto.recordId, clientId },
        });
        if (!record) throw new NotFoundException('Contact not found');
        break;
      }
      case TagModule.CRM_ENTITY: {
        const record = await this.prisma.crmEntityV2.findFirst({
          where: { id: dto.recordId, clientId },
        });
        if (!record) throw new NotFoundException('Entity not found');
        break;
      }
      case TagModule.TASK: {
        const record = await this.prisma.task.findFirst({
          where: { id: dto.recordId, clientId },
        });
        if (!record) throw new NotFoundException('Task not found');
        break;
      }
      case TagModule.EMAIL: {
        const record = await this.prisma.emailMessage.findFirst({
          where: { id: dto.recordId, clientId },
        });
        if (!record) throw new NotFoundException('Email message not found');
        break;
      }
      case TagModule.FILE: {
        const record = await this.prisma.communicationFile.findFirst({
          where: { id: dto.recordId, clientId },
        });
        if (!record) throw new NotFoundException('File not found');
        break;
      }
      case TagModule.FOLDER: {
        const record = await this.prisma.communicationFolder.findFirst({
          where: { id: dto.recordId, clientId },
        });
        if (!record) throw new NotFoundException('Folder not found');
        break;
      }
      default:
        throw new BadRequestException(`Unsupported module type: ${dto.module}`);
    }

    // 3. Sync relationship table transactional
    return this.prisma.$transaction(async (tx) => {
      switch (dto.module) {
        case TagModule.CRM_CLIENT:
          await tx.crmClientRecordTag.deleteMany({ where: { recordId: dto.recordId } });
          if (dto.tagIds.length > 0) {
            await tx.crmClientRecordTag.createMany({
              data: dto.tagIds.map((tagId) => ({ recordId: dto.recordId, tagId })),
            });
          }
          break;
        case TagModule.CRM_CONTACT:
          await tx.crmContactTag.deleteMany({ where: { contactId: dto.recordId } });
          if (dto.tagIds.length > 0) {
            await tx.crmContactTag.createMany({
              data: dto.tagIds.map((tagId) => ({ contactId: dto.recordId, tagId })),
            });
          }
          break;
        case TagModule.CRM_ENTITY:
          await tx.crmEntityTag.deleteMany({ where: { entityId: dto.recordId } });
          if (dto.tagIds.length > 0) {
            await tx.crmEntityTag.createMany({
              data: dto.tagIds.map((tagId) => ({ entityId: dto.recordId, tagId })),
            });
          }
          break;
        case TagModule.TASK:
          await tx.taskTag.deleteMany({ where: { taskId: dto.recordId } });
          if (dto.tagIds.length > 0) {
            await tx.taskTag.createMany({
              data: dto.tagIds.map((tagId) => ({ taskId: dto.recordId, tagId })),
            });
          }
          break;
        case TagModule.EMAIL:
          await tx.emailMessageTagV2.deleteMany({ where: { messageId: dto.recordId } });
          if (dto.tagIds.length > 0) {
            await tx.emailMessageTagV2.createMany({
              data: dto.tagIds.map((tagId) => ({ messageId: dto.recordId, tagId })),
            });
          }
          break;
        case TagModule.FILE:
          await tx.communicationFileTag.deleteMany({ where: { fileId: dto.recordId } });
          if (dto.tagIds.length > 0) {
            await tx.communicationFileTag.createMany({
              data: dto.tagIds.map((tagId) => ({ fileId: dto.recordId, tagId })),
            });
          }
          break;
        case TagModule.FOLDER:
          await tx.communicationFolderTag.deleteMany({ where: { folderId: dto.recordId } });
          if (dto.tagIds.length > 0) {
            await tx.communicationFolderTag.createMany({
              data: dto.tagIds.map((tagId) => ({ folderId: dto.recordId, tagId })),
            });
          }
          break;
      }
      return { success: true };
    });
  }
}
