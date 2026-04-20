import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateEmailRuleDto, UpdateEmailRuleDto } from './dto/create-email-rule.dto';

@Injectable()
export class EmailRulesService {
  constructor(private readonly prisma: PrismaService) {}

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new ForbiddenException('Client context required');
    return actor.clientId;
  }

  async list(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    return this.prisma.emailRule.findMany({
      where: { clientId },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async create(actor: AuthenticatedUser, dto: CreateEmailRuleDto) {
    const clientId = this.requireClient(actor);
    return this.prisma.emailRule.create({
      data: {
        clientId,
        createdById: actor.userId,
        name: dto.name,
        conditions: dto.conditions as Prisma.InputJsonValue,
        actions: dto.actions as Prisma.InputJsonValue,
        priority: dto.priority ?? 0,
      },
    });
  }

  async update(actor: AuthenticatedUser, ruleId: string, dto: UpdateEmailRuleDto) {
    const clientId = this.requireClient(actor);
    const rule = await this.prisma.emailRule.findFirst({ where: { id: ruleId, clientId } });
    if (!rule) throw new NotFoundException('Rule not found');
    return this.prisma.emailRule.update({
      where: { id: ruleId },
      data: {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.isActive !== undefined && { isActive: dto.isActive }),
        ...(dto.conditions !== undefined && {
          conditions: dto.conditions as Prisma.InputJsonValue,
        }),
        ...(dto.actions !== undefined && {
          actions: dto.actions as Prisma.InputJsonValue,
        }),
        ...(dto.priority !== undefined && { priority: dto.priority }),
      },
    });
  }

  async delete(actor: AuthenticatedUser, ruleId: string) {
    const clientId = this.requireClient(actor);
    const rule = await this.prisma.emailRule.findFirst({ where: { id: ruleId, clientId } });
    if (!rule) throw new NotFoundException('Rule not found');
    await this.prisma.emailRule.delete({ where: { id: ruleId } });
    return { success: true };
  }

  async applyRulesToMessage(
    clientId: string,
    messageId: string,
    from: string,
    subject: string,
    snippet: string,
  ) {
    const rules = await this.prisma.emailRule.findMany({
      where: { clientId, isActive: true },
      orderBy: { priority: 'asc' },
    });

    for (const rule of rules) {
      const conditions = rule.conditions as Array<{
        field: string;
        op: string;
        value: string;
      }>;
      const actions = rule.actions as Array<{ type: string; value: string }>;

      const matches = conditions.every((c) => {
        const target =
          c.field === 'from' ? from : c.field === 'subject' ? subject : snippet;
        if (c.op === 'contains')
          return target.toLowerCase().includes(c.value.toLowerCase());
        if (c.op === 'equals')
          return target.toLowerCase() === c.value.toLowerCase();
        return false;
      });

      if (!matches) continue;

      for (const action of actions) {
        if (action.type === 'tag') {
          await this.prisma.emailMessageTag.upsert({
            where: { messageId_tagId: { messageId, tagId: action.value } },
            create: { messageId, tagId: action.value },
            update: {},
          });
        } else if (action.type === 'mark_read') {
          await this.prisma.emailMessage.update({
            where: { id: messageId },
            data: { isRead: true },
          });
        } else if (action.type === 'assign') {
          await this.prisma.emailMessage.update({
            where: { id: messageId },
            data: { assignedToId: action.value },
          });
        }
      }
    }
  }
}
