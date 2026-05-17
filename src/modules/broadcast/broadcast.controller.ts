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
import { BroadcastService } from './broadcast.service';
import { CreateBroadcastDto } from './dto/create-broadcast.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';

@Controller('broadcast')
@UseGuards(JwtAuthGuard, RolesGuard)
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
