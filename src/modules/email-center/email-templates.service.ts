import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateEmailTemplateDto,
  UpdateEmailTemplateDto,
} from './dto/create-email-template.dto';
import { CreateEmailSignatureDto } from './dto/create-email-signature.dto';

@Injectable()
export class EmailTemplatesService {
  constructor(private readonly prisma: PrismaService) {}

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new ForbiddenException('Client context required');
    return actor.clientId;
  }

  // ── Templates ──────────────────────────────────────────────────────────────

  async listTemplates(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    return this.prisma.emailTemplate.findMany({
      where: {
        clientId,
        OR: [{ isShared: true }, { createdById: actor.userId }],
      },
      select: {
        id: true,
        name: true,
        subject: true,
        isShared: true,
        createdById: true,
        createdAt: true,
      },
      orderBy: { name: 'asc' },
    });
  }

  async getTemplate(actor: AuthenticatedUser, templateId: string) {
    const clientId = this.requireClient(actor);
    const t = await this.prisma.emailTemplate.findFirst({
      where: {
        id: templateId,
        clientId,
        OR: [{ isShared: true }, { createdById: actor.userId }],
      },
    });
    if (!t) throw new NotFoundException('Template not found');
    return t;
  }

  async createTemplate(actor: AuthenticatedUser, dto: CreateEmailTemplateDto) {
    const clientId = this.requireClient(actor);
    return this.prisma.emailTemplate.create({
      data: {
        clientId,
        createdById: actor.userId,
        name: dto.name,
        subject: dto.subject,
        bodyHtml: dto.bodyHtml,
        isShared: dto.isShared ?? true,
      },
    });
  }

  async updateTemplate(
    actor: AuthenticatedUser,
    templateId: string,
    dto: UpdateEmailTemplateDto,
  ) {
    const clientId = this.requireClient(actor);
    const t = await this.prisma.emailTemplate.findFirst({
      where: { id: templateId, clientId, createdById: actor.userId },
    });
    if (!t) throw new NotFoundException('Template not found or not editable');
    return this.prisma.emailTemplate.update({
      where: { id: templateId },
      data: {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.subject !== undefined && { subject: dto.subject }),
        ...(dto.bodyHtml !== undefined && { bodyHtml: dto.bodyHtml }),
        ...(dto.isShared !== undefined && { isShared: dto.isShared }),
      },
    });
  }

  async deleteTemplate(actor: AuthenticatedUser, templateId: string) {
    const clientId = this.requireClient(actor);
    const t = await this.prisma.emailTemplate.findFirst({
      where: { id: templateId, clientId, createdById: actor.userId },
    });
    if (!t) throw new NotFoundException('Template not found');
    await this.prisma.emailTemplate.delete({ where: { id: templateId } });
    return { success: true };
  }

  // ── Signatures ─────────────────────────────────────────────────────────────

  async listSignatures(actor: AuthenticatedUser) {
    return this.prisma.emailSignature.findMany({
      where: { userId: actor.userId },
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    });
  }

  async createSignature(actor: AuthenticatedUser, dto: CreateEmailSignatureDto) {
    this.requireClient(actor);
    const sig = await this.prisma.emailSignature.create({
      data: {
        accountId: dto.accountId,
        userId: actor.userId,
        name: dto.name,
        bodyHtml: dto.bodyHtml,
        isDefault: dto.isDefault ?? false,
      },
    });
    if (dto.isDefault) {
      await this.prisma.emailSignature.updateMany({
        where: { userId: actor.userId, id: { not: sig.id } },
        data: { isDefault: false },
      });
    }
    return sig;
  }

  async deleteSignature(actor: AuthenticatedUser, sigId: string) {
    const sig = await this.prisma.emailSignature.findFirst({
      where: { id: sigId, userId: actor.userId },
    });
    if (!sig) throw new NotFoundException('Signature not found');
    await this.prisma.emailSignature.delete({ where: { id: sigId } });
    return { success: true };
  }
}
