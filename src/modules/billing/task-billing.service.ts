import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';

@Injectable()
export class TaskBillingService {
  constructor(private readonly prisma: PrismaService) {}

  async finalizeTaskBilling(user: AuthenticatedUser, taskId: string) {
    if (!user.clientId) {
      throw new NotFoundException('User client not found');
    }

    // Verify task exists and user has access
    const task = await this.prisma.task.findFirst({
      where: {
        id: taskId,
        clientId: user.clientId,
      },
      select: {
        id: true,
        title: true,
        billingMode: true,
        billingRate: true,
      },
    });

    if (!task) {
      throw new NotFoundException('Task not found');
    }

    // Mark billing as finalized
    await this.prisma.task.update({
      where: { id: taskId },
      data: {
        isBillingFinalized: true,
        billingFinalizedAt: new Date(),
      },
    });

    // Calculate totals from time entries
    const timeEntries = await this.prisma.taskTimeEntry.findMany({
      where: { taskId },
      select: {
        startTime: true,
        endTime: true,
      },
    });

    let totalSeconds = 0;
    for (const entry of timeEntries) {
      if (entry.endTime) {
        const duration =
          (new Date(entry.endTime).getTime() -
            new Date(entry.startTime).getTime()) /
          1000;
        totalSeconds += duration;
      }
    }

    const totalHours = totalSeconds / 3600;
    
    // Get billing rate from task (default to 0 if not set)
    const hourlyRate = task.billingRate ? Number(task.billingRate) : 0;
    
    const totalAmount = (totalHours * hourlyRate).toFixed(2);

    return {
      success: true,
      message: 'Task billing finalized',
      action: 'end',
      data: {
        taskId: task.id,
        taskName: task.title,
        totalHours: totalHours.toFixed(2),
        totalAmount,
        hourlyRate: hourlyRate.toFixed(2),
        isTimeBased: task.billingMode === 'TIME_BASED',
        finalizedAt: new Date().toISOString(),
      },
    };
  }

  async getBillingSummary(user: AuthenticatedUser, taskId: string) {
    if (!user.clientId) {
      throw new NotFoundException('User client not found');
    }

    // Verify task exists and user has access
    const task = await this.prisma.task.findFirst({
      where: {
        id: taskId,
        clientId: user.clientId,
      },
      select: {
        id: true,
        title: true,
        billingMode: true,
        billingRate: true,
        isBillingFinalized: true,
      },
    });

    if (!task) {
      throw new NotFoundException('Task not found');
    }

    // Get time entries
    const timeEntries = await this.prisma.taskTimeEntry.findMany({
      where: { taskId },
      select: {
        startTime: true,
        endTime: true,
      },
    });

    let totalSeconds = 0;
    for (const entry of timeEntries) {
      if (entry.endTime) {
        const duration =
          (new Date(entry.endTime).getTime() -
            new Date(entry.startTime).getTime()) /
          1000;
        totalSeconds += duration;
      }
    }

    const totalHours = totalSeconds / 3600;
    
    // Get billing rate from task (default to 0 if not set)
    const hourlyRate = task.billingRate ? Number(task.billingRate) : 0;
    
    const totalAmount = (totalHours * hourlyRate).toFixed(2);

    return {
      success: true,
      data: {
        taskId: task.id,
        taskName: task.title,
        billingMode: task.billingMode === 'TIME_BASED' ? 'time' : 'value',
        timeBilling: {
          totalHours: totalHours.toFixed(2),
          totalAmount,
          hourlyRate: hourlyRate.toFixed(2),
          entries: timeEntries.length,
        },
        valueBilling: {
          totalAmount: '0.00',
          items: 0,
          itemsList: [],
        },
        grandTotal: totalAmount,
        isBillingFinalized: task.isBillingFinalized || false,
      },
    };
  }
}
