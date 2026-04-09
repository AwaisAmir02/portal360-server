import { Controller, Post, Body, UseGuards, Req } from '@nestjs/common';
import { RemindersService } from './reminders.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';

@Controller('reminders')
@UseGuards(JwtAuthGuard, RolesGuard)
export class RemindersController {
  constructor(private readonly remindersService: RemindersService) {}

  @Post()
  async createReminder(@Req() req: any, @Body() body: { client_id: string; message_id: string; reminder_datetime: string }) {
    const dateTime = new Date(body.reminder_datetime);
    return this.remindersService.createReminder(body.client_id, req.user.userId || req.user.sub, body.message_id, dateTime);
  }
}
