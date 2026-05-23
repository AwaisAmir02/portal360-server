import { Controller, Get, Post, Put, Delete, Param, Body, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { TagsService } from './tags.service';
import { CreateTagDto, UpdateTagDto, AssignTagsDto } from './dto/tag.dto';
import { TagModule } from '@prisma/client';

@UseGuards(JwtAuthGuard)
@Controller('tags')
export class TagsController {
  constructor(private readonly service: TagsService) {}

  @Get()
  list(@CurrentUser() actor: AuthenticatedUser, @Query('module') module?: TagModule) {
    return this.service.list(actor, module);
  }

  @Post()
  create(@CurrentUser() actor: AuthenticatedUser, @Body() dto: CreateTagDto) {
    return this.service.create(actor, dto);
  }

  @Put(':id')
  update(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string, @Body() dto: UpdateTagDto) {
    return this.service.update(actor, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.service.remove(actor, id);
  }

  @Post('assign')
  assign(@CurrentUser() actor: AuthenticatedUser, @Body() dto: AssignTagsDto) {
    return this.service.assign(actor, dto);
  }
}
