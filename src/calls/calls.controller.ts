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
import { CallsService } from './calls.service';
import { PostCallLogDto } from './dto/post-call-log.dto';

@ApiTags('Calls')
@ApiBearerAuth('access-token')
@Controller('calls')
export class CallsController {
  constructor(private readonly callsService: CallsService) {}

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('logs')
  @ApiOperation({ summary: 'List recent workspace call history (per user)' })
  @ApiResponse({ status: 200 })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('limit') limit?: string,
    @Query('entityId') entityId?: string,
  ) {
    const n = limit ? parseInt(limit, 10) : 80;
    return this.callsService.list(user, Number.isFinite(n) ? n : 80, entityId);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('logs')
  @ApiOperation({
    summary: 'Append a call log row (client-side WebRTC lifecycle)',
  })
  @ApiResponse({ status: 201 })
  append(@CurrentUser() user: AuthenticatedUser, @Body() dto: PostCallLogDto) {
    return this.callsService.append(user, dto);
  }
}
