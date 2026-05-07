import {
  Body,
  Controller,
  Get,
  Post,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import type { Request } from 'express';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { VerifimeOnboardingService } from '../services/verifime-onboarding.service';
import { OnboardingInitDto } from '../dto/onboarding-init.dto';
import { CreateProgramDto } from '../dto/create-program.dto';
import { ConsentDto } from '../dto/consent.dto';
import { FinalizeDto } from '../dto/finalize.dto';

@ApiTags('VerifiMe — Onboarding')
@ApiBearerAuth('access-token')
@Roles(UserRole.USER)
@Controller('verifime/onboarding')
export class VerifimeOnboardingController {
  constructor(private readonly onboarding: VerifimeOnboardingService) {}

  @Get('status')
  @ApiOperation({ summary: 'Full onboarding state' })
  getStatus(@CurrentUser() actor: AuthenticatedUser) {
    return this.onboarding.getStatus(actor);
  }

  @Get('program')
  @ApiOperation({ summary: 'Get AUSTRAC program data' })
  getProgram(@CurrentUser() actor: AuthenticatedUser) {
    return this.onboarding.getProgram(actor);
  }

  @Get('risk-mappings')
  @ApiOperation({ summary: 'Get risk factor → check type mappings' })
  getRiskMappings(@CurrentUser() actor: AuthenticatedUser) {
    return this.onboarding.getRiskMappings(actor);
  }

  @Post('init')
  @ApiOperation({ summary: 'Step 1 — Declare program type' })
  initOnboarding(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: OnboardingInitDto,
  ) {
    return this.onboarding.initOnboarding(actor, dto);
  }

  @Post('upload-program')
  @ApiOperation({ summary: 'Step 2A — Upload existing AUSTRAC program document' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage() }))
  uploadProgram(
    @CurrentUser() actor: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.onboarding.uploadProgram(actor, file);
  }

  @Post('create-program')
  @ApiOperation({ summary: 'Step 2B — Create AUSTRAC program via multi-step form (steps 1-5)' })
  createProgram(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateProgramDto,
  ) {
    return this.onboarding.createProgram(actor, dto);
  }

  @Post('consent')
  @ApiOperation({ summary: 'Step 3 — Accept verification and AML/CTF consents' })
  submitConsent(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: ConsentDto,
    @Req() req: Request,
  ) {
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()
      ?? req.socket?.remoteAddress
      ?? '';
    const userAgent = (req.headers['user-agent'] as string) ?? '';
    return this.onboarding.submitConsent(actor, dto, ip, userAgent);
  }

  @Post('payment')
  @ApiOperation({ summary: 'Step 4 — Charge AUD $29 onboarding fee via Stripe' })
  processPayment(@CurrentUser() actor: AuthenticatedUser) {
    return this.onboarding.processPayment(actor);
  }

  @Post('payment/confirm')
  @ApiOperation({ summary: 'Step 4b — Confirm payment after frontend 3D Secure' })
  confirmPayment(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: { paymentIntentId: string },
  ) {
    return this.onboarding.confirmOnboardingPayment(actor, body.paymentIntentId);
  }

  @Post('finalize')
  @ApiOperation({ summary: 'Step 5 — Activate connection and generate risk mappings' })
  finalizeOnboarding(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: FinalizeDto,
  ) {
    return this.onboarding.finalizeOnboarding(actor, dto);
  }
}
