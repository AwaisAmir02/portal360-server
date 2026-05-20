import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApprovalKind,
  ApprovalRule,
  ApprovalState,
  ApproverState,
  TenantMemberKind,
  UserRole,
} from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';
import { VoteApprovalDto, CancelApprovalDto, TransitionTaskStatusDto } from './dto/approval.dto';

const approvalRequestInclude = {
  task: {
    select: {
      id: true, title: true, clientId: true, worksheetId: true,
      worksheet: { select: { id: true, name: true } },
      assignees: {
        include: {
          user: { select: { id: true, email: true, firstName: true, lastName: true, profileImage: true } },
        },
      },
    },
  },
  triggerStatus: { select: { id: true, name: true, color: true } },
  approvers: {
    include: {
      user: { select: { id: true, email: true, firstName: true, lastName: true, profileImage: true } },
    },
  },
};

@Injectable()
export class ApprovalsService {
  constructor(private readonly prisma: PrismaService) {}

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new ForbiddenException('Client scope is required');
    return actor.clientId;
  }

  // ─── List pending internal approval requests ─────────────────────────────
  async getInternalApprovals(actor: AuthenticatedUser) {
    if (actor.role !== UserRole.USER) throw new ForbiddenException('Internal staff only');
    const clientId = this.requireClient(actor);

    const requests = await this.prisma.taskApprovalRequest.findMany({
      where: {
        state: ApprovalState.PENDING,
        kind: ApprovalKind.INTERNAL,
        task: { clientId, isDeleted: false },
        approvers: { some: { userId: actor.userId, state: ApproverState.PENDING } },
      },
      include: approvalRequestInclude,
      orderBy: { createdAt: 'desc' },
    });
    return requests;
  }

  // ─── List pending client approval requests ───────────────────────────────
  async getClientApprovals(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);
    const where =
      actor.role === UserRole.CLIENT
        ? {
            state: ApprovalState.PENDING,
            kind: ApprovalKind.CLIENT,
            task: {
              clientId,
              isDeleted: false,
            },
            approvers: { some: { userId: actor.userId } },
          }
        : {
            state: ApprovalState.PENDING,
            kind: ApprovalKind.CLIENT,
            task: { clientId, isDeleted: false },
          };

    const requests = await this.prisma.taskApprovalRequest.findMany({
      where,
      include: approvalRequestInclude,
      orderBy: { createdAt: 'desc' },
    });
    return requests;
  }

  // ─── Get request detail ──────────────────────────────────────────────────
  async getRequest(actor: AuthenticatedUser, requestId: string) {
    const clientId = this.requireClient(actor);
    const request = await this.prisma.taskApprovalRequest.findFirst({
      where: {
        id: requestId,
        task: { clientId },
        ...(actor.role === UserRole.CLIENT
          ? { approvers: { some: { userId: actor.userId } } }
          : {}),
      },
      include: approvalRequestInclude,
    });
    if (!request) throw new NotFoundException('Approval request not found');
    return request;
  }

  // ─── Cast vote ───────────────────────────────────────────────────────────
  async vote(actor: AuthenticatedUser, requestId: string, dto: VoteApprovalDto) {
    const clientId = this.requireClient(actor);
    const request = await this.prisma.taskApprovalRequest.findFirst({
      where: { id: requestId, state: ApprovalState.PENDING, task: { clientId } },
      include: { approvers: true, task: true },
    });
    if (!request) throw new NotFoundException('Pending approval request not found');

    // Validate voter is an assigned approver
    const myApprover = request.approvers.find((a) => a.userId === actor.userId);
    if (!myApprover) throw new ForbiddenException('You are not an approver for this request');
    if (myApprover.state !== ApproverState.PENDING) throw new BadRequestException('You have already voted');

    await this.prisma.$transaction(async (tx) => {
      // Record vote
      await tx.taskApprovalApprover.update({
        where: { id: myApprover.id },
        data: {
          state: dto.approved ? ApproverState.APPROVED : ApproverState.REJECTED,
          comment: dto.comment ?? null,
          votedAt: new Date(),
        },
      });

      // Reload approvers after update
      const allApprovers = await tx.taskApprovalApprover.findMany({ where: { requestId } });
      const approved = allApprovers.filter((a) => a.state === ApproverState.APPROVED).length;
      const rejected = allApprovers.filter((a) => a.state === ApproverState.REJECTED).length;
      const total = allApprovers.length;

      let resolve: ApprovalState | null = null;

      if (!dto.approved) {
        // Any rejection resolves immediately under ANY; also under ALL
        if (request.rule === ApprovalRule.ANY || request.rule === ApprovalRule.ALL) {
          resolve = ApprovalState.REJECTED;
        } else if (request.rule === ApprovalRule.QUORUM_2 && rejected > total - 2) {
          resolve = ApprovalState.REJECTED;
        } else if (request.rule === ApprovalRule.QUORUM_3 && rejected > total - 3) {
          resolve = ApprovalState.REJECTED;
        }
      } else {
        if (request.rule === ApprovalRule.ANY && approved >= 1) {
          resolve = ApprovalState.APPROVED;
        } else if (request.rule === ApprovalRule.ALL && approved === total) {
          resolve = ApprovalState.APPROVED;
        } else if (request.rule === ApprovalRule.QUORUM_2 && approved >= 2) {
          resolve = ApprovalState.APPROVED;
        } else if (request.rule === ApprovalRule.QUORUM_3 && approved >= 3) {
          resolve = ApprovalState.APPROVED;
        }
      }

      if (resolve) {
        await tx.taskApprovalRequest.update({
          where: { id: requestId },
          data: { state: resolve, resolvedAt: new Date(), resolvedBy: actor.userId },
        });

        // Keep legacy task flags in sync (CRM badges, entity workspace, exports).
        if (resolve === ApprovalState.APPROVED) {
          await tx.task.update({
            where: { id: request.taskId },
            data:
              request.kind === ApprovalKind.CLIENT
                ? { clientApproval: true }
                : { internalApproval: true },
          });
        } else if (resolve === ApprovalState.REJECTED) {
          await tx.task.update({
            where: { id: request.taskId },
            data:
              request.kind === ApprovalKind.CLIENT
                ? { clientApproval: false }
                : { internalApproval: false },
          });
        }

        if (resolve === ApprovalState.REJECTED) {
          // Post rejection comment on task
          await tx.comment.create({
            data: {
              taskId: request.taskId,
              userId: actor.userId,
              content: `[${request.kind === ApprovalKind.INTERNAL ? 'Internal' : 'Client'} Rejection] ${dto.comment ?? 'No reason given'}`,
            },
          });
        }
      }
    });

    return { ok: true };
  }

  // ─── Admin cancel ────────────────────────────────────────────────────────
  async cancel(actor: AuthenticatedUser, requestId: string, dto: CancelApprovalDto) {
    if (actor.role !== UserRole.USER) throw new ForbiddenException('Internal staff only');
    const clientId = this.requireClient(actor);
    const request = await this.prisma.taskApprovalRequest.findFirst({
      where: { id: requestId, state: ApprovalState.PENDING, task: { clientId } },
    });
    if (!request) throw new NotFoundException('Pending approval request not found');

    await this.prisma.$transaction([
      this.prisma.taskApprovalRequest.update({
        where: { id: requestId },
        data: { state: ApprovalState.CANCELLED, resolvedAt: new Date(), resolvedBy: actor.userId, comments: dto.reason },
      }),
      this.prisma.comment.create({
        data: {
          taskId: request.taskId,
          userId: actor.userId,
          content: `[Approval Cancelled by admin] ${dto.reason}`,
        },
      }),
    ]);
    return { ok: true };
  }

  // ─── Force remind ────────────────────────────────────────────────────────
  async remind(actor: AuthenticatedUser, requestId: string) {
    if (actor.role !== UserRole.USER) throw new ForbiddenException('Internal staff only');
    const clientId = this.requireClient(actor);
    const request = await this.prisma.taskApprovalRequest.findFirst({
      where: { id: requestId, state: ApprovalState.PENDING, task: { clientId } },
      include: { approvers: { include: { user: { select: { email: true, firstName: true } } } }, task: { select: { title: true } } },
    });
    if (!request) throw new NotFoundException('Pending approval request not found');
    // Reminder email logic would be invoked via NotificationsService or EmailService here
    // For now return the list of pending approvers so the caller knows who was reminded
    const pending = request.approvers.filter((a) => a.state === ApproverState.PENDING);
    return { reminded: pending.map((a) => ({ userId: a.userId })) };
  }

  // ─── Task status transition (creates approval requests as needed) ─────────
  async transitionStatus(actor: AuthenticatedUser, taskId: string, dto: TransitionTaskStatusDto) {
    const clientId = this.requireClient(actor);
    const task = await this.prisma.task.findFirst({
      where: { id: taskId, clientId, isDeleted: false },
      include: {
        customStatus: true,
        approvalRequests: { where: { state: ApprovalState.PENDING } },
      },
    });
    if (!task) throw new NotFoundException('Task not found');

    // Validate target status belongs to this client
    const targetStatus = await this.prisma.customTaskStatus.findFirst({
      where: { id: dto.customStatusId, clientId },
    });
    if (!targetStatus) throw new NotFoundException('Status not found');

    // If task has pending approvals, only allow a backwards move or admin override
    if (task.approvalRequests.length > 0) {
      throw new BadRequestException('Task has pending approval requests. Complete or cancel them before transitioning.');
    }

    await this.prisma.$transaction(async (tx) => {
      // Update the task's custom status
      await tx.task.update({
        where: { id: taskId },
        data: { customStatusId: dto.customStatusId },
      });

      // Log the transition
      await tx.taskLog.create({
        data: {
          taskId,
          action: 'status_transition',
          performedBy: actor.userId,
          changes: {
            from: task.customStatusId,
            to: dto.customStatusId,
            comment: dto.comment ?? null,
          },
        },
      });

      // Create approval requests if the target status requires them
      const approvalRule = dto.approvalRule ?? ApprovalRule.ANY;

      if (targetStatus.awaitingInternalApproval) {
        // Find all internal (staff) users for this client as approvers
        const internalUsers = await tx.user.findMany({
          where: {
            clientId,
            isActive: true,
            OR: [
              { role: UserRole.USER },
              { role: UserRole.CLIENT, memberKind: TenantMemberKind.STAFF },
            ],
          },
          select: { id: true },
        });
        if (internalUsers.length === 0) {
          throw new BadRequestException('No active internal approvers are available for this workspace.');
        }
        const request = await tx.taskApprovalRequest.create({
          data: {
            taskId,
            triggerStatusId: dto.customStatusId,
            kind: ApprovalKind.INTERNAL,
            rule: approvalRule,
            comments: dto.comment,
          },
        });
        if (internalUsers.length > 0) {
          await tx.taskApprovalApprover.createMany({
            data: internalUsers.map((m) => ({
              requestId: request.id,
              userId: m.id,
            })),
            skipDuplicates: true,
          });
        }
        await tx.task.update({
          where: { id: taskId },
          data: { internalApproval: false },
        });
      }

      if (targetStatus.awaitingClientApproval) {
        // Client approvals go to active client-portal users in this workspace.
        const clientUsers = await tx.user.findMany({
          where: {
            clientId,
            role: UserRole.CLIENT,
            memberKind: TenantMemberKind.CLIENT_PORTAL,
            isActive: true,
          },
          select: { id: true },
        });
        if (clientUsers.length === 0) {
          throw new BadRequestException('No active client portal users are available for approval.');
        }
        const request = await tx.taskApprovalRequest.create({
          data: {
            taskId,
            triggerStatusId: dto.customStatusId,
            kind: ApprovalKind.CLIENT,
            rule: approvalRule,
            comments: dto.comment,
          },
        });
        await tx.taskApprovalApprover.createMany({
          data: clientUsers.map((m) => ({
            requestId: request.id,
            userId: m.id,
          })),
          skipDuplicates: true,
        });
        await tx.task.update({
          where: { id: taskId },
          data: { clientApproval: false },
        });
      }
    });

    const updated = await this.prisma.task.findFirst({
      where: { id: taskId },
      include: {
        customStatus: true,
        approvalRequests: {
          where: { state: ApprovalState.PENDING },
          include: { approvers: true, triggerStatus: true },
        },
      },
    });
    return updated;
  }
}
