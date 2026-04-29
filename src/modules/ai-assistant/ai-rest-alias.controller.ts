import { Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { AiAssistantService } from './ai-assistant.service';

@ApiTags('AI — diagnostics')
@ApiBearerAuth('access-token')
@Controller('ai')
export class AiRestAliasController {
  constructor(private readonly assistant: AiAssistantService) {}

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('test-connection')
  @ApiOperation({
    summary: 'Verify AI connectivity (same as POST; useful for browser / monitoring)',
  })
  testConnectionGet(@CurrentUser() actor: AuthenticatedUser) {
    return this.assistant.testConnection(actor);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('test-connection')
  @ApiOperation({ summary: 'Verify AI automation connectivity (staff-only backends)' })
  testConnection(@CurrentUser() actor: AuthenticatedUser) {
    return this.assistant.testConnection(actor);
  }
}
