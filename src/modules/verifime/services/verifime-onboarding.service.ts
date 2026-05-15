import {
  BadRequestException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { StorageService } from '../../../storage/storage.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { StoredAssetResourceType, VerifimeOnboardingStatus, VerifimeStripePaymentStatus } from '@prisma/client';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { VerifimeService } from './verifime.service';
import { VerifimeAustracService } from './verifime-austrac.service';
import type { OnboardingInitDto } from '../dto/onboarding-init.dto';
import type { CreateProgramDto } from '../dto/create-program.dto';
import type { ConsentDto } from '../dto/consent.dto';
import type { FinalizeDto } from '../dto/finalize.dto';

const ONBOARDING_FEE_CENTS = 2900; // AUD $29

@Injectable()
export class VerifimeOnboardingService {
  private readonly logger = new Logger(VerifimeOnboardingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly core: VerifimeService,
    private readonly austrac: VerifimeAustracService,
    private readonly storage: StorageService,
  ) { }

  // ─── Step 0: Get onboarding status ───────────────────────────────────────

  async getStatus(actor: AuthenticatedUser) {
    const clientId = this.core.requireClientId(actor);
    const conn = await this.prisma.verifimeConnection.findUnique({
      where: { clientId },
      include: { austracProgram: true },
    });
    const consents = conn
      ? await this.prisma.verifimeConsentLog.findMany({ where: { clientId } })
      : [];

    return {
      connection: conn ?? null,
      hasAustracProgram: !!conn?.austracProgram,
      consents: consents.map((c) => ({ consentType: c.consentType, accepted: c.accepted })),
      completedSteps: this.resolveCompletedSteps(conn?.onboardingStatus ?? null),
    };
  }

  private resolveCompletedSteps(status: VerifimeOnboardingStatus | null): string[] {
    const all = ['init', 'program_ready', 'consent_given', 'payment_done', 'connected'];
    if (!status) return [];
    const idx = all.indexOf(status.toLowerCase());
    return all.slice(0, idx + 1);
  }

  async initOnboarding(actor: AuthenticatedUser, dto: OnboardingInitDto) {
    const clientId = this.core.requireClientId(actor);

    const existingConn = await this.prisma.verifimeConnection.findUnique({
      where: { clientId }
    });

    if (existingConn?.onboardingStatus === VerifimeOnboardingStatus.CONNECTED) {
      return { message: 'Already connected', status: existingConn.onboardingStatus };
    }

    const programType = dto.programType === 'existing' ? 'EXISTING' : 'NEW';

    const program = await this.prisma.verifimeAustracProgram.upsert({
      where: { clientId },
      create: {
        clientId,
        userId: actor.userId,
        programType: programType as any,
        status: 'DRAFT',
        currentStep: dto.programType === 'new' ? 1 : undefined,
        completedSteps: [],
      },
      update: {
        programType: programType as any,
        status: 'DRAFT',
        currentStep: dto.programType === 'new' ? 1 : undefined,
      },
    });

    const conn = await this.prisma.verifimeConnection.upsert({
      where: { clientId },
      create: {
        clientId,
        connectedByUserId: actor.userId,
        onboardingStatus: VerifimeOnboardingStatus.INIT,
        austracProgramId: program.id,
      },
      update: {
        connectedByUserId: actor.userId,
        onboardingStatus: VerifimeOnboardingStatus.INIT,
        austracProgramId: program.id,
      },
    });

    return {
      connectionId: conn.id,
      programId: program.id,
      status: conn.onboardingStatus,
      // Frontend ko batao agla step kya hai
      nextStep: dto.programType === 'existing' ? 'upload_program' : 'create_program_guide',
    };
  }

  // ─── Step 2A: Upload existing program ─────────────────────────────────────

  async uploadProgram(
    actor: AuthenticatedUser,
    file: Express.Multer.File,
  ) {
    const clientId = this.core.requireClientId(actor);
    const conn = await this.requireConnection(clientId);

    const allowedMimes = [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'text/plain',
    ];
    if (!allowedMimes.includes(file.mimetype)) {
      throw new BadRequestException('Unsupported file type. Use PDF, DOC, DOCX, or TXT.');
    }
    if (file.size > 10 * 1024 * 1024) {
      throw new BadRequestException('File too large. Maximum size is 10 MB.');
    }

    const stored = await this.storage.uploadBuffer({
      buffer: file.buffer,
      fileName: file.originalname,
      mimeType: file.mimetype,
      clientId,
      ownerUserId: actor.userId,
      resourceType: StoredAssetResourceType.GENERIC,
      resourceId: conn.austracProgramId ?? undefined,
      scope: 'verifime-austrac',
    });

    const extracted = await this.austrac.extractRiskFactorsFromDocument(file.buffer, file.mimetype);

    const program = await this.prisma.verifimeAustracProgram.update({
      where: { clientId },
      data: {
        documentBlobName: stored.asset.blobPath,
        documentName: file.originalname,
        documentMimeType: file.mimetype,
        status: 'COMPLETE',
        riskFactors: extracted.riskFactors as object,
        mitigationFactors: extracted.mitigationFactors as object,
        customerTypes: extracted.customerTypes,
        aiSummary: extracted.summary,
        aiExtractedAt: new Date(),
        completedSteps: [1, 2],
        currentStep: 3,
      },
    });

    await this.prisma.verifimeConnection.update({
      where: { clientId },
      data: { onboardingStatus: VerifimeOnboardingStatus.PROGRAM_READY, austracProgramId: program.id },
    });

    return {
      programId: program.id,
      status: VerifimeOnboardingStatus.PROGRAM_READY,
      aiSummary: extracted.summary,
      riskFactorsCount: extracted.riskFactors.length,
    };
  }

  // ─── Step 2B: Create program via multi-step form ──────────────────────────

  async createProgram(actor: AuthenticatedUser, dto: CreateProgramDto) {
    const clientId = this.core.requireClientId(actor);
    const conn = await this.requireConnection(clientId);

    const program = await this.prisma.verifimeAustracProgram.upsert({
      where: { clientId },
      create: { clientId, userId: actor.userId, programType: 'NEW', status: 'DRAFT' },
      update: {},
    });

    const existingData = (program.programData as Record<string, unknown>) ?? {};
    const stepKey = `step${dto.step}`;
    const updatedData = { ...existingData, [stepKey]: dto.stepData };

    const completedSteps = [...new Set([...(program.completedSteps ?? []), dto.step])];
    const isComplete = dto.step === 5;

    const riskFactors = isComplete
      ? this.austrac.deriveRiskFactorsFromFormData(updatedData)
      : program.riskFactors;

    const updated = await this.prisma.verifimeAustracProgram.update({
      where: { clientId },
      data: {
        programData: updatedData as object,
        completedSteps,
        currentStep: Math.min(dto.step + 1, 5),
        status: isComplete ? 'COMPLETE' : 'DRAFT',
        riskFactors: isComplete ? (riskFactors as object) : (program.riskFactors ?? undefined),
      },
    });

    if (isComplete) {
      await this.prisma.verifimeConnection.update({
        where: { clientId },
        data: { onboardingStatus: VerifimeOnboardingStatus.PROGRAM_READY, austracProgramId: updated.id },
      });
    }

    return {
      programId: updated.id,
      currentStep: updated.currentStep,
      completedSteps: updated.completedSteps,
      status: updated.status,
      onboardingStatus: isComplete ? VerifimeOnboardingStatus.PROGRAM_READY : conn.onboardingStatus,
    };
  }

  // ─── Step 3: Consent ──────────────────────────────────────────────────────

  async submitConsent(
    actor: AuthenticatedUser,
    dto: ConsentDto,
    ip: string,
    userAgent: string,
  ) {
    const clientId = this.core.requireClientId(actor);
    const conn = await this.requireConnection(clientId);

    if (conn.onboardingStatus !== VerifimeOnboardingStatus.PROGRAM_READY) {
      throw new BadRequestException(
        `Cannot accept consent: onboarding status is "${conn.onboardingStatus}". Complete the AUSTRAC program first.`,
      );
    }

    const required = ['verification_checks', 'aml_ctf_terms'];
    for (const type of required) {
      if (!dto.consents.includes(type)) {
        throw new BadRequestException(`Consent "${type}" is required and must be accepted.`);
      }
    }

    for (const type of required) {
      await this.prisma.verifimeConsentLog.create({
        data: {
          clientId,
          userId: actor.userId,
          consentType: type === 'verification_checks' ? 'VERIFICATION_CHECKS' : 'AML_CTF_TERMS',
          accepted: true,
          ipAddress: ip,
          userAgent,
        },
      });
    }

    await this.prisma.verifimeConnection.update({
      where: { clientId },
      data: { onboardingStatus: VerifimeOnboardingStatus.CONSENT_GIVEN },
    });

    return { status: VerifimeOnboardingStatus.CONSENT_GIVEN };
  }

  // ─── Step 4: Payment ──────────────────────────────────────────────────────

  async processPayment(actor: AuthenticatedUser) {
    const clientId = this.core.requireClientId(actor);
    const conn = await this.requireConnection(clientId);

    if (conn.onboardingStatus !== VerifimeOnboardingStatus.CONSENT_GIVEN) {
      throw new BadRequestException(
        `Cannot process payment: onboarding status is "${conn.onboardingStatus}". Accept consents first.`,
      );
    }

    // ── PAYMENT BYPASS ───────────────────────────────────────────────────────
    // Stripe onboarding fee (AUD $29) is currently disabled.
    // Auto-advance onboarding status to PAYMENT_DONE without charging.
    // To re-enable: set VERIFIME_PAYMENT_ENABLED=true in the environment.
    if (!this.core.isPaymentEnabled()) {
      await this.prisma.verifimeConnection.update({
        where: { clientId },
        data: { onboardingStatus: VerifimeOnboardingStatus.PAYMENT_DONE },
      });
      return { success: true, paymentBypassed: true, status: VerifimeOnboardingStatus.PAYMENT_DONE };
    }
    // ── END PAYMENT BYPASS ───────────────────────────────────────────────────

    // Idempotency: already paid
    if (conn.onboardingPaymentStatus === VerifimeStripePaymentStatus.SUCCEEDED) {
      await this.prisma.verifimeConnection.update({
        where: { clientId },
        data: { onboardingStatus: VerifimeOnboardingStatus.PAYMENT_DONE },
      });
      return { success: true, alreadyPaid: true, status: VerifimeOnboardingStatus.PAYMENT_DONE };
    }

    const org = await this.prisma.client.findUnique({ where: { id: clientId } });
    const idempotencyKey = `verifime_onboarding_${clientId}`;

    const pi = await this.core.createPaymentIntent({
      amountCents: ONBOARDING_FEE_CENTS,
      currency: 'aud',
      customerId: org?.stripeCustomerId ?? null,
      description: 'VerifiMe Onboarding Fee',
      metadata: { type: 'verifime_onboarding', organisationId: clientId },
      idempotencyKey,
    });

    await this.prisma.verifimeConnection.update({
      where: { clientId },
      data: {
        onboardingPaymentIntentId: pi.id,
        onboardingPaymentStatus: VerifimeStripePaymentStatus.PENDING,
      },
    });

    if (pi.status === 'succeeded') {
      await this.prisma.verifimeConnection.update({
        where: { clientId },
        data: {
          onboardingPaymentStatus: VerifimeStripePaymentStatus.SUCCEEDED,
          onboardingStatus: VerifimeOnboardingStatus.PAYMENT_DONE,
        },
      });
      return { success: true, status: VerifimeOnboardingStatus.PAYMENT_DONE };
    }

    return {
      clientSecret: pi.client_secret,
      paymentIntentId: pi.id,
      status: conn.onboardingStatus,
    };
  }

  async confirmOnboardingPayment(actor: AuthenticatedUser, paymentIntentId: string) {
    // ── PAYMENT BYPASS ───────────────────────────────────────────────────────
    // 3D Secure confirmation is skipped because payment is currently disabled.
    // To re-enable: set VERIFIME_PAYMENT_ENABLED=true in the environment.
    if (!this.core.isPaymentEnabled()) {
      return { success: true, paymentBypassed: true, status: VerifimeOnboardingStatus.PAYMENT_DONE };
    }
    // ── END PAYMENT BYPASS ───────────────────────────────────────────────────

    const clientId = this.core.requireClientId(actor);
    const conn = await this.requireConnection(clientId);

    if (conn.onboardingPaymentIntentId !== paymentIntentId) {
      throw new BadRequestException('Payment intent ID does not match');
    }

    const pi = await this.core.retrievePaymentIntent(paymentIntentId);
    if (pi.status !== 'succeeded') {
      await this.prisma.verifimeConnection.update({
        where: { clientId },
        data: { onboardingPaymentStatus: VerifimeStripePaymentStatus.FAILED },
      });
      throw new BadRequestException('Payment was not successful');
    }

    await this.prisma.verifimeConnection.update({
      where: { clientId },
      data: {
        onboardingPaymentStatus: VerifimeStripePaymentStatus.SUCCEEDED,
        onboardingStatus: VerifimeOnboardingStatus.PAYMENT_DONE,
      },
    });

    return { success: true, status: VerifimeOnboardingStatus.PAYMENT_DONE };
  }

  // ─── Step 5: Finalize ─────────────────────────────────────────────────────

  async finalizeOnboarding(actor: AuthenticatedUser, dto: FinalizeDto) {
    const clientId = this.core.requireClientId(actor);
    const conn = await this.requireConnection(clientId);

    if (conn.onboardingStatus !== VerifimeOnboardingStatus.PAYMENT_DONE) {
      throw new BadRequestException(
        `Cannot finalize: onboarding status is "${conn.onboardingStatus}". ` +
        `Completed steps: ${this.resolveCompletedSteps(conn.onboardingStatus).join(', ')}.`,
      );
    }

    const program = conn.austracProgramId
      ? await this.prisma.verifimeAustracProgram.findUnique({ where: { id: conn.austracProgramId } })
      : null;

    const riskFactors = (program?.riskFactors as Array<{ factor: string; level: string; description: string }>) ?? [];
    const customerTypes = program?.customerTypes ?? [];

    if (program && riskFactors.length > 0) {
      await this.austrac.saveRiskMapping({
        clientId,
        austracProgramId: program.id,
        riskFactors: riskFactors as any,
        customerTypes,
      });
    }

    await this.prisma.verifimeConnection.update({
      where: { clientId },
      data: {
        onboardingStatus: VerifimeOnboardingStatus.CONNECTED,
        isActive: true,
        connectedAt: new Date(),
        verifimeOrgCode: dto.verifimeOrgCode ?? conn.verifimeOrgCode ?? this.core.getDefaultOrgCode(),
      },
    });

    return {
      status: VerifimeOnboardingStatus.CONNECTED,
      isActive: true,
      message: 'VerifiMe connection is now active',
    };
  }

  // ─── Program & risk-mappings read ─────────────────────────────────────────

  async getProgram(actor: AuthenticatedUser) {
    const clientId = this.core.requireClientId(actor);
    return this.prisma.verifimeAustracProgram.findUnique({
      where: { clientId },
      select: {
        id: true, programType: true, status: true, programData: true,
        riskFactors: true, mitigationFactors: true, customerTypes: true,
        aiSummary: true, currentStep: true, completedSteps: true,
        documentName: true, documentMimeType: true,
      },
    });
  }

  async getRiskMappings(actor: AuthenticatedUser) {
    const clientId = this.core.requireClientId(actor);
    return this.prisma.verifimeRiskMapping.findUnique({ where: { clientId } });
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  private async requireConnection(clientId: string) {
    const conn = await this.prisma.verifimeConnection.findUnique({ where: { clientId } });
    if (!conn) throw new BadRequestException('VerifiMe onboarding has not been started. Call POST /verifime/onboarding/init first.');
    return conn;
  }
}
