import {
  Controller,
  Post,
  Get,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  Res,
  UseGuards,
  Req,
} from '@nestjs/common';
import type { Response } from 'express';
import { MeetingsService } from './meetings.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { MeetingPlatform } from '@prisma/client';

@Controller('meetings')
@UseGuards(JwtAuthGuard, RolesGuard)
export class MeetingsController {
  constructor(private readonly meetingsService: MeetingsService) {}

  @Post()
  async createMeeting(
    @Req() req: any,
    @Body()
    body: {
      client_id?: string;
      meeting_title: string;
      date_time: string;
      notes?: string;
      platform?: MeetingPlatform;
      externalLink?: string;
      tags?: string[];
      markLabel?: string;
      markedEntityId?: string;
    },
  ) {
    const clientId = body.client_id ?? req.user.clientId;
    return this.meetingsService.createMeeting({
      clientId,
      userId: req.user.userId,
      meetingTitle: body.meeting_title,
      dateTime: new Date(body.date_time),
      notes: body.notes,
      platform: body.platform,
      externalLink: body.externalLink,
      tags: body.tags,
      markLabel: body.markLabel,
      markedEntityId: body.markedEntityId,
    });
  }

  @Get()
  async getMeetings(@Req() req: any, @Query('client_id') clientId?: string) {
    return this.meetingsService.getMeetings(clientId ?? req.user.clientId);
  }

  @Get(':id')
  async getMeeting(@Req() req: any, @Param('id') id: string) {
    return this.meetingsService.getMeeting(req.user.clientId, id);
  }

  @Patch(':id')
  async updateMeeting(
    @Req() req: any,
    @Param('id') id: string,
    @Body()
    body: {
      meeting_title?: string;
      date_time?: string;
      notes?: string;
      platform?: MeetingPlatform;
      externalLink?: string;
      tags?: string[];
      markLabel?: string;
      markedEntityId?: string;
    },
  ) {
    return this.meetingsService.updateMeeting(req.user.clientId, id, {
      meetingTitle: body.meeting_title,
      dateTime: body.date_time ? new Date(body.date_time) : undefined,
      notes: body.notes,
      platform: body.platform,
      externalLink: body.externalLink,
      tags: body.tags,
      markLabel: body.markLabel,
      markedEntityId: body.markedEntityId,
    });
  }

  @Delete(':id')
  async deleteMeeting(@Req() req: any, @Param('id') id: string) {
    return this.meetingsService.deleteMeeting(req.user.clientId, id);
  }

  @Get(':id/ics')
  async downloadIcs(
    @Req() req: any,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const meeting = await this.meetingsService.getMeeting(req.user.clientId, id);
    const ics = this.meetingsService.generateIcs(meeting);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${meeting.meetingTitle.replace(/[^a-z0-9]/gi, '_')}.ics"`);
    res.send(ics);
  }

  @Get(':id/prepare')
  async prepareMeeting(
    @Req() req: any,
    @Param('id') id: string,
    @Query('entityId') entityId: string,
  ) {
    return this.meetingsService.prepareMeeting(req.user.clientId, entityId);
  }
}
