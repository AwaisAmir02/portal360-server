import { Controller, Get, Post, Put, Delete, Param, Body, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { ProposalsService } from './proposals.service';
import { CreateProposalDto, UpdateProposalDto, SaveBlocksDto, AiGenerateDto } from './dto/proposal.dto';

@Controller('proposals')
export class ProposalsController {
  constructor(private readonly service: ProposalsService) {}

  @Get('share/:token')
  getByToken(@Param('token') token: string) {
    return this.service.getByShareToken(token);
  }

  @UseGuards(JwtAuthGuard)
  @Get()
  list(@CurrentUser() actor: AuthenticatedUser) {
    return this.service.list(actor);
  }

  @UseGuards(JwtAuthGuard)
  @Get(':id')
  get(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.service.get(actor, id);
  }

  @UseGuards(JwtAuthGuard)
  @Post()
  create(@CurrentUser() actor: AuthenticatedUser, @Body() dto: CreateProposalDto) {
    return this.service.create(actor, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Put(':id')
  update(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string, @Body() dto: UpdateProposalDto) {
    return this.service.update(actor, id, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Put(':id/blocks')
  saveBlocks(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string, @Body() dto: SaveBlocksDto) {
    return this.service.saveBlocks(actor, id, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Delete(':id')
  remove(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.service.remove(actor, id);
  }

  @UseGuards(JwtAuthGuard)
  @Post('ai/generate')
  aiGenerate(@CurrentUser() actor: AuthenticatedUser, @Body() dto: AiGenerateDto) {
    return this.service.aiGenerate(actor, dto);
  }
}
