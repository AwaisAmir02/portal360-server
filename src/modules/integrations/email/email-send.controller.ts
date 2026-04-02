import { Body, Controller, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Roles } from '../../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { SendEmailDto } from './dto/send-email.dto';
import { EmailSendService } from './email-send.service';

@ApiTags('Integrations — Email send')
@ApiBearerAuth('access-token')
@Controller('integrations/email')
export class EmailSendController {
  constructor(private readonly emailSend: EmailSendService) {}

  @Roles(UserRole.USER)
  @Post('send')
  send(@CurrentUser() actor: AuthenticatedUser, @Body() dto: SendEmailDto) {
    return this.emailSend.send(actor, dto);
  }
}
