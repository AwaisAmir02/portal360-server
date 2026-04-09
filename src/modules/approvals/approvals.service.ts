import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TaskStatus, UserRole } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../prisma/prisma.service';
import { ApproveTaskDto } from './dto/approve-task.dto';

const approvalTaskInclude = {
  worksheet: { select: { id: true, name: true } },
  assignees: {
    include: {
      user: {
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          fullName: true,
          avatarUrl: true,
        },
      },
    },
  },
  priority: true,
};

@Injectable()
export class ApprovalsService {
  constructor(private readonly prisma: PrismaService) {}

  private requireClient(actor: AuthenticatedUser): string {
    if (!actor.clientId)
      throw new ForbiddenException('Client scope is required');
    return actor.clientId;
  }

  // ─── Get client approval tasks ───────────────────────────────────────────
  async getClientApprovals(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);

    // CLIENT users can only see tasks assigned to them
    const assigneeFilter =
      actor.role === UserRole.CLIENT
        ? {
            OR: [
              { assignedTo: actor.userId },
              { assignees: { some: { userId: actor.userId } } },
            ],
          }
        : {};

    const tasks = await this.prisma.task.findMany({
      where: {
        clientId,
        isDeleted: false,
        clientApproval: null,           // only pending ones
        status: TaskStatus.REVIEW,      // tasks in review/awaiting client stage
        ...assigneeFilter,
      },
      include: approvalTaskInclude,
      orderBy: { createdAt: 'desc' },
    });

    return {
      success: true,
      count: tasks.length,
      data: tasks,
    };
  }

  // ─── Get internal approval tasks ─────────────────────────────────────────
  async getInternalApprovals(actor: AuthenticatedUser) {
    const clientId = this.requireClient(actor);

    if (actor.role !== UserRole.USER) {
      throw new ForbiddenException('Only internal users can access this');
    }

    const tasks = await this.prisma.task.findMany({
      where: {
        clientId,
        isDeleted: false,
        internalApproval: null,         // only pending ones
        status: TaskStatus.REVIEW,
      },
      include: approvalTaskInclude,
      orderBy: { createdAt: 'desc' },
    });

    return {
      success: true,
      count: tasks.length,
      data: tasks,
    };
  }

  // ─── Approve or reject ────────────────────────────────────────────────────
  async approveTask(
    actor: AuthenticatedUser,
    taskId: string,
    dto: ApproveTaskDto,
  ) {
    const clientId = this.requireClient(actor);

    // Rejection must have a comment
    if (
      dto.isApproved === false &&
      (!dto.rejectionComment || dto.rejectionComment.trim() === '')
    ) {
      throw new BadRequestException(
        'rejectionComment is required when rejecting a task',
      );
    }

    const task = await this.prisma.task.findFirst({
      where: { id: taskId, clientId, isDeleted: false },
      include: {
        assignees: { select: { userId: true } },
      },
    });

    if (!task) throw new NotFoundException('Task not found');

    // ── Internal approval flow (USER role) ──
    if (actor.role === UserRole.USER) {
      if (task.internalApproval !== null) {
        throw new BadRequestException('Internal approval already processed');
      }

      const updatedTask = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.task.update({
          where: { id: task.id },
          data: {
            internalApproval: dto.isApproved,
            // If approved internally → move to awaiting client (REVIEW stays)
            // If rejected → move back to IN_PROGRESS
            status: dto.isApproved
              ? TaskStatus.REVIEW        // stays in REVIEW, now awaiting client
              : TaskStatus.IN_PROGRESS,  // rejected → back to work
          },
        });

        if (!dto.isApproved && dto.rejectionComment) {
          await tx.comment.create({
            data: {
              taskId: task.id,
              userId: actor.userId,
              content: `[Internal Rejection] ${dto.rejectionComment.trim()}`,
            },
          });
        }

        await tx.taskLog.create({
          data: {
            taskId: task.id,
            action: dto.isApproved ? 'internal_approved' : 'internal_rejected',
            performedBy: actor.userId,
            changes: {
              internalApproval: dto.isApproved,
              rejectionComment: dto.rejectionComment ?? null,
            },
          },
        });

        return updated;
      });

      return {
        success: true,
        message: dto.isApproved
          ? 'Task approved by internal team'
          : 'Task rejected by internal team',
        task: updatedTask,
      };
    }

    // ── Client approval flow (CLIENT role) ──
    if (actor.role === UserRole.CLIENT) {
      // Verify this client user is assigned to the task
      const isAssigned =
        task.assignedTo === actor.userId ||
        task.assignees.some((a) => a.userId === actor.userId);

      if (!isAssigned) {
        throw new ForbiddenException(
          "You don't have permission to approve this task",
        );
      }

      if (task.clientApproval !== null) {
        throw new BadRequestException('Client approval already processed');
      }

      const updatedTask = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.task.update({
          where: { id: task.id },
          data: {
            clientApproval: dto.isApproved,
            status: dto.isApproved
              ? TaskStatus.COMPLETED
              : TaskStatus.IN_PROGRESS,
          },
        });

        if (!dto.isApproved && dto.rejectionComment) {
          await tx.comment.create({
            data: {
              taskId: task.id,
              userId: actor.userId,
              content: `[Client Rejection] ${dto.rejectionComment.trim()}`,
            },
          });
        }

        await tx.taskLog.create({
          data: {
            taskId: task.id,
            action: dto.isApproved ? 'client_approved' : 'client_rejected',
            performedBy: actor.userId,
            changes: {
              clientApproval: dto.isApproved,
              rejectionComment: dto.rejectionComment ?? null,
            },
          },
        });

        return updated;
      });

      return {
        success: true,
        message: dto.isApproved
          ? 'Task approved by client'
          : 'Task rejected by client',
        task: updatedTask,
      };
    }

    throw new ForbiddenException('Unauthorized role for approval');
  }
}