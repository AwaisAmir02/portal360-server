import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { ComplianceLodgementService } from './compliance-lodgement.service';
import { ListComplianceLodgementsDto } from './dto/list-compliance-lodgements.dto';
import { UpdateComplianceLodgementDto } from './dto/update-compliance-lodgement.dto';
import { CreateManualLodgementDto } from './dto/create-manual-lodgement.dto';

@ApiTags('Compliance Lodgements')
@ApiBearerAuth('access-token')
@Controller('compliance-lodgements')
export class ComplianceLodgementController {
  constructor(
    private readonly complianceLodgementService: ComplianceLodgementService,
  ) {}

  @Roles(UserRole.USER)
  @Get()
  listForClient(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListComplianceLodgementsDto,
  ) {
    return this.complianceLodgementService.listForClient(user, query);
  }

  @Roles(UserRole.USER)
  @Get('entity/:id')
  listForEntity(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.complianceLodgementService.listForEntity(user, id);
  }

  @Roles(UserRole.USER)
  @Post()
  createManualLodgement(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateManualLodgementDto,
  ) {
    return this.complianceLodgementService.createManualLodgement(user, dto);
  }

  @Roles(UserRole.USER)
  @Patch(':id')
  updateLodgement(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateComplianceLodgementDto,
  ) {
    return this.complianceLodgementService.updateLodgement(user, id, dto);
  }

  @Roles(UserRole.USER)
  @Delete(':id')
  deleteLodgement(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.complianceLodgementService.deleteLodgement(user, id);
  }
}
