import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { LodgementsService } from './lodgements.service';

@ApiTags('Lodgements')
@ApiBearerAuth('access-token')
@Controller('V2/organisations/lodgements')
export class LodgementsController {
  constructor(private readonly lodgementsService: LodgementsService) {}

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('all')
  @ApiOperation({ summary: 'Get all lodgements for the tenant' })
  async getAllLodgements(@CurrentUser() actor: AuthenticatedUser) {
    return this.lodgementsService.getAllLodgements(actor);
  }
}
