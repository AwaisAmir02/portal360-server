import { Controller, Post, Body, Get, UseGuards, Req } from '@nestjs/common';
import { MeetingsService } from './meetings.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';

@Controller('meetings')
@UseGuards(JwtAuthGuard, RolesGuard)
export class MeetingsController {
  constructor(private readonly meetingsService: MeetingsService) {}

  @Post()
  async createMeeting(@Req() req: any, @Body() body: { client_id: string; meeting_title: string; date_time: string; notes?: string }) {
    const dateTime = new Date(body.date_time);
    return this.meetingsService.createMeeting(body.client_id, body.meeting_title, dateTime, body.notes);
  }

  @Get()
  async getMeetings(@Req() req: any, @Body() body: { client_id: string }) {
    // Or normally from query param but keeping Simple.
    return this.meetingsService.getMeetings(body.client_id || req.user.clientId);
  }
}
