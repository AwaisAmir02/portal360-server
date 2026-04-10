import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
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
import { Queue } from 'bullmq';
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
import { RedisService } from '../../redis/redis.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { Login2faDto } from './dto/login-2fa.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { RegisterDto } from './dto/register.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { SendOtpDto } from './dto/send-otp.dto';
import { VerifyOtpDto } from './dto/verify-otp.dto';
import { GoogleLoginDto } from './dto/google-login.dto';
import { TwoFactorCodeDto } from './dto/two-factor-code.dto';

const REDIS_KEY_PW_RESET = 'auth:pw-reset';
const REDIS_KEY_OTP = 'auth:otp';
const REDIS_KEY_OTP_ATTEMPTS = 'auth:otp-attempts';
const REDIS_SIGNUP_OTP = 'auth:signup-otp';
const REDIS_SIGNUP_OTP_ATTEMPTS = 'auth:signup-otp-attempts';
const REDIS_SIGNUP_VERIFIED = 'auth:signup-verified';
const OTP_TTL_SECONDS = 10 * 60;
const OTP_MAX_ATTEMPTS = 5;
const RESET_TTL_SECONDS = 20 * 60;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly googleClient = new OAuth2Client();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly redis: RedisService,
    @Optional()
    @InjectQueue(QUEUE_EMAIL)
    private readonly emailQueue?: Queue<EmailJobData>,
  ) {}

  isGoogleAuthEnabled(): boolean {
    return this.config.get<boolean>('auth.googleAuthEnabled') !== false;
  }

  async register(dto: RegisterDto) {
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new ConflictException('Email is already registered');
    }

    if (dto.inviteToken) {
      return this.registerWithInvite(dto);
    }

    if (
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
          role: UserRole.USER,
          clientId: null,
        },
      });
      const client = await tx.client.create({
        data: {
          name: clientName,
          slug,
          ownerId: owner.id,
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
    if (this.emailQueue) {
      await this.emailQueue.add('welcome', {
        to: email,
        subject: 'Welcome to Portal360',
        template: 'welcome',
        payload: { email, clientName },
      });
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

    if (this.emailQueue) {
      await this.emailQueue.add('forgot_password', {
        to: email,
        subject: 'Reset your Portal360 password',
        template: 'forgot_password',
        payload: { token: rawToken, expiresInMinutes: RESET_TTL_SECONDS / 60 },
      });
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
      data: { passwordHash },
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
      data: { passwordHash },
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
    if (this.emailQueue) {
      await this.emailQueue.add('auth_otp', {
        to: email,
        subject: 'Your Portal360 login code',
        template: 'auth_otp',
        payload: { code, expiresInMinutes: OTP_TTL_SECONDS / 60 },
      });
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
    if (this.emailQueue) {
      await this.emailQueue.add('auth_otp', {
        to: email,
        subject: 'Your Portal360 verification code',
        template: 'auth_otp',
        payload: { code, expiresInMinutes: OTP_TTL_SECONDS / 60 },
      });
    } else {
      this.logger.warn('Email queue unavailable; signup OTP not emailed');
    }
    return { sent: true };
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

    const passwordHash = await bcrypt.hash(dto.password, 12);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.create({
        data: {
          email,
          passwordHash,
          role: UserRole.CLIENT,
          memberKind: invite.memberKind,
          clientId: invite.clientId,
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
    const user = await this.prisma.user.findUnique({
      where: { email },
    });
    if (!user?.isActive) {
      throw new UnauthorizedException('Invalid email or password');
    }
    const valid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Invalid email or password');
    }
    const tf = await this.prisma.twoFactorSecret.findUnique({
      where: { userId: user.id },
    });
    if (tf?.isEnabled) {
      if (dto.totpCode) {
        await this.assertTwoFactor(user.id, dto.totpCode);
      } else {
        const accessSecret = this.config.getOrThrow<string>('jwt.accessSecret');
        const twoFactorToken = await this.jwt.signAsync(
          { sub: user.id, purpose: '2fa_pending' },
          { secret: accessSecret, expiresIn: '5m' },
        );
        return {
          requiresTwoFactor: true as const,
          twoFactorToken,
          expiresInSec: 300,
        };
      }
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

    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      const tokens = await this.issueTokens(existing);
      return {
        user: this.toPublicUser(existing),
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
    return this.register({
      email,
      password: generatedPassword,
      clientName: dto.clientName,
      planId: dto.planId,
    });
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
      fullName: user.fullName,
      ...(user.role === UserRole.CLIENT
        ? {
            memberKind: user.memberKind ?? TenantMemberKind.STAFF,
          }
        : {}),
    };
  }
}
