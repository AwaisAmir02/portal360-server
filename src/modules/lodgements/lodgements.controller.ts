import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { UpdateLodgementMetadataDto } from './dto/update-lodgement-metadata.dto';
import { UpdateLodgementStatusDto } from './dto/update-lodgement-status.dto';
import { LodgementsService } from './lodgements.service';

class LodgementsQueryDto {
  @IsOptional()
  @IsString()
  entityId?: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;
}

@ApiTags('Lodgements')
@ApiBearerAuth('access-token')
@Controller('V2/organisations/lodgements')
export class LodgementsController {
  constructor(private readonly lodgementsService: LodgementsService) {}

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('all')
  @ApiOperation({ summary: 'Get lodgements (paginated, filterable by entity)' })
  @ApiQuery({ name: 'entityId', required: false })
  @ApiQuery({ name: 'status', required: false, enum: ['pending', 'overdue', 'lodged', 'in_progress', 'all'] })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'pageSize', required: false, type: Number })
  async getAllLodgements(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: LodgementsQueryDto,
  ) {
    return this.lodgementsService.getAllLodgements(actor, {
      entityId: query.entityId,
      status: query.status,
      page: query.page ?? 1,
      pageSize: query.pageSize ?? 50,
    });
  }

  @Roles(UserRole.USER)
  @Patch(':id/status')
  @ApiOperation({ summary: 'Update lodgement status (pending → lodged, etc.)' })
  async updateStatus(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateLodgementStatusDto,
  ) {
    return this.lodgementsService.updateStatus(actor, id, dto);
  }

  @Roles(UserRole.USER)
  @Patch(':id/metadata')
  @ApiOperation({ summary: 'Save LRN and payment details for a lodgement' })
  async updateMetadata(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateLodgementMetadataDto,
  ) {
    return this.lodgementsService.updateMetadata(actor, id, dto);
  }
}
