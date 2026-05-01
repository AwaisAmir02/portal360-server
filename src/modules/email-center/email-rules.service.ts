import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import { Prisma, EmailRuleExecutionStatus, EmailRuleConditionField, EmailRuleConditionOperator, EmailRuleActionType } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateEmailRuleDto, UpdateEmailRuleDto } from './dto/create-email-rule.dto';

@Injectable()
export class EmailRulesService {
  private readonly logger = new Logger(EmailRulesService.name);

  constructor(private readonly prisma: PrismaService) { }

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new ForbiddenException('Client context required');
    return actor.clientId;
  }

  // --- CRUD Operations ---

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
        description: dto.description,
        conditions: dto.conditions as unknown as Prisma.InputJsonValue,
        actions: dto.actions as unknown as Prisma.InputJsonValue,
        priority: dto.priority ?? 0,
        stopIfMatch: dto.stopIfMatch ?? false,
      },
    });
  }


  async applyRulesToMessage(clientId: string, messageId: string, emailData: any) {
    // 1. Fetch active rules for the client
    const rules = await this.prisma.emailRule.findMany({
      where: { clientId, isActive: true },
      orderBy: { priority: 'asc' },
    });

    for (const rule of rules) {
      const conditions = rule.conditions as any[];
      const actions = rule.actions as any[];

      // 2. Evaluate if all conditions match
      const conditionsMatched = this.evaluateConditions(conditions, emailData);

      // 3. Create Execution Log for Audit
      const log = await this.prisma.emailRuleExecutionLog.create({
        data: {
          clientId,
          ruleId: rule.id,
          messageId: messageId,
          conditionsMatched,
          status: conditionsMatched ? EmailRuleExecutionStatus.COMPLETED : EmailRuleExecutionStatus.SKIPPED,
          emailContext: { subject: emailData.subject, from: emailData.from },
        },
      });

      if (conditionsMatched) {
        try {
          const actionResults: any[] = [];
          // 4. Execute Each Action
          for (const action of actions) {
            const result = await this.executeSingleAction(messageId, action);
            actionResults.push({ type: action.type, success: true, ...result });
          }

          // Update log with executed actions
          await this.prisma.emailRuleExecutionLog.update({
            where: { id: log.id },
            data: { actionsExecuted: actionResults as unknown as Prisma.InputJsonValue },
          });

          // 5. Outlook Style: Stop processing further rules if enabled
          if (rule.stopIfMatch) {
            this.logger.log(`Stopping rules for message ${messageId} due to stopIfMatch on rule ${rule.name}`);
            break;
          }
        } catch (error: any) {
          await this.prisma.emailRuleExecutionLog.update({
            where: { id: log.id },
            data: { status: EmailRuleExecutionStatus.FAILED, errorMessage: error?.message },
          });
        }
      }
    }
  }

  private evaluateConditions(conditions: any[], email: any): boolean {
    return conditions.every((c) => {
      const field = c.field as EmailRuleConditionField;
      const op = c.operator as EmailRuleConditionOperator;
      const targetValue = String(c.value).toLowerCase();

      let actualValue = '';
      if (field === 'SUBJECT') actualValue = email.subject;
      else if (field === 'FROM') actualValue = email.from;
      else if (field === 'BODY') actualValue = email.body || email.snippet;
      else if (field === 'FROM_DOMAIN') actualValue = email.from?.split('@')[1];

      const actual = String(actualValue || '').toLowerCase();

      switch (op) {
        case 'EQUALS': return actual === targetValue;
        case 'CONTAINS': return actual.includes(targetValue);
        case 'NOT_CONTAINS': return !actual.includes(targetValue);
        case 'STARTS_WITH': return actual.startsWith(targetValue);
        case 'ENDS_WITH': return actual.endsWith(targetValue);
        default: return false;
      }
    });
  }

  private async executeSingleAction(messageId: string, action: any) {
    const type = action.type as EmailRuleActionType;

    switch (type) {
      case 'TAG':
        return this.prisma.emailMessageTag.upsert({
          where: { messageId_tagId: { messageId, tagId: action.value } },
          create: { messageId, tagId: action.value },
          update: {},
        });
      case 'MARK_AS_READ':
        return this.prisma.emailMessage.update({
          where: { id: messageId },
          data: { isRead: true },
        });
      case 'ASSIGN_TO_USER':
        return this.prisma.emailMessage.update({
          where: { id: messageId },
          data: { assignedToId: action.value },
        });
      default:
        this.logger.warn(`Action type ${type} not yet implemented`);
        return { skipped: true };
    }
  }

  async update(actor: AuthenticatedUser, ruleId: string, dto: UpdateEmailRuleDto) {
    const clientId = this.requireClient(actor);
    const rule = await this.prisma.emailRule.findFirst({ where: { id: ruleId, clientId } });
    if (!rule) throw new NotFoundException('Rule not found');

    return this.prisma.emailRule.update({
      where: { id: ruleId },
      data: {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.description !== undefined && { description: dto.description }),
        ...(dto.isActive !== undefined && { isActive: dto.isActive }),
        ...(dto.stopIfMatch !== undefined && { stopIfMatch: dto.stopIfMatch }),
        ...(dto.priority !== undefined && { priority: dto.priority }),
        ...(dto.conditions !== undefined && { conditions: dto.conditions as any }),
        ...(dto.actions !== undefined && { actions: dto.actions as any }),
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

  async getExecutionHistory(
    actor: AuthenticatedUser,
    filter: { ruleId?: string; messageId?: string; limit: number },
  ) {
    const clientId = this.requireClient(actor);
    return this.prisma.emailRuleExecutionLog.findMany({
      where: {
        clientId,
        ...(filter.ruleId && { ruleId: filter.ruleId }),
        ...(filter.messageId && { messageId: filter.messageId }),
      },
      include: { rule: true },
      orderBy: { executedAt: 'desc' },
      take: filter.limit,
    });
  }

  async testRule(actor: AuthenticatedUser, ruleId: string, dto: any) {
    const clientId = this.requireClient(actor);
    const rule = await this.prisma.emailRule.findFirst({ where: { id: ruleId, clientId } });
    if (!rule) throw new NotFoundException('Rule not found');

    const conditions = rule.conditions as any[];
    const matches = this.evaluateConditions(conditions, dto.sampleEmail);

    return {
      ruleName: rule.name,
      matches,
      sampleDataProvided: dto.sampleEmail,
      timestamp: new Date(),
      status: matches ? 'Rule would trigger' : 'Rule would not trigger',
    };
  }
}