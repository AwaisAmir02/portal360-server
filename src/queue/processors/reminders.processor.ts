import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { QUEUE_REMINDERS } from '../queue.constants';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { WorkflowAutomationService } from '../../modules/workflow-automation/workflow-automation.service';
import { EmailService } from '../../email/email.service';

export interface ReminderJobPayload {
  type: 'message_reminder' | 'meeting_alert';
  reminderId?: string;
  meetingId?: string;
}

@Processor(QUEUE_REMINDERS)
@Injectable()
export class RemindersProcessor extends WorkerHost {
  private readonly logger = new Logger(RemindersProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly workflowAutomation: WorkflowAutomationService,
    private readonly email: EmailService,
  ) {
    super();
  }

  async process(job: Job<ReminderJobPayload>): Promise<any> {
    this.logger.log(`Processing reminder job ${job.id} of type ${job.data.type}`);
    
    if (job.data.type === 'message_reminder' && job.data.reminderId) {
      const reminder = await this.prisma.reminder.findUnique({
        where: { id: job.data.reminderId },
        include: { message: true, user: true, client: true }
      });

      if (!reminder) return;
      if (reminder.status === 'triggered') return;

      // Create a notification for the user
      const notification = await this.prisma.notification.create({
        data: {
          clientId: reminder.clientId,
          userId: reminder.userId,
          event: 'reminder.triggered',
          type: 'reminder',
          title: 'Message Reminder',
          body: `You have a reminder for a message from ${reminder.client.name}`,
          meta: { messageId: reminder.messageId }
        }
      });

      // Update reminder
      await this.prisma.reminder.update({
        where: { id: reminder.id },
        data: { status: 'triggered' }
      });

      void this.workflowAutomation.handleReminderTriggered(
        reminder.clientId,
        reminder.userId,
        {
          reminderId: reminder.id,
          messageId: reminder.messageId,
        },
      );

      // Emit specific user notification natively via Redis wrapper.
      await this.redis.publishWs({
        event: 'notification',
        clientId: reminder.clientId,
        userId: reminder.userId,
        payload: {
          title: notification.title,
          body: notification.body,
          event: notification.event,
          type: notification.type ?? undefined,
          meta: { messageId: reminder.messageId, reminderId: reminder.id },
        },
      });
      if (reminder.user?.email) {
        await this.email.sendNotificationEmail(
          reminder.user.email,
          notification.title,
          notification.body,
        );
      }
    }
    
    if (job.data.type === 'meeting_alert' && job.data.meetingId) {
      const meeting = await this.prisma.meeting.findUnique({
        where: { id: job.data.meetingId },
        include: {
          client: true,
          createdBy: { select: { id: true, email: true } },
        },
      });

      if (!meeting) return;

      const notification = await this.prisma.notification.create({
        data: {
          clientId: meeting.clientId,
          userId: meeting.createdById ?? null,
          event: 'meeting.upcoming',
          type: 'meeting',
          title: 'Upcoming Meeting',
          body: `Meeting with ${meeting.client.name} starting soon: ${meeting.meetingTitle}`,
          meta: { meetingId: meeting.id }
        }
      });

      // Broadcast to client room if needed, or tenant users
      await this.redis.publishWs({
        event: 'notification',
        clientId: meeting.clientId,
        userId: meeting.createdById ?? undefined,
        payload: {
          title: notification.title,
          body: notification.body,
          event: notification.event,
          type: notification.type ?? undefined,
          meta: { meetingId: meeting.id },
        },
      });
      if (meeting.createdBy?.email) {
        await this.email.sendNotificationEmail(
          meeting.createdBy.email,
          notification.title,
          notification.body,
        );
      }
    }

    return { done: true };
  }
}
