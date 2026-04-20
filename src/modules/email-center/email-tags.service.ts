import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateEmailTagDto, UpdateEmailTagDto } from './dto/create-email-tag.dto';

@Injectable()
export class EmailTagsService {
  constructor(private readonly prisma: PrismaService) {}

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new ForbiddenException('Client context required');
    return actor.clientId;
  }

  async list(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    return this.prisma.emailTag.findMany({
      where: { clientId },
      include: { _count: { select: { messages: true } } },
      orderBy: { name: 'asc' },
    });
  }

  async create(actor: AuthenticatedUser, dto: CreateEmailTagDto) {
    const clientId = this.requireClient(actor);
    const existing = await this.prisma.emailTag.findFirst({
      where: { clientId, name: { equals: dto.name, mode: 'insensitive' } },
    });
    if (existing) throw new ConflictException('Tag name already exists');
    return this.prisma.emailTag.create({
      data: { clientId, name: dto.name, color: dto.color ?? '#8b5cf6' },
    });
  }

  async update(actor: AuthenticatedUser, tagId: string, dto: UpdateEmailTagDto) {
    const clientId = this.requireClient(actor);
    const tag = await this.prisma.emailTag.findFirst({ where: { id: tagId, clientId } });
    if (!tag) throw new NotFoundException('Tag not found');
    return this.prisma.emailTag.update({
      where: { id: tagId },
      data: {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.color !== undefined && { color: dto.color }),
      },
    });
  }

  async delete(actor: AuthenticatedUser, tagId: string) {
    const clientId = this.requireClient(actor);
    const tag = await this.prisma.emailTag.findFirst({ where: { id: tagId, clientId } });
    if (!tag) throw new NotFoundException('Tag not found');
    await this.prisma.emailTag.delete({ where: { id: tagId } });
    return { success: true };
  }
}
