import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { ImportExecuteDto, ImportPreviewDto, ImportResourceType } from './dto/import-csv.dto';
import { ImportService } from './import.service';

@ApiTags('Import')
@ApiBearerAuth('access-token')
@Controller('import')
export class ImportController {
  constructor(private readonly importService: ImportService) {}

  /** Return system field definitions for a resource so the UI can render the mapping dropdowns. */
  @Roles(UserRole.USER)
  @Get('fields/:resourceType')
  @ApiOperation({ summary: 'Get field definitions for a resource type' })
  getFields(@Param('resourceType') resourceType: ImportResourceType) {
    return { fields: this.importService.getFieldDefs(resourceType) };
  }

  /** Parse CSV + AI-suggest column mappings. Returns headers, 5 preview rows, and mapping suggestions. */
  @Roles(UserRole.USER)
  @Post('preview')
  @ApiOperation({ summary: 'Parse CSV and get AI mapping suggestions' })
  preview(@CurrentUser() _user: AuthenticatedUser, @Body() dto: ImportPreviewDto) {
    return this.importService.preview(dto.resourceType, dto.csvContent);
  }

  /** Execute the import with confirmed column mappings. */
  @Roles(UserRole.USER)
  @Post('execute')
  @ApiOperation({ summary: 'Execute CSV import with confirmed mappings' })
  execute(@CurrentUser() user: AuthenticatedUser, @Body() dto: ImportExecuteDto) {
    return this.importService.execute(user, dto.resourceType, dto.csvContent, dto.mappings, dto.entityId);
  }
}
