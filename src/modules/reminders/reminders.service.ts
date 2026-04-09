import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { InjectQueue } from '@nestjs/bullmq';
import { PrismaService } from '../../prisma/prisma.service';
import { QUEUE_REMINDERS } from '../../queue/queue.constants';

@Injectable()
export class RemindersService {
  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(QUEUE_REMINDERS) private readonly remindersQueue: Queue,
  ) {}

  async createReminder(clientId: string, userId: string, messageId: string, reminderDatetime: Date) {
    const reminder = await this.prisma.reminder.create({
      data: {
        clientId,
        userId,
        messageId,
        reminderDatetime,
        status: 'pending'
      },
    });

    const delay = Math.max(0, reminderDatetime.getTime() - Date.now());

    await this.remindersQueue.add(
      'message_reminder',
      { type: 'message_reminder', reminderId: reminder.id },
      { delay }
    );

    return reminder;
  }
}
