import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { MeetingPlatform } from '@prisma/client';

export interface CreateMeetingDto {
  clientId: string;
  userId?: string;
  meetingTitle: string;
  dateTime: Date;
  notes?: string;
  platform?: MeetingPlatform;
  externalLink?: string;
  tags?: string[];
  markLabel?: string;
  markedEntityId?: string;
}

@Injectable()
export class MeetingsService {
  constructor(private readonly prisma: PrismaService) {}

  async createMeeting(dto: CreateMeetingDto) {
    return this.prisma.meeting.create({
      data: {
        clientId: dto.clientId,
        createdById: dto.userId ?? null,
        meetingTitle: dto.meetingTitle,
        dateTime: dto.dateTime,
        notes: dto.notes ?? null,
        platform: dto.platform ?? MeetingPlatform.PORTAL360,
        externalLink: dto.externalLink ?? null,
        tags: dto.tags ?? [],
        markLabel: dto.markLabel ?? null,
        markedEntityId: dto.markedEntityId ?? null,
      },
    });
  }

  async getMeetings(clientId: string) {
    return this.prisma.meeting.findMany({
      where: { clientId },
      orderBy: { dateTime: 'asc' },
    });
  }

  async getMeeting(clientId: string, id: string) {
    const meeting = await this.prisma.meeting.findFirst({ where: { id, clientId } });
    if (!meeting) throw new NotFoundException('Meeting not found');
    return meeting;
  }

  async updateMeeting(clientId: string, id: string, data: Partial<CreateMeetingDto>) {
    const meeting = await this.prisma.meeting.findFirst({ where: { id, clientId } });
    if (!meeting) throw new NotFoundException('Meeting not found');
    return this.prisma.meeting.update({
      where: { id },
      data: {
        meetingTitle: data.meetingTitle ?? meeting.meetingTitle,
        dateTime: data.dateTime ?? meeting.dateTime,
        notes: data.notes !== undefined ? data.notes : meeting.notes,
        platform: data.platform ?? meeting.platform,
        externalLink: data.externalLink !== undefined ? data.externalLink : meeting.externalLink,
        tags: data.tags ?? meeting.tags,
        markLabel: data.markLabel !== undefined ? data.markLabel : meeting.markLabel,
        markedEntityId: data.markedEntityId !== undefined ? data.markedEntityId : meeting.markedEntityId,
      },
    });
  }

  async deleteMeeting(clientId: string, id: string) {
    const meeting = await this.prisma.meeting.findFirst({ where: { id, clientId } });
    if (!meeting) throw new NotFoundException('Meeting not found');
    await this.prisma.meeting.delete({ where: { id } });
    return { deleted: true };
  }

  /** Generate an iCalendar (.ics) string for a meeting. */
  generateIcs(meeting: { id: string; meetingTitle: string; dateTime: Date; notes?: string | null; externalLink?: string | null }) {
    const formatIcsDate = (d: Date) =>
      d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

    const now = formatIcsDate(new Date());
    const start = formatIcsDate(meeting.dateTime);
    const end = formatIcsDate(new Date(meeting.dateTime.getTime() + 60 * 60 * 1000)); // +1 hour default

    const description = [
      meeting.notes ?? '',
      meeting.externalLink ? `Join: ${meeting.externalLink}` : '',
    ]
      .filter(Boolean)
      .join('\\n');

    return [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Portal360//Meeting//EN',
      'METHOD:REQUEST',
      'BEGIN:VEVENT',
      `UID:meeting-${meeting.id}@portal360`,
      `DTSTAMP:${now}Z`,
      `DTSTART:${start}Z`,
      `DTEND:${end}Z`,
      `SUMMARY:${meeting.meetingTitle}`,
      description ? `DESCRIPTION:${description}` : '',
      'STATUS:CONFIRMED',
      'END:VEVENT',
      'END:VCALENDAR',
    ]
      .filter(Boolean)
      .join('\r\n');
  }

  /** Prepare summary: recent tasks, lodgements, activities for a CRM entity. */
  async prepareMeeting(clientId: string, entityId: string) {
    const entity = await this.prisma.crmEntityV2.findFirst({
      where: { id: entityId, clientId },
      include: {
        activities: {
          where: { type: { in: ['MEETING', 'NOTE', 'EMAIL_LOG'] } },
          orderBy: { happenedAt: 'desc' },
          take: 10,
        },
      },
    });
    if (!entity) throw new NotFoundException('Entity not found');

    const tasks = await this.prisma.task.findMany({
      where: { clientId, status: { in: ['TODO', 'IN_PROGRESS'] } },
      take: 10,
      orderBy: { dueDate: 'asc' },
      select: { title: true, status: true, dueDate: true, priority: true },
    });

    return {
      entity: {
        name: entity.entityName,
        type: entity.entityType,
        email: entity.email,
        phone: entity.phone,
        notes: entity.notes,
      },
      recentActivity: entity.activities.map((a) => ({
        title: a.title,
        notes: a.notes,
        happenedAt: a.happenedAt,
        type: a.type,
      })),
      openTasks: tasks,
    };
  }
}
