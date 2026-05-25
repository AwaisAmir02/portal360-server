import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Post,
  Param,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { CreateWorksheetDto } from './dto/create-worksheet.dto';
import { UpdateWorksheetDto } from './dto/update-worksheet.dto';
import { WorksheetsService } from './worksheets.service';

@ApiTags('Worksheets')
@ApiBearerAuth('access-token')
@Controller('worksheets')
export class WorksheetsController {
  constructor(private readonly worksheetsService: WorksheetsService) {}

  @Roles(UserRole.USER)
  @Post()
  @ApiOperation({ summary: 'Create worksheet' })
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateWorksheetDto,
  ) {
    return this.worksheetsService.create(actor, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get()
  @ApiOperation({ summary: 'List worksheets for tenant/assignee' })
  list(@CurrentUser() actor: AuthenticatedUser) {
    return this.worksheetsService.list(actor);
  }

  @Roles(UserRole.USER)
  @Patch(':id')
  @ApiOperation({ summary: 'Update worksheet' })
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateWorksheetDto,
  ) {
    return this.worksheetsService.update(actor, id, dto);
  }

  @Roles(UserRole.USER)
  @Delete(':id')
  @ApiOperation({ summary: 'Delete worksheet' })
  remove(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.worksheetsService.remove(actor, id);
  }

  @Roles(UserRole.USER)
  @Get(':id/assignments')
  @ApiOperation({ summary: 'List active grants for this worksheet' })
  listAssignments(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.worksheetsService.listAssignments(actor, id);
  }

  @Roles(UserRole.USER)
  @Post(':id/share/:userId')
  @ApiOperation({
    summary:
      'Share worksheet with a CLIENT_PORTAL user (must belong to this tenant)',
  })
  share(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('userId') userId: string,
  ) {
    return this.worksheetsService.share(actor, id, userId);
  }

  @Roles(UserRole.USER)
  @Delete(':id/share/:userId')
  @ApiOperation({ summary: 'Revoke worksheet share' })
  unshare(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('userId') userId: string,
  ) {
    return this.worksheetsService.unshare(actor, id, userId);
  }
}
