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
import { BroadcastService } from './broadcast.service';
import { CreateBroadcastDto } from './dto/create-broadcast.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';

/**
 * Broadcast is a tenant-owner feature only — invited CLIENT users (whether
 * STAFF or CLIENT_PORTAL) cannot read, create, send, cancel, or delete
 * broadcasts. The previous version had no @Roles decorator, which meant the
 * default RolesGuard let every authenticated user (including external client
 * portal accounts) through.
 */
@Controller('broadcast')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.USER)
export class BroadcastController {
  constructor(private readonly broadcastService: BroadcastService) {}

  @Post()
  create(@Req() req: any, @Body() dto: CreateBroadcastDto) {
    return this.broadcastService.create(req.user.clientId, req.user.userId, dto);
  }

  @Get()
  list(@Req() req: any) {
    return this.broadcastService.list(req.user.clientId);
  }

  @Get(':id')
  findOne(@Req() req: any, @Param('id') id: string) {
    return this.broadcastService.findOne(req.user.clientId, id);
  }

  @Post(':id/send')
  send(@Req() req: any, @Param('id') id: string) {
    return this.broadcastService.send(req.user.clientId, id);
  }

  @Post(':id/cancel')
  cancel(@Req() req: any, @Param('id') id: string) {
    return this.broadcastService.cancel(req.user.clientId, id);
  }

  @Delete(':id')
  remove(@Req() req: any, @Param('id') id: string) {
    return this.broadcastService.remove(req.user.clientId, id);
  }
}
