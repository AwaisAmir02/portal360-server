import { Body, Controller, Get, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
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

  @Roles(UserRole.USER)
  @Get('export')
  @ApiOperation({ summary: 'Export chat messages as CSV' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({
    status: 200,
    description: 'CSV file attachment',
    content: {
      'text/csv': {
        schema: { type: 'string', format: 'binary' },
      },
    },
  })
  async exportCsv(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListChatQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const csv = await this.chatService.exportCsv(user, query);
    const roomKey = query.roomKey?.trim() || 'general';
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="chat-${roomKey}-${Date.now()}.csv"`,
    );
    return csv;
  }

  @Roles(UserRole.USER)
  @Get('export/pdf')
  @ApiOperation({ summary: 'Export chat messages as PDF' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({
    status: 200,
    description: 'PDF file attachment',
    content: {
      'application/pdf': {
        schema: { type: 'string', format: 'binary' },
      },
    },
  })
  async exportPdf(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListChatQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const pdfBytes = await this.chatService.exportPdf(user, query);
    const roomKey = query.roomKey?.trim() || 'general';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="chat-${roomKey}-${Date.now()}.pdf"`,
    );
    return Buffer.from(pdfBytes);
  }
}
