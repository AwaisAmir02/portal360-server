import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Body,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ChatChannelsService } from './chat-channels.service';
import { CreateChannelDto } from './dto/create-channel.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';

@Controller('chat-channels')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ChatChannelsController {
  constructor(private readonly chatChannelsService: ChatChannelsService) {}

  @Post()
  create(@Req() req: any, @Body() dto: CreateChannelDto) {
    return this.chatChannelsService.create(req.user.clientId, req.user.userId, dto);
  }

  @Get()
  list(@Req() req: any) {
    return this.chatChannelsService.list(req.user.clientId, req.user.userId);
  }

  @Post(':id/members/:userId')
  addMember(@Req() req: any, @Param('id') id: string, @Param('userId') userId: string) {
    return this.chatChannelsService.addMember(req.user.clientId, id, userId);
  }

  @Delete(':id/members/:userId')
  removeMember(@Req() req: any, @Param('id') id: string, @Param('userId') userId: string) {
    return this.chatChannelsService.removeMember(req.user.clientId, id, userId);
  }

  @Post(':id/archive')
  archive(@Req() req: any, @Param('id') id: string) {
    return this.chatChannelsService.archive(req.user.clientId, id);
  }
}
