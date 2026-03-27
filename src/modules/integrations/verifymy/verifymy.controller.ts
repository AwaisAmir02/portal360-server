import { Controller, Get } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { VerifymyService } from './verifymy.service';

@ApiTags('Integrations — VerifyMy')
@ApiBearerAuth('access-token')
@Controller('integrations/verifymy')
export class VerifymyController {
  constructor(private readonly verifymy: VerifymyService) {}

  @Roles(UserRole.USER)
  @Get('status')
  @ApiOperation({
    summary:
      'VerifyMy configuration status (identity verification — extend when API is wired)',
  })
  @ApiResponse({ status: 200, description: 'Configuration flags' })
  status(@CurrentUser() _actor: AuthenticatedUser) {
    return this.verifymy.getStatus();
  }
}
