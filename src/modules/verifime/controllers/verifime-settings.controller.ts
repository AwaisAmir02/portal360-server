import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { VerifimeSettingsService } from '../services/verifime-settings.service';
import { UpsertSettingsDto } from '../dto/settings.dto';

@ApiTags('VerifiMe — Settings')
@ApiBearerAuth('access-token')
@Roles(UserRole.USER)
@Controller('verifime/settings')
export class VerifimeSettingsController {
  constructor(private readonly settingsService: VerifimeSettingsService) {}

  @Get()
  @ApiOperation({ summary: 'Get org settings (or sensible defaults)' })
  getSettings(@CurrentUser() actor: AuthenticatedUser) {
    return this.settingsService.getSettings(actor);
  }

  @Post()
  @ApiOperation({ summary: 'Create or update org settings (requires active connection)' })
  upsertSettings(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpsertSettingsDto,
  ) {
    return this.settingsService.upsertSettings(actor, dto);
  }
}
