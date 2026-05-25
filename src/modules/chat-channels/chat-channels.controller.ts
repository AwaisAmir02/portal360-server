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
import { UserRole } from '@prisma/client';
import { ChatChannelsService } from './chat-channels.service';
import { CreateChannelDto } from './dto/create-channel.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';

/**
 * Channel creation / membership changes are tenant-owner operations. Listing
 * is still open to invited members so the channel sidebar populates, but
 * client-portal users cannot create channels or add/remove members.
 */
@Controller('chat-channels')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ChatChannelsController {
  constructor(private readonly chatChannelsService: ChatChannelsService) {}

  @Roles(UserRole.USER)
  @Post()
  create(@Req() req: any, @Body() dto: CreateChannelDto) {
    return this.chatChannelsService.create(req.user.clientId, req.user.userId, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get()
  list(@Req() req: any) {
    return this.chatChannelsService.list(req.user.clientId, req.user.userId);
  }

  @Roles(UserRole.USER)
  @Post(':id/members/:userId')
  addMember(@Req() req: any, @Param('id') id: string, @Param('userId') userId: string) {
    return this.chatChannelsService.addMember(req.user.clientId, id, userId);
  }

  @Roles(UserRole.USER)
  @Delete(':id/members/:userId')
  removeMember(@Req() req: any, @Param('id') id: string, @Param('userId') userId: string) {
    return this.chatChannelsService.removeMember(req.user.clientId, id, userId);
  }

  @Roles(UserRole.USER)
  @Post(':id/archive')
  archive(@Req() req: any, @Param('id') id: string) {
    return this.chatChannelsService.archive(req.user.clientId, id);
  }
}
