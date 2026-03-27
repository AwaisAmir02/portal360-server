import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

type PlanLimits = Record<string, number | string | boolean | null | undefined>;

@Injectable()
export class PlanLimitsService {
  constructor(private readonly prisma: PrismaService) {}

  private normalizeLimit(raw: unknown): number | null {
    if (raw == null) return null;
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
    if (typeof raw === 'string') {
      const lower = raw.trim().toLowerCase();
      if (lower === 'unlimited') return null;
      const parsed = Number(lower);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  }

  private async getPlanLimits(clientId: string): Promise<PlanLimits> {
    const sub = await this.prisma.subscription.findUnique({
      where: { clientId },
      include: { plan: true },
    });
    if (!sub) throw new NotFoundException('Subscription not found for client');
    if (sub.status === 'EXPIRED' || sub.status === 'CANCELED') {
      throw new ForbiddenException('Subscription is not active');
    }
    const limits = (sub.plan.limits ?? {}) as PlanLimits;
    return limits;
  }

  async assertCanCreateUser(clientId: string): Promise<void> {
    const limits = await this.getPlanLimits(clientId);
    const maxUsers = this.normalizeLimit(limits['users'] ?? limits['maxUsers']);
    if (maxUsers == null) return;
    const current = await this.prisma.user.count({
      where: { clientId, isActive: true },
    });
    if (current >= maxUsers) {
      throw new ForbiddenException(
        `Plan limit exceeded: max users is ${maxUsers}`,
      );
    }
  }

  async assertCanCreateWorksheet(clientId: string): Promise<void> {
    const limits = await this.getPlanLimits(clientId);
    const max = this.normalizeLimit(
      limits['worksheets'] ?? limits['maxWorksheets'],
    );
    if (max == null) return;
    const current = await this.prisma.worksheet.count({
      where: { clientId, isDeleted: false },
    });
    if (current >= max) {
      throw new ForbiddenException(
        `Plan limit exceeded: max worksheets is ${max}`,
      );
    }
  }
}
