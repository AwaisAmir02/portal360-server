import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { AzureOpenAiService } from '../../common/services/azure-openai.service';
import { CreateProposalDto, UpdateProposalDto, SaveBlocksDto, AiGenerateDto } from './dto/proposal.dto';

@Injectable()
export class ProposalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AzureOpenAiService,
  ) {}

  private requireStaff(actor: AuthenticatedUser) {
    if (actor.role === 'CLIENT') throw new ForbiddenException('Staff only');
    return actor.clientId!;
  }

  async list(actor: AuthenticatedUser) {
    const clientId = this.requireStaff(actor);
    return this.prisma.proposal.findMany({
      where: { clientId },
      include: {
        entity: { select: { id: true, entityName: true } },
        createdBy: { select: { id: true, firstName: true, lastName: true } },
        _count: { select: { blocks: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async get(actor: AuthenticatedUser, id: string) {
    const clientId = this.requireStaff(actor);
    const proposal = await this.prisma.proposal.findFirst({
      where: { id, clientId },
      include: {
        blocks: { orderBy: { position: 'asc' } },
        entity: { select: { id: true, entityName: true, entityType: true } },
        createdBy: { select: { id: true, firstName: true, lastName: true } },
      },
    });
    if (!proposal) throw new NotFoundException('Proposal not found');
    return proposal;
  }

  async getByShareToken(token: string) {
    const proposal = await this.prisma.proposal.findUnique({
      where: { shareToken: token },
      include: {
        blocks: { orderBy: { position: 'asc' } },
        entity: { select: { entityName: true } },
      },
    });
    if (!proposal) throw new NotFoundException('Proposal not found');
    return proposal;
  }

  async create(actor: AuthenticatedUser, dto: CreateProposalDto) {
    const clientId = this.requireStaff(actor);
    return this.prisma.proposal.create({
      data: {
        clientId,
        title: dto.title,
        subtitle: dto.subtitle,
        entityId: dto.entityId,
        theme: dto.theme as Prisma.InputJsonValue | undefined,
        coverLogoUrl: dto.coverLogoUrl,
        createdById: actor.userId,
      },
    });
  }

  async update(actor: AuthenticatedUser, id: string, dto: UpdateProposalDto) {
    const clientId = this.requireStaff(actor);
    await this.findOrFail(id, clientId);
    const updateData: Prisma.ProposalUpdateInput = {};
    if (dto.title !== undefined) updateData.title = dto.title;
    if (dto.subtitle !== undefined) updateData.subtitle = dto.subtitle;
    if (dto.entityId !== undefined) updateData.entity = { connect: { id: dto.entityId } };
    if (dto.theme !== undefined) updateData.theme = dto.theme as Prisma.InputJsonValue;
    if (dto.coverLogoUrl !== undefined) updateData.coverLogoUrl = dto.coverLogoUrl;
    if (dto.status !== undefined) updateData.status = dto.status as any;
    return this.prisma.proposal.update({ where: { id }, data: updateData });
  }

  async saveBlocks(actor: AuthenticatedUser, id: string, dto: SaveBlocksDto) {
    const clientId = this.requireStaff(actor);
    await this.findOrFail(id, clientId);
    await this.prisma.$transaction([
      this.prisma.proposalBlock.deleteMany({ where: { proposalId: id } }),
      this.prisma.proposalBlock.createMany({
        data: dto.blocks.map((b) => ({
          id: b.id,
          proposalId: id,
          type: b.type as any,
          position: b.position,
          content: b.content as Prisma.InputJsonValue,
        })),
      }),
      this.prisma.proposal.update({ where: { id }, data: { updatedAt: new Date() } }),
    ]);
    return { ok: true };
  }

  async remove(actor: AuthenticatedUser, id: string) {
    const clientId = this.requireStaff(actor);
    await this.findOrFail(id, clientId);
    await this.prisma.proposal.delete({ where: { id } });
    return { ok: true };
  }

  async aiGenerate(actor: AuthenticatedUser, dto: AiGenerateDto) {
    this.requireStaff(actor);

    if (dto.blockType && dto.existingContent) {
      // Block-level AI assist
      const text = await this.ai.chat({
        messages: [
          {
            role: 'system',
            content: `You are a professional proposal writer. Improve or rewrite the given ${dto.blockType} block content. Return only the improved content as plain text or simple markdown. Be concise and professional.`,
          },
          {
            role: 'user',
            content: `${dto.existingContent}\n\nInstruction: ${dto.prompt}`,
          },
        ],
        maxTokens: 600,
        temperature: 0.7,
      });
      return { content: text };
    }

    // Full proposal generation
    const entityContext = dto.entityName ? ` for ${dto.entityName}` : '';
    const systemPrompt = `You are an expert business proposal writer. Generate a professional proposal${entityContext}.
Return a JSON array of blocks. Each block has: type (COVER|HEADING|TEXT|DIVIDER|TABLE), and content object.

Block content shapes:
- COVER: { title, subtitle, tagline }
- HEADING: { text, level (1|2|3) }
- TEXT: { html } (use simple HTML: <p>, <strong>, <ul>, <li>)
- DIVIDER: {}
- TABLE: { headers: string[], rows: string[][] }

Return ONLY valid JSON array, no markdown fences.`;

    const text = await this.ai.chat({
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: dto.prompt },
      ],
      maxTokens: 3000,
      temperature: 0.7,
    });

    let blocks: unknown[];
    try {
      const cleaned = text.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```\s*$/i, '').trim();
      blocks = JSON.parse(cleaned);
    } catch {
      blocks = [
        { type: 'HEADING', content: { text: 'Proposal', level: 1 } },
        { type: 'TEXT', content: { html: `<p>${text}</p>` } },
      ];
    }

    return { blocks };
  }

  private async findOrFail(id: string, clientId: string) {
    const p = await this.prisma.proposal.findFirst({ where: { id, clientId } });
    if (!p) throw new NotFoundException('Proposal not found');
    return p;
  }
}
