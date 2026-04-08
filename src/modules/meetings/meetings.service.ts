import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { InjectQueue } from '@nestjs/bullmq';
import { PrismaService } from '../../prisma/prisma.service';
import { QUEUE_REMINDERS } from '../../queue/queue.constants';

@Injectable()
export class MeetingsService {
  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(QUEUE_REMINDERS) private readonly remindersQueue: Queue,
  ) {}

  async createMeeting(clientId: string, meetingTitle: string, dateTime: Date, notes?: string) {
    const meeting = await this.prisma.meeting.create({
      data: {
        clientId,
        meetingTitle,
        dateTime,
        notes,
      },
    });

    // Schedule 15 minutes before meeting
    const delay = Math.max(0, dateTime.getTime() - 15 * 60 * 1000 - Date.now());

    await this.remindersQueue.add(
      'meeting_alert',
      { type: 'meeting_alert', meetingId: meeting.id },
      { delay }
    );

    return meeting;
  }

  async getMeetings(clientId: string) {
    return this.prisma.meeting.findMany({
      where: { clientId },
      orderBy: { dateTime: 'asc' }
    });
  }
}
