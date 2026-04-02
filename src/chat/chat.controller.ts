import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { ChatService } from './chat.service';
import { ListChatQueryDto } from './dto/list-chat-query.dto';
import { PostChatMessageDto } from './dto/post-chat-message.dto';

@ApiTags('Chat')
@ApiBearerAuth('access-token')
@Controller('chat')
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('messages')
  @ApiOperation({ summary: 'List persisted tenant chat (newest page)' })
  @ApiResponse({ status: 200 })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListChatQueryDto,
  ) {
    return this.chatService.list(user, query);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('messages')
  @ApiOperation({
    summary:
      'Post chat message (persists + Socket.IO `chat:message` to tenant)',
  })
  @ApiResponse({ status: 201 })
  post(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: PostChatMessageDto,
  ) {
    return this.chatService.post(user, dto);
  }
}
