import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  Plan,
  SubscriptionStatus,
  TenantMemberKind,
  User,
  UserRole,
} from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { JobType, Queue } from 'bullmq';
import { createHash, randomBytes, randomInt, randomUUID } from 'crypto';
import { OAuth2Client } from 'google-auth-library';
import * as speakeasy from 'speakeasy';
import {
  REDIS_KEY_RT,
  REDIS_KEY_RT_USER,
} from '../../common/constants/redis.constants';
import {
  JwtPayload,
  RefreshTokenPayload,
} from '../../common/interfaces/jwt-payload.interface';
import { parseDurationToSeconds } from '../../common/utils/duration.util';
import { slugify } from '../../common/utils/slug.util';
import { PrismaService } from '../../prisma/prisma.service';
import { QUEUE_EMAIL } from '../../queue/queue.constants';
import type { EmailJobData } from '../../queue/processors/email.processor';
import { PlanLimitsService } from '../billing/plan-limits.service';
import { RedisService } from '../../redis/redis.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import {
  isPasswordRotationDue,
  passwordDaysRemaining,
  PASSWORD_MAX_AGE_DAYS,
} from './password-rotation';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { Login2faDto } from './dto/login-2fa.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { RegisterDto } from './dto/register.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { SendOtpDto } from './dto/send-otp.dto';
import { VerifyOtpDto } from './dto/verify-otp.dto';
import { GoogleLoginDto } from './dto/google-login.dto';
import {
  normalizeSignupAuthProvider,
  SIGNUP_AUTH_PROVIDER,
  type SignupAuthProvider,
} from './auth-signup-provider';
import { TwoFactorCodeDto } from './dto/two-factor-code.dto';
import { MfaSendSmsDto } from './dto/mfa-send-sms.dto';
import { MfaVerifySmsDto } from './dto/mfa-verify-sms.dto';
import { MfaVerifyEmailDto } from './dto/mfa-verify-email.dto';
import { MfaChallengeSendDto } from './dto/mfa-challenge-send.dto';
import { MfaChallengeVerifyDto } from './dto/mfa-challenge-verify.dto';
import { PasskeyRegisterVerifyDto, PasskeyAuthVerifyDto } from './dto/passkey-register.dto';
import { SmsService } from '../../common/services/sms.service';
import { EmailService } from '../../email/email.service';
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import type {
  AuthenticatorTransportFuture,
  CredentialDeviceType,
} from '@simplewebauthn/server';

const REDIS_KEY_PW_RESET = 'auth:pw-reset';
const REDIS_KEY_OTP = 'auth:otp';
const REDIS_KEY_OTP_ATTEMPTS = 'auth:otp-attempts';
const REDIS_SIGNUP_OTP = 'auth:signup-otp';
const REDIS_SIGNUP_OTP_ATTEMPTS = 'auth:signup-otp-attempts';
const REDIS_SIGNUP_VERIFIED = 'auth:signup-verified';
const REDIS_KEY_MFA_OTP = 'auth:mfa-otp';
const REDIS_KEY_MFA_OTP_ATTEMPTS = 'auth:mfa-otp-attempts';
const REDIS_KEY_MFA_CHALLENGE = 'auth:mfa-challenge';
const REDIS_KEY_PASSKEY_REG = 'auth:passkey-reg';
const REDIS_KEY_PASSKEY_AUTH = 'auth:passkey-auth';
const PASSKEY_CHALLENGE_TTL = 5 * 60; // 5 min
const OTP_TTL_SECONDS = 10 * 60;

function fullNameFromParts(first?: string, last?: string): string | undefined {
  const s = `${first?.trim() ?? ''} ${last?.trim() ?? ''}`.trim();
  return s.length ? s : undefined;
}
const OTP_MAX_ATTEMPTS = 5;
const RESET_TTL_SECONDS = 20 * 60;

@Injectable()
export class AuthService implements OnModuleInit {
  private readonly logger = new Logger(AuthService.name);
  private readonly googleClient = new OAuth2Client();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly redis: RedisService,
    private readonly planLimits: PlanLimitsService,
    private readonly sms: SmsService,
    private readonly emailService: EmailService,
    @Optional()
    @InjectQueue(QUEUE_EMAIL)
    private readonly emailQueue?: Queue<EmailJobData>,
  ) {}

  /**
   * Drain any stale `forgot_password` jobs that were enqueued by an older
   * build of the backend. We now send password-reset emails synchronously
   * (see `forgotPassword` below), so anything still sitting in the queue can
   * only have been put there by code that no longer exists. Letting an old
   * worker process them would re-introduce the "localhost link in second
   * email" bug, because the worker process captured the URL at its own boot
   * time. We only target jobs named `forgot_password` — other email types
   * (welcome / auth_otp) are still legitimately queued.
   */
  async onModuleInit(): Promise<void> {
    if (!this.emailQueue) return;
    try {
      const states = ['wait', 'waiting', 'delayed', 'active'] as const;
      const jobs = await this.emailQueue.getJobs(
        states as unknown as JobType[],
      );
      let removed = 0;
      for (const job of jobs) {
        if (!job) continue;
        const name = job.name ?? '';
        const template = (job.data as { template?: string } | undefined)
          ?.template;
        if (name === 'forgot_password' || template === 'forgot_password') {
          await job.remove().catch(() => {});
          removed += 1;
        }
      }
      if (removed > 0) {
        this.logger.warn(
          `Cleaned ${removed} stale forgot_password job(s) on boot; password resets now run synchronously.`,
        );
      }
    } catch (err) {
      this.logger.warn(
        `Could not clean stale forgot_password jobs on boot: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  isGoogleAuthEnabled(): boolean {
    return this.config.get<boolean>('auth.googleAuthEnabled') !== false;
  }

  isXeroAuthEnabled(): boolean {
    return this.config.get<boolean>('auth.xeroAuthEnabled') !== false;
  }

  /** Public flags for signup UI (must match server enforcement on POST /auth/register). */
  getSignupPublicConfig(): {
    requireEmailVerification: boolean;
    emailDeliveryConfigured: boolean;
  } {
    return {
      requireEmailVerification:
        this.config.get<boolean>('auth.requireSignupEmailVerification') === true,
      emailDeliveryConfigured: this.emailService.isDeliveryConfigured(),
    };
  }

  async register(
    dto: RegisterDto,
    opts?: {
      skipEmailVerification?: boolean;
      signupAuthProvider?: string;
    },
  ) {
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new ConflictException('Email is already registered');
    }

    if (dto.inviteToken) {
      return this.registerWithInvite(dto);
    }

    if (
      !opts?.skipEmailVerification &&
      this.config.get<boolean>('auth.requireSignupEmailVerification') === true
    ) {
      const verified = await this.redis.get(`${REDIS_SIGNUP_VERIFIED}:${email}`);
      if (!verified) {
        throw new BadRequestException(
          'Please verify your email with the code we sent before completing registration.',
        );
      }
      await this.redis.del(`${REDIS_SIGNUP_VERIFIED}:${email}`);
    }

    if (!dto.clientName?.trim()) {
      throw new BadRequestException(
        'clientName is required when not using an invite',
      );
    }
    if (!dto.planId?.trim()) {
      throw new BadRequestException(
        'planId is required when not using an invite',
      );
    }

    const passwordHash = await bcrypt.hash(dto.password, 12);
    const clientName = dto.clientName.trim();
    const baseSlug = slugify(dto.clientName) || 'client';

    const user = await this.prisma.$transaction(async (tx) => {
      const plan = await tx.plan.findUnique({
        where: { id: dto.planId!.trim() },
      });
      if (!plan) {
        throw new BadRequestException('Invalid planId');
      }

      let slug = baseSlug;
      for (
        let n = 0;
        (await tx.client.findUnique({ where: { slug } })) !== null;
        n++
      ) {
        slug = `${baseSlug}-${n + 1}`;
      }

      const now = new Date();
      const periodEnd = new Date(now);
      periodEnd.setUTCMonth(periodEnd.getUTCMonth() + 1);
      const subStatus = this.subscriptionStatusForPlan(plan);

      const owner = await tx.user.create({
        data: {
          email,
          passwordHash,
          passwordChangedAt: new Date(),
          mustChangePassword: false,
          role: UserRole.USER,
          clientId: null,
          signupAuthProvider:
            opts?.signupAuthProvider?.trim() || SIGNUP_AUTH_PROVIDER.EMAIL,
          firstName: dto.firstName?.trim() || undefined,
          lastName: dto.lastName?.trim() || undefined,
          fullName: fullNameFromParts(dto.firstName, dto.lastName),
          profileImage: dto.profileImage?.trim() || undefined,
          country: dto.registeredCountry?.trim() || undefined,
        },
      });
      const addr1 = dto.registeredAddressLine1?.trim();
      const rcity = dto.registeredCity?.trim();
      const rstate = dto.registeredState?.trim();
      const rpost = dto.registeredPostcode?.trim();
      const rcountry = dto.registeredCountry?.trim();
      const onboardingComplete =
        Boolean(addr1 && addr1.length >= 3) &&
        Boolean(rcity && rcity.length >= 2) &&
        Boolean(rstate && rstate.length >= 1) &&
        Boolean(rpost && rpost.length >= 2) &&
        Boolean(rcountry && rcountry.length >= 2);

      const client = await tx.client.create({
        data: {
          name: clientName,
          slug,
          ownerId: owner.id,
          industry: dto.industry?.trim() || null,
          companySize: dto.companySize?.trim() || null,
          registeredAddressLine1: addr1 || null,
          registeredCity: rcity || null,
          registeredState: rstate || null,
          registeredPostcode: rpost || null,
          registeredCountry: rcountry || null,
          companyPhone: dto.companyPhone?.trim() || null,
          tradingName: dto.tradingName?.trim() || null,
          onboardingCompletedAt: onboardingComplete ? now : null,
        },
      });
      await tx.user.update({
        where: { id: owner.id },
        data: { clientId: client.id },
      });
      await tx.subscription.create({
        data: {
          clientId: client.id,
          planId: plan.id,
          billingCycle: 'MONTHLY',
          licensedSeats: Math.max(1, dto.licensedSeats ?? 1),
          status: subStatus,
          startDate: now,
          endDate: periodEnd,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
        },
      });
      return tx.user.findUniqueOrThrow({
        where: { id: owner.id },
        include: {
          client: {
            include: {
              subscription: {
                include: {
                  plan: { select: { id: true, code: true, name: true } },
                },
              },
            },
          },
        },
      });
    });

    const tokens = await this.issueTokens(user);
    const welcomePayload = {
      to: email,
      subject: 'Welcome to Portal360',
      template: 'welcome' as const,
      payload: { email, clientName },
      clientId: user.client?.id ?? undefined,
    };
    if (this.emailQueue) {
      await this.emailQueue.add('welcome', welcomePayload);
    } else {
      await this.emailService.sendTemplateEmail(welcomePayload);
    }
    return {
      user: this.toPublicUser(user),
      client: user.client
        ? {
            id: user.client.id,
            name: user.client.name,
            slug: user.client.slug,
          }
        : null,
      subscription: user.client?.subscription
        ? {
            id: user.client.subscription.id,
            status: user.client.subscription.status,
            plan: user.client.subscription.plan,
          }
        : null,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      return { requested: true };
    }

    const rawToken = randomBytes(32).toString('hex');
    const tokenHash = this.hashToken(rawToken);
    const key = `${REDIS_KEY_PW_RESET}:${tokenHash}`;
    await this.redis.setex(key, RESET_TTL_SECONDS, user.id);

    const greetingName =
      user.fullName?.trim() ||
      fullNameFromParts(
        user.firstName ?? undefined,
        user.lastName ?? undefined,
      ) ||
      user.firstName?.trim() ||
      undefined;

    const forgotPayload = {
      to: email,
      subject: 'Reset your Portal360 password',
      template: 'forgot_password' as const,
      payload: {
        token: rawToken,
        expiresInMinutes: RESET_TTL_SECONDS / 60,
        name: greetingName,
      },
      clientId: user.clientId ?? undefined,
    };
    // NOTE: We intentionally bypass `this.emailQueue` for password resets even
    // when BullMQ is configured. The forgot-password worker historically
    // produced two different email templates in production — the old
    // (pre-deploy) worker would pick a fresh job off the queue and render it
    // with whichever code that worker booted with, including a stale
    // `localhost` reset URL captured at boot. Sending synchronously here
    // guarantees: (a) the user always sees the latest template, (b) the URL
    // is resolved by the live web process (which we know is on the new
    // build), and (c) there is no chance an old worker drains a queued reset
    // job and produces a wrong link. Performance is fine — SendGrid responds
    // in <200ms and we already swallow logging downstream.
    try {
      await this.emailService.sendTemplateEmail(forgotPayload);
    } catch (err) {
      // We still log but never throw — the API contract is "always
      // {requested:true}" to avoid leaking which emails exist.
      this.logger.error(
        `forgot password email send failed for ${email}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    return { requested: true };
  }

  async resetPassword(dto: ResetPasswordDto) {
    const tokenHash = this.hashToken(dto.token);
    const key = `${REDIS_KEY_PW_RESET}:${tokenHash}`;
    const userId = await this.redis.get(key);
    if (!userId) {
      throw new BadRequestException('Invalid or expired reset token');
    }

    const before = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, clientId: true, memberKind: true },
    });
    if (!before) {
      throw new BadRequestException('Invalid or expired reset token');
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 12);
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash,
        passwordChangedAt: new Date(),
        mustChangePassword: false,
      },
    });
    await this.syncCrmContactPortalPasswordFromUser(before, passwordHash);
    await this.redis.del(key);
    await this.revokeAllRefreshSessions(userId);
    return { reset: true };
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException('User not found');
    }
    const valid = await bcrypt.compare(dto.currentPassword, user.passwordHash);
    if (!valid) {
      throw new BadRequestException('Current password is incorrect');
    }
    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException('New password must be different');
    }
    const passwordHash = await bcrypt.hash(dto.newPassword, 12);
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash,
        passwordChangedAt: new Date(),
        mustChangePassword: false,
      },
    });
    await this.syncCrmContactPortalPasswordFromUser(user, passwordHash);
    await this.revokeAllRefreshSessions(userId);
    return { changed: true };
  }

  private async syncCrmContactPortalPasswordFromUser(
    user: {
      email: string;
      clientId: string | null;
      memberKind: TenantMemberKind | null;
    },
    passwordHash: string,
  ): Promise<void> {
    if (user.memberKind !== TenantMemberKind.CLIENT_PORTAL || !user.clientId) {
      return;
    }
    const links = await this.prisma.crmContactV2.findMany({
      where: {
        clientId: user.clientId,
        hasPortalAccess: true,
        email: { equals: user.email, mode: 'insensitive' },
      },
      select: { id: true },
    });
    for (const row of links) {
      await this.prisma.crmContactV2.update({
        where: { id: row.id },
        data: { portalPassword: passwordHash },
      });
    }
  }

  async sendOtp(dto: SendOtpDto) {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || !user.isActive) {
      return { sent: true };
    }
    const code = `${randomInt(100000, 1000000)}`;
    const codeHash = this.hashToken(code);
    const otpKey = `${REDIS_KEY_OTP}:${email}`;
    const attemptsKey = `${REDIS_KEY_OTP_ATTEMPTS}:${email}`;
    await this.redis.setex(otpKey, OTP_TTL_SECONDS, codeHash);
    await this.redis.setex(attemptsKey, OTP_TTL_SECONDS, '0');
    const otpPayload = {
      to: email,
      subject: 'Your Portal360 login code',
      template: 'auth_otp' as const,
      payload: { code, expiresInMinutes: OTP_TTL_SECONDS / 60 },
      clientId: user.clientId ?? undefined,
    };
    if (this.emailQueue) {
      await this.emailQueue.add('auth_otp', otpPayload);
    } else {
      await this.emailService.sendTemplateEmail(otpPayload);
    }
    return { sent: true };
  }

  async verifyOtp(dto: VerifyOtpDto) {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Invalid OTP login request');
    }

    const otpKey = `${REDIS_KEY_OTP}:${email}`;
    const attemptsKey = `${REDIS_KEY_OTP_ATTEMPTS}:${email}`;
    const storedHash = await this.redis.get(otpKey);
    if (!storedHash) {
      throw new BadRequestException('OTP expired or not requested');
    }

    const attemptsRaw = await this.redis.get(attemptsKey);
    const attempts = Number(attemptsRaw ?? '0');
    if (attempts >= OTP_MAX_ATTEMPTS) {
      throw new ForbiddenException('OTP attempts exceeded');
    }

    if (storedHash !== this.hashToken(dto.code)) {
      await this.redis.setex(
        attemptsKey,
        OTP_TTL_SECONDS,
        String(attempts + 1),
      );
      throw new BadRequestException('Invalid OTP');
    }

    await this.redis.del(otpKey, attemptsKey);
    const tokens = await this.issueTokens(user);
    return {
      user: this.toPublicUser(user),
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  }

  /** Send OTP to email for **new** tenant signup (email must not already be registered). */
  async sendSignupOtp(dto: SendOtpDto) {
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new ConflictException('This email is already registered. Sign in instead.');
    }
    const code = `${randomInt(100000, 1000000)}`;
    const codeHash = this.hashToken(code);
    const otpKey = `${REDIS_SIGNUP_OTP}:${email}`;
    const attemptsKey = `${REDIS_SIGNUP_OTP_ATTEMPTS}:${email}`;
    await this.redis.setex(otpKey, OTP_TTL_SECONDS, codeHash);
    await this.redis.setex(attemptsKey, OTP_TTL_SECONDS, '0');
    const otpPayload = {
      to: email,
      subject: 'Your Portal360 verification code',
      template: 'auth_otp' as const,
      payload: { code, expiresInMinutes: OTP_TTL_SECONDS / 60 },
    };
    if (this.emailQueue) {
      await this.emailQueue.add('auth_otp', otpPayload);
    } else {
      await this.emailService.sendTemplateEmail(otpPayload);
      this.logger.log(
        'Signup OTP email queued via EmailService (Bull email queue not configured)',
      );
    }
    return {
      sent: true,
      emailDeliveryConfigured: this.emailService.isDeliveryConfigured(),
    };
  }

  /** Verify signup OTP and mark email verified in Redis (required before register when enforced). */
  async verifySignupOtp(dto: VerifyOtpDto) {
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new ConflictException('This email is already registered.');
    }
    const otpKey = `${REDIS_SIGNUP_OTP}:${email}`;
    const attemptsKey = `${REDIS_SIGNUP_OTP_ATTEMPTS}:${email}`;
    const storedHash = await this.redis.get(otpKey);
    if (!storedHash) {
      throw new BadRequestException('Code expired or not sent — request a new code.');
    }
    const attemptsRaw = await this.redis.get(attemptsKey);
    const attempts = Number(attemptsRaw ?? '0');
    if (attempts >= OTP_MAX_ATTEMPTS) {
      throw new ForbiddenException('Too many attempts — request a new code.');
    }
    if (storedHash !== this.hashToken(dto.code)) {
      await this.redis.setex(
        attemptsKey,
        OTP_TTL_SECONDS,
        String(attempts + 1),
      );
      throw new BadRequestException('Invalid verification code');
    }
    await this.redis.del(otpKey, attemptsKey);
    await this.redis.setex(
      `${REDIS_SIGNUP_VERIFIED}:${email}`,
      OTP_TTL_SECONDS * 3,
      '1',
    );
    return { verified: true };
  }

  private async registerWithInvite(dto: RegisterDto) {
    const email = dto.email.trim().toLowerCase();
    const invite = await this.prisma.teamInvite.findUnique({
      where: { token: dto.inviteToken! },
    });
    if (!invite || invite.email !== email || invite.expiresAt <= new Date()) {
      throw new BadRequestException('Invalid or expired invite for this email');
    }

    await this.planLimits.assertCanCreateUser(invite.clientId);

    const passwordHash = await bcrypt.hash(dto.password, 12);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.create({
        data: {
          email,
          passwordHash,
          passwordChangedAt: new Date(),
          mustChangePassword: false,
          role: UserRole.CLIENT,
          memberKind: invite.memberKind,
          clientId: invite.clientId,
          firstName: dto.firstName?.trim() || undefined,
          lastName: dto.lastName?.trim() || undefined,
          fullName: fullNameFromParts(dto.firstName, dto.lastName),
          profileImage: dto.profileImage?.trim() || undefined,
          country: dto.registeredCountry?.trim() || undefined,
        },
      });
      await tx.teamInvite.delete({ where: { id: invite.id } });
    });

    const user = await this.prisma.user.findUniqueOrThrow({ where: { email } });
    const tokens = await this.issueTokens(user);
    return {
      user: this.toPublicUser(user),
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  }

  async login(dto: LoginDto) {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user?.isActive) {
      throw new UnauthorizedException('Invalid email or password');
    }
    const valid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    // ── Unified MFA check — all methods go through mfaRequired flow ─────────
    // Sync mfaTotpEnabled from TwoFactorSecret for backwards compat
    const tf = await this.prisma.twoFactorSecret.findUnique({ where: { userId: user.id } });
    if (tf?.isEnabled && !user.mfaTotpEnabled) {
      // Auto-sync: TOTP was enabled via old flow, mark new flag
      await this.prisma.user.update({ where: { id: user.id }, data: { mfaTotpEnabled: true, mfaEnabled: true } });
      user.mfaTotpEnabled = true;
      user.mfaEnabled = true;
    }

    const hasMfa = user.mfaEmailEnabled || user.mfaSmsEnabled || user.mfaTotpEnabled;
    const passkeyCount = await this.prisma.passkey.count({ where: { userId: user.id } });
    if (hasMfa || passkeyCount > 0) {
      const availableMethods: string[] = [];
      if (user.mfaEmailEnabled) availableMethods.push('email');
      if (user.mfaSmsEnabled) availableMethods.push('sms');
      if (user.mfaTotpEnabled) availableMethods.push('totp');
      if (passkeyCount > 0) availableMethods.push('passkey');

      const accessSecret = this.config.getOrThrow<string>('jwt.accessSecret');
      const mfaToken = await this.jwt.signAsync(
        { sub: user.id, purpose: 'mfa_challenge' },
        { secret: accessSecret, expiresIn: '10m' },
      );
      await this.redis.setex(`${REDIS_KEY_MFA_CHALLENGE}:${mfaToken}`, 600, user.id);
      return {
        mfaRequired: true as const,
        mfaToken,
        availableMethods,
        expiresInSec: 600,
      };
    }

    const tokens = await this.issueTokens(user);
    return {
      user: this.toPublicUser(user),
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  }

  async completeLoginWithTwoFactor(dto: Login2faDto) {
    const accessSecret = this.config.getOrThrow<string>('jwt.accessSecret');
    let payload: { sub: string; purpose?: string };
    try {
      payload = await this.jwt.verifyAsync<{ sub: string; purpose?: string }>(
        dto.twoFactorToken,
        {
          secret: accessSecret,
        },
      );
    } catch {
      throw new UnauthorizedException(
        'Invalid or expired two-factor token; login again with email and password',
      );
    }
    if (payload.purpose !== '2fa_pending') {
      throw new UnauthorizedException('Invalid two-factor token');
    }
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
    });
    if (!user?.isActive) {
      throw new UnauthorizedException('User not found');
    }
    const tf = await this.prisma.twoFactorSecret.findUnique({
      where: { userId: user.id },
    });
    if (!tf?.isEnabled) {
      throw new BadRequestException(
        'Two-factor authentication is no longer enabled; start over with email and password',
      );
    }
    const ok = speakeasy.totp.verify({
      token: dto.totpCode,
      secret: tf.secret,
      encoding: 'base32',
    });
    if (!ok) {
      throw new ForbiddenException('Invalid 2FA code');
    }
    const tokens = await this.issueTokens(user);
    return {
      user: this.toPublicUser(user),
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  }

  async googleLogin(dto: GoogleLoginDto) {
    if (!this.isGoogleAuthEnabled()) {
      return { message: 'Google authentication is temporarily disabled' };
    }
    const idToken = dto.idToken?.trim();
    if (!idToken) {
      throw new BadRequestException('Google ID token is required');
    }
    const clientId =
      this.config.get<string>('auth.googleClientId') ??
      process.env.GOOGLE_CLIENT_ID;
    if (!clientId) {
      throw new BadRequestException('Google OAuth is not configured');
    }
    const ticket = await this.googleClient.verifyIdToken({
      idToken,
      audience: clientId,
    });
    const payload = ticket.getPayload();
    const email = payload?.email?.trim().toLowerCase();
    if (!email) throw new BadRequestException('Google email missing in token');
    const googlePicture =
      typeof payload?.picture === 'string' && payload.picture.trim()
        ? payload.picture.trim()
        : undefined;
    const googleFirstName =
      typeof payload?.given_name === 'string' && payload.given_name.trim()
        ? payload.given_name.trim()
        : undefined;
    const googleLastName =
      typeof payload?.family_name === 'string' && payload.family_name.trim()
        ? payload.family_name.trim()
        : undefined;
    const googleFullName =
      typeof payload?.name === 'string' && payload.name.trim()
        ? payload.name.trim()
        : fullNameFromParts(googleFirstName, googleLastName);

    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      const linked = normalizeSignupAuthProvider(existing.signupAuthProvider);
      if (linked && linked !== SIGNUP_AUTH_PROVIDER.GOOGLE) {
        throw new ConflictException(
          linked === SIGNUP_AUTH_PROVIDER.XERO
            ? 'This email is already linked to Xero sign-in. Use Continue with Xero.'
            : 'This email is already registered. Sign in with your email and password.',
        );
      }
      const updateData: Partial<User> = {};
      if (!existing.signupAuthProvider) {
        updateData.signupAuthProvider = SIGNUP_AUTH_PROVIDER.GOOGLE;
      }
      if (googlePicture && existing.profileImage !== googlePicture) {
        updateData.profileImage = googlePicture;
      }
      if (googleFirstName && !existing.firstName?.trim()) {
        updateData.firstName = googleFirstName;
      }
      if (googleLastName && !existing.lastName?.trim()) {
        updateData.lastName = googleLastName;
      }
      if (googleFullName && !existing.fullName?.trim()) {
        updateData.fullName = googleFullName;
      }
      const hydratedUser =
        Object.keys(updateData).length > 0
          ? await this.prisma.user.update({
              where: { id: existing.id },
              data: updateData,
            })
          : existing;
      const tokens = await this.issueTokens(hydratedUser);
      return {
        user: this.toPublicUser(hydratedUser),
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
      };
    }
    if (!dto.clientName?.trim() || !dto.planId?.trim()) {
      throw new BadRequestException(
        'clientName and planId required for first-time Google login',
      );
    }
    const generatedPassword = randomBytes(24).toString('hex');
    return this.register(
      {
        email,
        password: generatedPassword,
        clientName: dto.clientName,
        planId: dto.planId,
        firstName: googleFirstName,
        lastName: googleLastName,
        profileImage: googlePicture,
      },
      {
        skipEmailVerification: true,
        signupAuthProvider: SIGNUP_AUTH_PROVIDER.GOOGLE,
      },
    );
  }

  async loginOrRegisterWithXeroIdentity(opts: {
    email: string;
    firstName?: string;
    lastName?: string;
    fullName?: string;
    planId?: string;
    clientName?: string;
  }): Promise<
    | {
        kind: 'session';
        accessToken: string;
        refreshToken?: string;
        user: ReturnType<AuthService['toPublicUser']>;
        isNewUser: boolean;
        clientId: string | null;
        userId: string;
      }
    | { kind: 'signup_required'; email: string }
    | {
        kind: 'account_exists_other';
        provider: SignupAuthProvider;
        email: string;
      }
  > {
    if (!this.isXeroAuthEnabled()) {
      throw new ServiceUnavailableException(
        'Sign in with Xero is temporarily disabled',
      );
    }
    const email = opts.email.trim().toLowerCase();
    const xeroFirstName = opts.firstName?.trim() || undefined;
    const xeroLastName = opts.lastName?.trim() || undefined;
    const xeroFullName =
      opts.fullName?.trim() || fullNameFromParts(xeroFirstName, xeroLastName);

    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      let linked = normalizeSignupAuthProvider(existing.signupAuthProvider);
      if (
        !linked &&
        existing.profileImage?.includes('googleusercontent.com')
      ) {
        linked = SIGNUP_AUTH_PROVIDER.GOOGLE;
      }
      if (linked && linked !== SIGNUP_AUTH_PROVIDER.XERO) {
        return {
          kind: 'account_exists_other',
          provider: linked,
          email,
        };
      }
      const updateData: Partial<User> = {};
      if (!existing.signupAuthProvider) {
        updateData.signupAuthProvider = SIGNUP_AUTH_PROVIDER.XERO;
      }
      if (xeroFirstName && !existing.firstName?.trim()) {
        updateData.firstName = xeroFirstName;
      }
      if (xeroLastName && !existing.lastName?.trim()) {
        updateData.lastName = xeroLastName;
      }
      if (xeroFullName && !existing.fullName?.trim()) {
        updateData.fullName = xeroFullName;
      }
      const hydratedUser =
        Object.keys(updateData).length > 0
          ? await this.prisma.user.update({
              where: { id: existing.id },
              data: updateData,
            })
          : existing;
      const tokens = await this.issueTokens(hydratedUser);
      return {
        kind: 'session',
        user: this.toPublicUser(hydratedUser),
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        isNewUser: false,
        clientId: hydratedUser.clientId,
        userId: hydratedUser.id,
      };
    }

    const planId = opts.planId?.trim();
    const clientName = opts.clientName?.trim();
    if (!planId || !clientName) {
      return { kind: 'signup_required', email };
    }

    const generatedPassword = randomBytes(24).toString('hex');
    const registered = await this.register(
      {
        email,
        password: generatedPassword,
        clientName,
        planId,
        firstName: xeroFirstName,
        lastName: xeroLastName,
      },
      {
        skipEmailVerification: true,
        signupAuthProvider: SIGNUP_AUTH_PROVIDER.XERO,
      },
    );
    const registeredUser = registered.user as ReturnType<
      AuthService['toPublicUser']
    >;
    return {
      kind: 'session',
      user: registeredUser,
      accessToken: registered.accessToken as string,
      refreshToken: registered.refreshToken as string | undefined,
      isNewUser: true,
      clientId: registeredUser.clientId,
      userId: registeredUser.id,
    };
  }

  async enableTwoFactor(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('User not found');
    const secretData = speakeasy.generateSecret({
      name: `Portal360 (${user.email})`,
      issuer: 'Portal360',
    });
    const secret = secretData.base32;
    const otpAuthUrl = secretData.otpauth_url ?? '';
    await this.prisma.twoFactorSecret.upsert({
      where: { userId },
      create: { userId, secret, isEnabled: false },
      update: { secret, isEnabled: false, verifiedAt: null },
    });
    return { secret, otpAuthUrl };
  }

  async verifyTwoFactor(userId: string, dto: TwoFactorCodeDto) {
    const tf = await this.prisma.twoFactorSecret.findUnique({
      where: { userId },
    });
    if (!tf) throw new BadRequestException('2FA is not initialized');
    const ok = speakeasy.totp.verify({
      token: dto.code,
      secret: tf.secret,
      encoding: 'base32',
    });
    if (!ok) throw new BadRequestException('Invalid authenticator code');
    await this.prisma.twoFactorSecret.update({
      where: { userId },
      data: { isEnabled: true, verifiedAt: new Date() },
    });
    return { enabled: true };
  }

  async disableTwoFactor(userId: string, dto: TwoFactorCodeDto) {
    const tf = await this.prisma.twoFactorSecret.findUnique({
      where: { userId },
    });
    if (!tf || !tf.isEnabled)
      throw new BadRequestException('2FA is not enabled');
    const ok = speakeasy.totp.verify({
      token: dto.code,
      secret: tf.secret,
      encoding: 'base32',
    });
    if (!ok) throw new BadRequestException('Invalid authenticator code');
    await this.prisma.twoFactorSecret.update({
      where: { userId },
      data: { isEnabled: false },
    });
    return { enabled: false };
  }

  // ─── MFA: Email ────────────────────────────────────────────────────────────

  async mfaSendEmailCode(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('User not found');

    const code = `${randomInt(100000, 1000000)}`;
    const codeHash = this.hashToken(code);
    await this.redis.setex(`${REDIS_KEY_MFA_OTP}:email:${userId}`, OTP_TTL_SECONDS, codeHash);
    await this.redis.setex(`${REDIS_KEY_MFA_OTP_ATTEMPTS}:email:${userId}`, OTP_TTL_SECONDS, '0');
    await this.emailService.sendOTPEmail(user.email, code, user.clientId ?? undefined);
    return { sent: true, email: user.email };
  }

  async mfaVerifyEmailCode(userId: string, dto: MfaVerifyEmailDto) {
    const otpKey = `${REDIS_KEY_MFA_OTP}:email:${userId}`;
    const attemptsKey = `${REDIS_KEY_MFA_OTP_ATTEMPTS}:email:${userId}`;

    const storedHash = await this.redis.get(otpKey);
    if (!storedHash) throw new BadRequestException('Code expired or not sent — request a new code');

    const attempts = Number((await this.redis.get(attemptsKey)) ?? '0');
    if (attempts >= OTP_MAX_ATTEMPTS) throw new ForbiddenException('Too many attempts — request a new code');

    if (storedHash !== this.hashToken(dto.code)) {
      await this.redis.setex(attemptsKey, OTP_TTL_SECONDS, String(attempts + 1));
      throw new BadRequestException('Invalid code');
    }

    await this.redis.del(otpKey, attemptsKey);
    await this.prisma.user.update({
      where: { id: userId },
      data: { mfaEmailEnabled: true, mfaEnabled: true },
    });
    return { enabled: true, method: 'email' };
  }

  async mfaDisableEmail(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { mfaSmsEnabled: true },
    });
    if (!user) throw new UnauthorizedException('User not found');
    await this.prisma.user.update({
      where: { id: userId },
      data: { mfaEmailEnabled: false, mfaEnabled: user.mfaSmsEnabled },
    });
    return { enabled: false, method: 'email' };
  }

  // ─── MFA: SMS (Twilio) ──────────────────────────────────────────────────────

  async mfaSendSmsCode(userId: string, dto: MfaSendSmsDto) {
    const phone = dto.phone.trim();

    // Restrict to Australian numbers only (+61)
    if (!phone.startsWith('+61')) {
      throw new BadRequestException(
        'Only Australian mobile numbers (+61) are supported for SMS authentication.',
      );
    }

    const code = `${randomInt(100000, 1000000)}`;
    const codeHash = this.hashToken(code);
    await this.redis.setex(`${REDIS_KEY_MFA_OTP}:sms:${userId}`, OTP_TTL_SECONDS, codeHash);
    await this.redis.setex(`${REDIS_KEY_MFA_OTP_ATTEMPTS}:sms:${userId}`, OTP_TTL_SECONDS, '0');
    await this.redis.setex(`${REDIS_KEY_MFA_OTP}:sms-phone:${userId}`, OTP_TTL_SECONDS, phone);
    await this.sms.sendSms(phone, `Your Portal360 verification code: ${code}. Expires in ${OTP_TTL_SECONDS / 60} minutes.`);
    return { sent: true };
  }

  async mfaVerifySmsCode(userId: string, dto: MfaVerifySmsDto) {
    const phone = dto.phone.trim();
    const otpKey = `${REDIS_KEY_MFA_OTP}:sms:${userId}`;
    const attemptsKey = `${REDIS_KEY_MFA_OTP_ATTEMPTS}:sms:${userId}`;
    const phoneKey = `${REDIS_KEY_MFA_OTP}:sms-phone:${userId}`;

    const storedHash = await this.redis.get(otpKey);
    if (!storedHash) throw new BadRequestException('Code expired or not sent — request a new code');

    const storedPhone = await this.redis.get(phoneKey);
    if (!storedPhone || storedPhone !== phone) throw new BadRequestException('Phone number does not match');

    const attempts = Number((await this.redis.get(attemptsKey)) ?? '0');
    if (attempts >= OTP_MAX_ATTEMPTS) throw new ForbiddenException('Too many attempts — request a new code');

    if (storedHash !== this.hashToken(dto.code)) {
      await this.redis.setex(attemptsKey, OTP_TTL_SECONDS, String(attempts + 1));
      throw new BadRequestException('Invalid code');
    }

    await this.redis.del(otpKey, attemptsKey, phoneKey);
    await this.prisma.user.update({
      where: { id: userId },
      data: { mfaSmsEnabled: true, mfaEnabled: true, mfaPhone: phone },
    });
    return { enabled: true, method: 'sms', phone };
  }

  async mfaDisableSms(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { mfaEmailEnabled: true },
    });
    if (!user) throw new UnauthorizedException('User not found');
    await this.prisma.user.update({
      where: { id: userId },
      data: { mfaSmsEnabled: false, mfaPhone: null, mfaEnabled: user.mfaEmailEnabled },
    });
    return { enabled: false, method: 'sms' };
  }

  // ─── MFA: Disable all ──────────────────────────────────────────────────────

  async mfaDisable(userId: string) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { mfaEnabled: false, mfaMethod: null, mfaPhone: null, mfaEmailEnabled: false, mfaSmsEnabled: false, mfaTotpEnabled: false },
    });
    await this.prisma.twoFactorSecret.updateMany({ where: { userId }, data: { isEnabled: false } });
    return { enabled: false };
  }

  // ─── MFA: Status ───────────────────────────────────────────────────────────

  async mfaStatus(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { mfaEmailEnabled: true, mfaSmsEnabled: true, mfaTotpEnabled: true, mfaPhone: true },
    });
    if (!user) throw new UnauthorizedException('User not found');

    // Sync mfaTotpEnabled from TwoFactorSecret for backwards compat
    let totpEnabled = user.mfaTotpEnabled;
    if (!totpEnabled) {
      const tf = await this.prisma.twoFactorSecret.findUnique({ where: { userId }, select: { isEnabled: true } });
      if (tf?.isEnabled) {
        totpEnabled = true;
        await this.prisma.user.update({ where: { id: userId }, data: { mfaTotpEnabled: true, mfaEnabled: true } });
      }
    }

    const passkeyCount = await this.prisma.passkey.count({ where: { userId } });
    return {
      emailEnabled: user.mfaEmailEnabled,
      smsEnabled: user.mfaSmsEnabled,
      totpEnabled,
      passkeysEnabled: passkeyCount > 0,
      passkeyCount,
      phone: user.mfaPhone ? `***${user.mfaPhone.slice(-4)}` : null,
    };
  }

  // ─── MFA Login Challenge ───────────────────────────────────────────────────

  async mfaChallengeSend(dto: MfaChallengeSendDto) {
    const userId = await this.resolveMfaChallengeToken(dto.mfaToken);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, mfaEmailEnabled: true, mfaSmsEnabled: true, mfaPhone: true, clientId: true },
    });
    if (!user) throw new UnauthorizedException('User not found');

    if (dto.method === 'email') {
      if (!user.mfaEmailEnabled) throw new BadRequestException('Email MFA is not enabled for this account');
      const code = `${randomInt(100000, 1000000)}`;
      await this.redis.setex(`${REDIS_KEY_MFA_OTP}:login-email:${userId}`, OTP_TTL_SECONDS, this.hashToken(code));
      await this.redis.setex(`${REDIS_KEY_MFA_OTP_ATTEMPTS}:login-email:${userId}`, OTP_TTL_SECONDS, '0');
      await this.emailService.sendOTPEmail(user.email, code, user.clientId ?? undefined);
      return { sent: true, method: 'email', hint: user.email.replace(/(.{2}).+(@.+)/, '$1***$2') };
    }

    if (dto.method === 'sms') {
      if (!user.mfaSmsEnabled || !user.mfaPhone) throw new BadRequestException('SMS MFA is not enabled for this account');
      const code = `${randomInt(100000, 1000000)}`;
      await this.redis.setex(`${REDIS_KEY_MFA_OTP}:login-sms:${userId}`, OTP_TTL_SECONDS, this.hashToken(code));
      await this.redis.setex(`${REDIS_KEY_MFA_OTP_ATTEMPTS}:login-sms:${userId}`, OTP_TTL_SECONDS, '0');
      await this.sms.sendSms(user.mfaPhone, `Your Portal360 login code: ${code}. Expires in ${OTP_TTL_SECONDS / 60} minutes.`);
      return { sent: true, method: 'sms', hint: `***${user.mfaPhone.slice(-4)}` };
    }

    throw new BadRequestException('Invalid method');
  }

  async mfaChallengeVerify(dto: MfaChallengeVerifyDto) {
    const userId = await this.resolveMfaChallengeToken(dto.mfaToken);

    // ── TOTP verify (no OTP stored in Redis — uses speakeasy live check) ──────
    if (dto.method === 'totp') {
      const tf = await this.prisma.twoFactorSecret.findUnique({ where: { userId } });
      if (!tf?.isEnabled) throw new BadRequestException('TOTP MFA is not enabled for this account');
      const ok = speakeasy.totp.verify({ token: dto.code, secret: tf.secret, encoding: 'base32', window: 1 });
      if (!ok) throw new BadRequestException('Invalid authenticator code');
      await this.redis.del(`${REDIS_KEY_MFA_CHALLENGE}:${dto.mfaToken}`);
      const user = await this.prisma.user.findUnique({ where: { id: userId } });
      if (!user?.isActive) throw new UnauthorizedException('User not found');
      const tokens = await this.issueTokens(user);
      return { user: this.toPublicUser(user), accessToken: tokens.accessToken, refreshToken: tokens.refreshToken };
    }

    const redisKey = dto.method === 'email'
      ? `${REDIS_KEY_MFA_OTP}:login-email:${userId}`
      : `${REDIS_KEY_MFA_OTP}:login-sms:${userId}`;
    const attemptsKey = dto.method === 'email'
      ? `${REDIS_KEY_MFA_OTP_ATTEMPTS}:login-email:${userId}`
      : `${REDIS_KEY_MFA_OTP_ATTEMPTS}:login-sms:${userId}`;

    const storedHash = await this.redis.get(redisKey);
    if (!storedHash) throw new BadRequestException('Code expired or not sent — request a new code');

    const attempts = Number((await this.redis.get(attemptsKey)) ?? '0');
    if (attempts >= OTP_MAX_ATTEMPTS) throw new ForbiddenException('Too many attempts — request a new code');

    if (storedHash !== this.hashToken(dto.code)) {
      await this.redis.setex(attemptsKey, OTP_TTL_SECONDS, String(attempts + 1));
      throw new BadRequestException('Invalid code');
    }

    await this.redis.del(redisKey, attemptsKey, `${REDIS_KEY_MFA_CHALLENGE}:${dto.mfaToken}`);
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.isActive) throw new UnauthorizedException('User not found');
    const tokens = await this.issueTokens(user);
    return { user: this.toPublicUser(user), accessToken: tokens.accessToken, refreshToken: tokens.refreshToken };
  }

  // ─── MFA: TOTP (Google Authenticator) ─────────────────────────────────────
  // Note: enableTwoFactor / verifyTwoFactor / disableTwoFactor already exist above
  // These just sync the mfaTotpEnabled flag on User

  async mfaEnableTotp(userId: string, dto: TwoFactorCodeDto) {
    const tf = await this.prisma.twoFactorSecret.findUnique({ where: { userId } });
    if (!tf) throw new BadRequestException('TOTP is not initialized — call POST /auth/2fa/enable first');
    const ok = speakeasy.totp.verify({ token: dto.code, secret: tf.secret, encoding: 'base32' });
    if (!ok) throw new BadRequestException('Invalid authenticator code');
    await this.prisma.twoFactorSecret.update({ where: { userId }, data: { isEnabled: true, verifiedAt: new Date() } });
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { mfaSmsEnabled: true, mfaEmailEnabled: true } });
    await this.prisma.user.update({
      where: { id: userId },
      data: { mfaTotpEnabled: true, mfaEnabled: true },
    });
    return { enabled: true, method: 'totp' };
  }

  async mfaDisableTotp(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { mfaEmailEnabled: true, mfaSmsEnabled: true },
    });
    if (!user) throw new UnauthorizedException('User not found');
    await this.prisma.twoFactorSecret.updateMany({ where: { userId }, data: { isEnabled: false } });
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        mfaTotpEnabled: false,
        mfaEnabled: user.mfaEmailEnabled || user.mfaSmsEnabled,
      },
    });
    return { enabled: false, method: 'totp' };
  }

  // ─── Passkeys (WebAuthn) ───────────────────────────────────────────────────

  private get rpId(): string {
    const origin = this.config.get<string>('auth.appPublicUrl') ?? 'http://localhost:3000';
    try {
      const hostname = new URL(origin).hostname;
      return hostname;
    } catch {
      return 'localhost';
    }
  }

  private get rpOrigin(): string {
    return (this.config.get<string>('auth.appPublicUrl') ?? 'http://localhost:3000').replace(/\/$/, '');
  }

  private get rpOrigins(): string[] {
    const primary = this.rpOrigin;
    const origins = new Set([primary]);
    if (primary.includes('localhost')) {
      origins.add(primary.replace('localhost', '127.0.0.1'));
    } else if (primary.includes('127.0.0.1')) {
      origins.add(primary.replace('127.0.0.1', 'localhost'));
    }
    return [...origins];
  }

  async passkeyRegisterOptions(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { passkeys: { select: { credentialId: true, transports: true } } },
    });
    if (!user) throw new UnauthorizedException('User not found');

    const options = await generateRegistrationOptions({
      rpName: 'Portal360',
      rpID: this.rpId,
      userID: Buffer.from(userId),
      userName: user.email,
      userDisplayName: user.fullName ?? user.email,
      attestationType: 'none',
      excludeCredentials: user.passkeys.map((pk) => ({
        id: pk.credentialId,
        transports: (pk.transports as AuthenticatorTransportFuture[] | null) ?? undefined,
      })),
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'discouraged' },
    });

    await this.redis.setex(`${REDIS_KEY_PASSKEY_REG}:${userId}`, PASSKEY_CHALLENGE_TTL, options.challenge);
    return options;
  }

  async passkeyRegisterVerify(userId: string, dto: PasskeyRegisterVerifyDto) {
    const expectedChallenge = await this.redis.get(`${REDIS_KEY_PASSKEY_REG}:${userId}`);
    if (!expectedChallenge) throw new BadRequestException('Registration challenge expired — start again');

    let verification: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
    try {
      verification = await verifyRegistrationResponse({
        response: dto.credential as unknown as Parameters<typeof verifyRegistrationResponse>[0]['response'],
        expectedChallenge,
        expectedOrigin: this.rpOrigins,
        expectedRPID: this.rpId,
        requireUserVerification: false,
      });
    } catch (e) {
      throw new BadRequestException(`Passkey registration failed: ${(e as Error).message}`);
    }

    if (!verification.verified || !verification.registrationInfo) {
      throw new BadRequestException('Passkey registration could not be verified');
    }

    const { credential, credentialDeviceType } = verification.registrationInfo;
    await this.redis.del(`${REDIS_KEY_PASSKEY_REG}:${userId}`);

    await this.prisma.passkey.create({
      data: {
        userId,
        credentialId: credential.id,
        publicKey: Buffer.from(credential.publicKey).toString('base64url'),
        counter: BigInt(credential.counter),
        name: dto.name ?? 'My Passkey',
        transports: (credential.transports ?? []) as unknown as string[],
      },
    });

    // Mark passkeys as an available MFA method
    await this.prisma.user.update({ where: { id: userId }, data: { mfaEnabled: true } });
    return { registered: true, deviceType: credentialDeviceType };
  }

  async passkeyAuthOptions(mfaToken: string) {
    const userId = await this.resolveMfaChallengeToken(mfaToken);
    const passkeys = await this.prisma.passkey.findMany({
      where: { userId },
      select: { credentialId: true, transports: true },
    });
    if (!passkeys.length) throw new BadRequestException('No passkeys registered for this account');

    const options = await generateAuthenticationOptions({
      rpID: this.rpId,
      userVerification: 'discouraged',
      allowCredentials: passkeys.map((pk) => ({
        id: pk.credentialId,
        transports: (pk.transports as AuthenticatorTransportFuture[] | null) ?? undefined,
      })),
    });

    await this.redis.setex(`${REDIS_KEY_PASSKEY_AUTH}:${userId}`, PASSKEY_CHALLENGE_TTL, options.challenge);
    return options;
  }

  async passkeyAuthVerify(dto: PasskeyAuthVerifyDto) {
    const userId = await this.resolveMfaChallengeToken(dto.mfaToken);
    const expectedChallenge = await this.redis.get(`${REDIS_KEY_PASSKEY_AUTH}:${userId}`);
    if (!expectedChallenge) throw new BadRequestException('Authentication challenge expired — start again');

    const credId = (dto.credential as { id?: string }).id;
    if (!credId) throw new BadRequestException('Missing credential id');

    const passkey = await this.prisma.passkey.findUnique({ where: { credentialId: credId } });
    if (!passkey || passkey.userId !== userId) throw new UnauthorizedException('Passkey not found');

    let verification: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
    try {
      verification = await verifyAuthenticationResponse({
        response: dto.credential as unknown as Parameters<typeof verifyAuthenticationResponse>[0]['response'],
        expectedChallenge,
        expectedOrigin: this.rpOrigins,
        expectedRPID: this.rpId,
        requireUserVerification: false,
        credential: {
          id: passkey.credentialId,
          publicKey: Buffer.from(passkey.publicKey, 'base64url'),
          counter: Number(passkey.counter),
          transports: (passkey.transports as AuthenticatorTransportFuture[] | null) ?? undefined,
        },
      });
    } catch (e) {
      throw new BadRequestException(`Passkey authentication failed: ${(e as Error).message}`);
    }

    if (!verification.verified) throw new UnauthorizedException('Passkey verification failed');

    await this.redis.del(`${REDIS_KEY_PASSKEY_AUTH}:${userId}`, `${REDIS_KEY_MFA_CHALLENGE}:${dto.mfaToken}`);
    await this.prisma.passkey.update({
      where: { credentialId: credId },
      data: { counter: BigInt(verification.authenticationInfo.newCounter), lastUsedAt: new Date() },
    });

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.isActive) throw new UnauthorizedException('User not found');
    const tokens = await this.issueTokens(user);
    return { user: this.toPublicUser(user), accessToken: tokens.accessToken, refreshToken: tokens.refreshToken };
  }

  async passkeyList(userId: string) {
    const passkeys = await this.prisma.passkey.findMany({
      where: { userId },
      select: { id: true, name: true, createdAt: true, lastUsedAt: true },
      orderBy: { createdAt: 'desc' },
    });
    return { passkeys };
  }

  async passkeyDelete(userId: string, passkeyId: string) {
    const pk = await this.prisma.passkey.findUnique({ where: { id: passkeyId } });
    if (!pk || pk.userId !== userId) throw new BadRequestException('Passkey not found');
    await this.prisma.passkey.delete({ where: { id: passkeyId } });
    // If no passkeys left, clear mfaEnabled if no other methods active
    const remaining = await this.prisma.passkey.count({ where: { userId } });
    if (remaining === 0) {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { mfaEmailEnabled: true, mfaSmsEnabled: true, mfaTotpEnabled: true },
      });
      if (user && !user.mfaEmailEnabled && !user.mfaSmsEnabled && !user.mfaTotpEnabled) {
        await this.prisma.user.update({ where: { id: userId }, data: { mfaEnabled: false } });
      }
    }
    return { deleted: true };
  }

  private async resolveMfaChallengeToken(mfaToken: string): Promise<string> {
    const accessSecret = this.config.getOrThrow<string>('jwt.accessSecret');
    let payload: { sub: string; purpose?: string };
    try {
      payload = await this.jwt.verifyAsync<{ sub: string; purpose?: string }>(mfaToken, { secret: accessSecret });
    } catch {
      throw new UnauthorizedException('Invalid or expired MFA token — please sign in again');
    }
    if (payload.purpose !== 'mfa_challenge') throw new UnauthorizedException('Invalid MFA token');
    const stored = await this.redis.get(`${REDIS_KEY_MFA_CHALLENGE}:${mfaToken}`);
    if (!stored || stored !== payload.sub) throw new UnauthorizedException('MFA session expired — please sign in again');
    return payload.sub;
  }

  async refresh(dto: RefreshTokenDto) {
    let payload: RefreshTokenPayload;
    try {
      payload = await this.jwt.verifyAsync<RefreshTokenPayload>(
        dto.refreshToken,
        {
          secret: this.config.getOrThrow<string>('jwt.refreshSecret'),
        },
      );
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    if (payload.type !== 'refresh' || !payload.jti) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
    });
    if (!user?.isActive) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const rtKey = `${REDIS_KEY_RT}:${payload.jti}`;
    const storedUserId = await this.runAuthSessionStoreOperation(
      user.id,
      'refresh lookup',
      () => this.redis.get(rtKey),
    );
    if (!storedUserId || storedUserId !== user.id) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    await this.runAuthSessionStoreOperation(user.id, 'refresh revoke', async () => {
      await this.redis.del(rtKey);
      await this.redis.srem(`${REDIS_KEY_RT_USER}:${user.id}`, payload.jti);
    });

    const tokens = await this.issueTokens(user);
    return {
      user: this.toPublicUser(user),
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  }

  async logout(userId: string) {
    await this.revokeAllRefreshSessions(userId);
    return { loggedOut: true };
  }

  private async revokeAllRefreshSessions(userId: string): Promise<void> {
    const setKey = `${REDIS_KEY_RT_USER}:${userId}`;
    await this.runAuthSessionStoreOperation(userId, 'logout revoke', async () => {
      const jtis = await this.redis.smembers(setKey);
      const keys = jtis.map((jti) => `${REDIS_KEY_RT}:${jti}`);
      if (keys.length) {
        await this.redis.del(...keys);
      }
      await this.redis.del(setKey);
    });
  }

  private async issueTokens(user: User) {
    const accessPayload: JwtPayload = {
      sub: user.id,
      email: user.email,
      clientId: user.clientId,
      role: user.role,
      ...(user.role === UserRole.CLIENT
        ? { memberKind: user.memberKind ?? TenantMemberKind.STAFF }
        : {}),
    };
    const accessSecret = this.config.getOrThrow<string>('jwt.accessSecret');
    const refreshSecret = this.config.getOrThrow<string>('jwt.refreshSecret');
    // Keep users signed in for a longer default window unless env overrides it.
    const accessExpires =
      this.config.get<string>('jwt.accessExpiresIn') ?? '7d';
    const refreshExpires =
      this.config.get<string>('jwt.refreshExpiresIn') ?? '7d';
    const refreshTtl = parseDurationToSeconds(refreshExpires);

    const jti = randomUUID();
    const refreshBody: RefreshTokenPayload = {
      sub: user.id,
      type: 'refresh',
      jti,
    };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync(accessPayload, {
        secret: accessSecret,
        expiresIn: accessExpires as any,
      }),
      this.jwt.signAsync(refreshBody, {
        secret: refreshSecret,
        expiresIn: refreshExpires as any,
      }),
    ]);

    const rtKey = `${REDIS_KEY_RT}:${jti}`;
    const setKey = `${REDIS_KEY_RT_USER}:${user.id}`;
    await this.runAuthSessionStoreOperation(user.id, 'issue tokens', async () => {
      await this.redis.setex(rtKey, refreshTtl, user.id);
      await this.redis.sadd(setKey, jti);
    });

    return { accessToken, refreshToken };
  }

  private async runAuthSessionStoreOperation<T>(
    userId: string,
    action: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Auth session store failed during ${action} for user ${userId}: ${message}`,
      );
      throw new ServiceUnavailableException(
        'Authentication is temporarily unavailable. Please try again in a moment.',
      );
    }
  }

  private subscriptionStatusForPlan(
    plan: Pick<Plan, 'priceCents'>,
  ): SubscriptionStatus {
    return plan.priceCents === 0
      ? SubscriptionStatus.ACTIVE
      : SubscriptionStatus.TRIALING;
  }

  private hashToken(input: string): string {
    return createHash('sha256').update(input).digest('hex');
  }

  private async assertTwoFactor(userId: string, code?: string) {
    const tf = await this.prisma.twoFactorSecret.findUnique({
      where: { userId },
    });
    if (!tf?.isEnabled) return;
    if (!code) throw new ForbiddenException('2FA code is required');
    const ok = speakeasy.totp.verify({
      token: code,
      secret: tf.secret,
      encoding: 'base32',
    });
    if (!ok) throw new ForbiddenException('Invalid 2FA code');
  }

  private toPublicUser(user: User) {
    return {
      id: user.id,
      email: user.email,
      role: user.role,
      clientId: user.clientId,
      profileCompleted: user.profileCompleted,
      firstName: user.firstName,
      lastName: user.lastName,
      fullName: user.fullName,
      profileImage: user.profileImage,
      passwordChangedAt: user.passwordChangedAt,
      mustChangePassword: isPasswordRotationDue(user),
      passwordDaysRemaining: passwordDaysRemaining(user),
      passwordMaxAgeDays: PASSWORD_MAX_AGE_DAYS,
      ...(user.role === UserRole.CLIENT
        ? {
            memberKind: user.memberKind ?? TenantMemberKind.STAFF,
          }
        : {}),
    };
  }
}
