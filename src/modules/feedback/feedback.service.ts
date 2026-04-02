import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateFeedbackDto } from './dto/create-feedback.dto';

@Injectable()
export class FeedbackService {
  private readonly logger = new Logger(FeedbackService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async create(actor: AuthenticatedUser, dto: CreateFeedbackDto) {
    const row = await this.prisma.feedback.create({
      data: {
        userId: actor.userId,
        clientId: actor.clientId ?? undefined,
        type: dto.type?.trim() || 'general',
        message: dto.message.trim(),
        ...(dto.imageUrls?.length
          ? { imageUrls: dto.imageUrls as object }
          : {}),
      },
    });

    const saasUrl = this.config.get<string>('saasAdmin.url', '')?.trim();
    const saasKey = this.config.get<string>('saasAdmin.apiKey', '')?.trim();
    if (saasUrl && saasKey) {
      try {
        const res = await fetch(`${saasUrl.replace(/\/$/, '')}/api/feedback`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': saasKey,
          },
          body: JSON.stringify({
            message: row.message,
            type: row.type,
            imageUrls: dto.imageUrls ?? [],
            userId: actor.userId,
            clientId: actor.clientId,
            feedbackId: row.id,
          }),
        });
        if (!res.ok) {
          this.logger.warn({
            msg: 'feedback_saas_forward_failed',
            status: res.status,
          });
        }
      } catch (e) {
        this.logger.warn({
          msg: 'feedback_saas_forward_error',
          err: String(e),
        });
      }
    }

    return row;
  }

  async listForClient(actor: AuthenticatedUser) {
    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException(
        'Only the tenant owner can list all feedback for the client',
      );
    }
    if (!actor.clientId) {
      throw new ForbiddenException('No client context');
    }
    return this.prisma.feedback.findMany({
      where: { clientId: actor.clientId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        user: {
          select: {
            id: true,
            email: true,
            fullName: true,
          },
        },
      },
    });
  }

  async listMine(actor: AuthenticatedUser) {
    return this.prisma.feedback.findMany({
      where: { userId: actor.userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }
}
