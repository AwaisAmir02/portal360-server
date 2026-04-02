import { Body, Controller, Get, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { CreateFeedbackDto } from './dto/create-feedback.dto';
import { FeedbackService } from './feedback.service';

@ApiTags('Feedback')
@ApiBearerAuth('access-token')
@Controller('feedback')
export class FeedbackController {
  constructor(private readonly feedbackService: FeedbackService) {}

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post()
  @ApiOperation({
    summary: 'Submit feedback',
    description:
      'Persists locally; if `SAAS_ADMIN_URL` + `SAAS_ADMIN_API_KEY` are set, also forwards to the admin API (legacy behaviour).',
  })
  @ApiResponse({ status: 201, description: 'Feedback stored' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateFeedbackDto,
  ) {
    return this.feedbackService.create(user, dto);
  }

  @Roles(UserRole.USER)
  @Get()
  @ApiOperation({
    summary: 'List feedback for the current client (owner only)',
  })
  listForClient(@CurrentUser() user: AuthenticatedUser) {
    return this.feedbackService.listForClient(user);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('me')
  @ApiOperation({ summary: 'List feedback submitted by the current user' })
  mine(@CurrentUser() user: AuthenticatedUser) {
    return this.feedbackService.listMine(user);
  }
}
