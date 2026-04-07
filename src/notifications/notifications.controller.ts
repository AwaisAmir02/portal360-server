import {
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { ListNotificationsQueryDto } from './dto/list-notifications-query.dto';
import { NotificationsInboxService } from './notifications-inbox.service';

@ApiTags('Notifications')
@ApiBearerAuth('access-token')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly inbox: NotificationsInboxService) {}

  @Get()
  @ApiOperation({
    summary: 'List in-app notifications for the current user',
    description:
      'Returns recent rows the user may see (user-targeted and client-wide). Unread counts include client-wide rows with readAt null.',
  })
  list(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListNotificationsQueryDto,
  ) {
    return this.inbox.list(actor, query);
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Mark one notification as read' })
  markRead(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.inbox.markRead(actor, id.trim());
  }

  @Post('read-all')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark all visible notifications as read' })
  markAllRead(@CurrentUser() actor: AuthenticatedUser) {
    return this.inbox.markAllRead(actor);
  }
}
