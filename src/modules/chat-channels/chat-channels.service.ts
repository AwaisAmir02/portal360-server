import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateChannelDto } from './dto/create-channel.dto';

const MAX_CHANNELS_PER_CLIENT = 50;

@Injectable()
export class ChatChannelsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(clientId: string, userId: string, dto: CreateChannelDto) {
    const count = await this.prisma.chatChannel.count({
      where: { clientId, isArchived: false },
    });
    if (count >= MAX_CHANNELS_PER_CLIENT) {
      throw new BadRequestException(
        `Maximum ${MAX_CHANNELS_PER_CLIENT} channels allowed per workspace`,
      );
    }

    const memberIds = Array.from(new Set([userId, ...(dto.memberUserIds ?? [])]));

    return this.prisma.chatChannel.create({
      data: {
        clientId,
        createdById: userId,
        name: dto.name.trim(),
        description: dto.description?.trim() ?? null,
        isPrivate: dto.isPrivate ?? false,
        members: {
          create: memberIds.map((uid) => ({
            userId: uid,
            role: uid === userId ? 'owner' : 'member',
          })),
        },
      },
      include: {
        members: {
          include: {
            user: { select: { id: true, firstName: true, lastName: true, email: true } },
          },
        },
      },
    });
  }

  async list(clientId: string, userId: string) {
    return this.prisma.chatChannel.findMany({
      where: {
        clientId,
        isArchived: false,
        OR: [
          { isPrivate: false },
          { members: { some: { userId } } },
        ],
      },
      include: {
        members: {
          include: {
            user: { select: { id: true, firstName: true, lastName: true, email: true } },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async addMember(clientId: string, channelId: string, userIdToAdd: string) {
    const channel = await this.prisma.chatChannel.findFirst({
      where: { id: channelId, clientId },
    });
    if (!channel) throw new NotFoundException('Channel not found');

    return this.prisma.chatChannelMember.upsert({
      where: { channelId_userId: { channelId, userId: userIdToAdd } },
      create: { channelId, userId: userIdToAdd, role: 'member' },
      update: {},
    });
  }

  async removeMember(clientId: string, channelId: string, userIdToRemove: string) {
    const channel = await this.prisma.chatChannel.findFirst({
      where: { id: channelId, clientId },
    });
    if (!channel) throw new NotFoundException('Channel not found');

    await this.prisma.chatChannelMember.deleteMany({
      where: { channelId, userId: userIdToRemove },
    });
    return { removed: true };
  }

  async archive(clientId: string, channelId: string) {
    const channel = await this.prisma.chatChannel.findFirst({
      where: { id: channelId, clientId },
    });
    if (!channel) throw new NotFoundException('Channel not found');
    return this.prisma.chatChannel.update({
      where: { id: channelId },
      data: { isArchived: true },
    });
  }
}
