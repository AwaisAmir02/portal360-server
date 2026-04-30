import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import {
  AiAssistantChatDto,
  AiAssistantConfirmActionDto,
} from './dto/ai-assistant-chat.dto';
import { AiAssistantService } from './ai-assistant.service';

@ApiTags('AI Assistant')
@ApiBearerAuth('access-token')
@Controller('ai-assistant')
export class AiAssistantController {
  constructor(private readonly assistant: AiAssistantService) {}

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('status')
  @ApiOperation({ summary: 'Assistant configuration and tenant availability' })
  status(@CurrentUser() actor: AuthenticatedUser) {
    return this.assistant.status(actor);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('test-connection')
  @ApiOperation({
    summary: 'Test Azure OpenAI connection with live API call',
  })
  testConnection(@CurrentUser() actor: AuthenticatedUser) {
    return this.assistant.testConnection(actor);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('chat')
  @ApiOperation({
    summary: 'Ask the global workspace assistant about the current page',
  })
  chat(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: AiAssistantChatDto,
  ) {
    return this.assistant.chat(actor, dto);
  }

  @Roles(UserRole.USER)
  @Post('confirm-task')
  @ApiOperation({
    summary: 'Confirm a pending create-task action from the assistant',
  })
  confirmTask(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: AiAssistantConfirmActionDto,
  ) {
    return this.assistant.confirmCreateTask(actor, dto.token);
  }
}
