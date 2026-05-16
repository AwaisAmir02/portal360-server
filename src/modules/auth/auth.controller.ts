import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { AuthService } from './auth.service';
import { AuthXeroService } from './auth-xero.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { Login2faDto } from './dto/login-2fa.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { RegisterDto } from './dto/register.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { SendOtpDto } from './dto/send-otp.dto';
import { GoogleLoginDto } from './dto/google-login.dto';
import { TwoFactorCodeDto } from './dto/two-factor-code.dto';
import { VerifyOtpDto } from './dto/verify-otp.dto';
import { MfaSendSmsDto } from './dto/mfa-send-sms.dto';
import { MfaVerifySmsDto } from './dto/mfa-verify-sms.dto';
import { MfaVerifyEmailDto } from './dto/mfa-verify-email.dto';
import { MfaChallengeSendDto } from './dto/mfa-challenge-send.dto';
import { MfaChallengeVerifyDto } from './dto/mfa-challenge-verify.dto';
import { PasskeyRegisterVerifyDto, PasskeyAuthVerifyDto } from './dto/passkey-register.dto';

const registerAuthExample = {
  success: true,
  message: 'Success',
  data: {
    user: {
      id: 'usr_123',
      email: 'owner@acme.com',
      role: 'USER',
      clientId: 'clt_456',
      profileCompleted: false,
      fullName: null,
    },
    client: {
      id: 'clt_456',
      name: 'Acme Inc',
      slug: 'acme-inc',
    },
    subscription: {
      id: 'sub_1',
      status: 'ACTIVE',
      plan: { id: 'plan_1', code: 'free', name: 'Free' },
    },
    accessToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
    refreshToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
  },
};

const authTokensExample = {
  success: true,
  message: 'Success',
  data: {
    user: {
      id: 'usr_123',
      email: 'owner@acme.com',
      role: 'USER',
      clientId: 'clt_456',
      profileCompleted: false,
      fullName: null,
    },
    accessToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
    refreshToken: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
  },
};

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly authXero: AuthXeroService,
  ) {}

  @Public()
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Register',
    description:
      'Creates a **USER** (tenant owner), **Client**, and **Subscription** for the selected `planId` in one atomic transaction. Paid plans start as **TRIALING** until Stripe Checkout completes; free (`priceCents` 0) as **ACTIVE**. When Stripe is configured, the owner must finish Checkout (card on Stripe) before other APIs unlock. Or completes signup as **CLIENT** when `inviteToken` is provided.',
  })
  @ApiBody({ type: RegisterDto })
  @ApiResponse({
    status: 201,
    description:
      'Tenant owner registered; client + subscription created; tokens issued',
    schema: { example: registerAuthExample },
  })
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @Public()
  @Post('login')
  @ApiOperation({
    summary: 'Login (step 1)',
    description:
      'Validates email/password. If 2FA is **off**, returns tokens. If 2FA is **on** and you did **not** send `totpCode`, returns `requiresTwoFactor` + `twoFactorToken` — then call **POST /auth/login/2fa** with the code. You can still send `totpCode` here for one-step login.',
  })
  @ApiBody({ type: LoginDto })
  @ApiResponse({
    status: 200,
    description:
      'Either full tokens (no 2FA or 2FA + totpCode in body), or step-1 payload: `{ requiresTwoFactor, twoFactorToken, expiresInSec }` when 2FA is on and totp omitted.',
    schema: { example: authTokensExample },
  })
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  @Public()
  @Post('login/2fa')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Login (step 2 — TOTP)',
    description:
      'Complete login after POST /auth/login returned `requiresTwoFactor: true`.',
  })
  @ApiBody({ type: Login2faDto })
  @ApiResponse({
    status: 200,
    description: 'Authenticated',
    schema: { example: authTokensExample },
  })
  loginWithTwoFactor(@Body() dto: Login2faDto) {
    return this.authService.completeLoginWithTwoFactor(dto);
  }

  @Public()
  @Post('refresh')
  @ApiOperation({
    summary: 'Refresh tokens',
    description:
      'Rotates refresh session in Redis and returns a new access + refresh pair.',
  })
  @ApiBody({ type: RefreshTokenDto })
  @ApiResponse({
    status: 200,
    description: 'Tokens rotated',
    schema: { example: authTokensExample },
  })
  refresh(@Body() dto: RefreshTokenDto) {
    return this.authService.refresh(dto);
  }

  @Post('logout')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Logout',
    description:
      'Revokes all refresh-token sessions for the current user in Redis.',
  })
  @ApiResponse({
    status: 200,
    description: 'Sessions cleared',
    schema: {
      example: { success: true, message: 'Success', data: { loggedOut: true } },
    },
  })
  logout(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.logout(user.userId);
  }

  @Public()
  @Post('forgot-password')
  @ApiOperation({
    summary: 'Forgot password',
    description: 'Sends reset token to email if user exists.',
  })
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  @Public()
  @Post('reset-password')
  @ApiOperation({
    summary: 'Reset password',
    description: 'Resets password using token from email.',
  })
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  @Patch('change-password')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Change password',
    description: 'Change password for logged-in user.',
  })
  changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
  ) {
    return this.authService.changePassword(user.userId, dto);
  }

  @Public()
  @Post('send-otp')
  @ApiOperation({
    summary: 'Send OTP',
    description: 'Sends OTP to email for passwordless login.',
  })
  sendOtp(@Body() dto: SendOtpDto) {
    return this.authService.sendOtp(dto);
  }

  @Public()
  @Post('verify-otp')
  @ApiOperation({
    summary: 'Verify OTP',
    description: 'Verifies OTP and returns JWT pair.',
  })
  verifyOtp(@Body() dto: VerifyOtpDto) {
    return this.authService.verifyOtp(dto);
  }

  @Public()
  @Get('signup/config')
  @ApiOperation({
    summary: 'Signup public config',
    description:
      'Returns flags for the signup UI. `requireEmailVerification` mirrors REQUIRE_SIGNUP_EMAIL_VERIFICATION on the server — keep NEXT_PUBLIC_REQUIRE_SIGNUP_EMAIL_VERIFICATION in sync or rely on this endpoint.',
  })
  signupPublicConfig() {
    return this.authService.getSignupPublicConfig();
  }

  @Public()
  @Post('signup/send-otp')
  @ApiOperation({
    summary: 'Send signup verification code',
    description:
      'Sends a 6-digit code to a **new** email (not yet registered). Use before POST /auth/register when REQUIRE_SIGNUP_EMAIL_VERIFICATION=true.',
  })
  sendSignupOtp(@Body() dto: SendOtpDto) {
    return this.authService.sendSignupOtp(dto);
  }

  @Public()
  @Post('signup/verify-otp')
  @ApiOperation({
    summary: 'Verify signup code',
    description:
      'Confirms the email for registration. Marks the address verified for a short window.',
  })
  verifySignupOtp(@Body() dto: VerifyOtpDto) {
    return this.authService.verifySignupOtp(dto);
  }

  @Public()
  @Post('google')
  @ApiOperation({ summary: 'Google OAuth login' })
  @ApiResponse({
    status: 200,
    description: 'Google authentication disabled or Google login success',
  })
  googleLogin(@Body() dto: GoogleLoginDto) {
    if (!this.authService.isGoogleAuthEnabled()) {
      return { message: 'Google authentication is temporarily disabled' };
    }
    return this.authService.googleLogin(dto);
  }

  @Public()
  @Get('xero/authorize')
  @ApiOperation({
    summary: 'Start Sign in with Xero',
    description:
      'Returns the Xero authorize URL (PKCE). Redirect the browser to `url`. Use mode=signup with planId and clientName for registration.',
  })
  xeroAuthorize(
    @Query('mode') mode?: string,
    @Query('next') next?: string,
    @Query('planId') planId?: string,
    @Query('clientName') clientName?: string,
  ) {
    return this.authXero.buildAuthorizeResponse({
      mode,
      next,
      planId,
      clientName,
    });
  }

  @Public()
  @Get('xero/session')
  @ApiOperation({
    summary: 'Redeem Xero sign-in ticket',
    description:
      'One-time exchange after browser callback. Returns JWT access and refresh tokens.',
  })
  xeroSession(@Query('ticket') ticket?: string) {
    if (!ticket?.trim()) {
      throw new BadRequestException('ticket is required');
    }
    return this.authXero.redeemSessionTicket(ticket.trim());
  }

  @Post('2fa/enable')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Initialize 2FA (Google Authenticator)' })
  enable2fa(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.enableTwoFactor(user.userId);
  }

  @Post('2fa/verify')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Verify and enable 2FA' })
  verify2fa(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: TwoFactorCodeDto,
  ) {
    return this.authService.verifyTwoFactor(user.userId, dto);
  }

  @Post('2fa/disable')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Disable 2FA' })
  disable2fa(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: TwoFactorCodeDto,
  ) {
    return this.authService.disableTwoFactor(user.userId, dto);
  }

  // ─── MFA Login Challenge (public — no JWT yet) ─────────────────────────────

  @Public()
  @Post('mfa/challenge/send')
  @ApiOperation({
    summary: 'MFA login — send OTP',
    description: 'After login returns mfaRequired, call this to send a code via email or SMS.',
  })
  mfaChallengeSend(@Body() dto: MfaChallengeSendDto) {
    return this.authService.mfaChallengeSend(dto);
  }

  @Public()
  @Post('mfa/challenge/verify')
  @ApiOperation({
    summary: 'MFA login — verify OTP and complete login',
    description: 'Verify the code. On success returns accessToken + refreshToken.',
  })
  mfaChallengeVerify(@Body() dto: MfaChallengeVerifyDto) {
    return this.authService.mfaChallengeVerify(dto);
  }

  // ─── MFA: Email ────────────────────────────────────────────────────────────

  @Post('mfa/email/send')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'MFA — send email code',
    description: 'Sends a 6-digit code to the signed-in user\'s email address.',
  })
  mfaSendEmailCode(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.mfaSendEmailCode(user.userId);
  }

  @Post('mfa/email/verify')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'MFA — verify email code and enable email MFA',
    description: 'Verifies the 6-digit code and sets mfaMethod=email on the user.',
  })
  mfaVerifyEmailCode(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: MfaVerifyEmailDto,
  ) {
    return this.authService.mfaVerifyEmailCode(user.userId, dto);
  }

  // ─── MFA: SMS (Twilio) ──────────────────────────────────────────────────────

  @Post('mfa/sms/send')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'MFA — send SMS code via Twilio',
    description: 'Sends a 6-digit code to the provided phone number via Twilio SMS.',
  })
  mfaSendSmsCode(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: MfaSendSmsDto,
  ) {
    return this.authService.mfaSendSmsCode(user.userId, dto);
  }

  @Post('mfa/sms/verify')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'MFA — verify SMS code and enable SMS MFA',
    description: 'Verifies the 6-digit code and sets mfaMethod=sms on the user.',
  })
  mfaVerifySmsCode(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: MfaVerifySmsDto,
  ) {
    return this.authService.mfaVerifySmsCode(user.userId, dto);
  }

  // ─── MFA: Disable / Status ─────────────────────────────────────────────────

  @Post('mfa/disable')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'MFA — disable ALL MFA for the current user' })
  mfaDisable(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.mfaDisable(user.userId);
  }

  @Post('mfa/email/disable')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'MFA — disable email MFA only' })
  mfaDisableEmail(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.mfaDisableEmail(user.userId);
  }

  @Post('mfa/sms/disable')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'MFA — disable SMS MFA only' })
  mfaDisableSms(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.mfaDisableSms(user.userId);
  }

  @Post('mfa/status')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'MFA — get current MFA status' })
  mfaStatus(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.mfaStatus(user.userId);
  }

  // ─── MFA: TOTP (Google Authenticator) ─────────────────────────────────────

  @Post('mfa/totp/enable')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'MFA — verify TOTP code and enable TOTP MFA',
    description: 'Call POST /auth/2fa/enable first to get the QR code, then verify here.',
  })
  mfaEnableTotp(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: TwoFactorCodeDto,
  ) {
    return this.authService.mfaEnableTotp(user.userId, dto);
  }

  @Post('mfa/totp/disable')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'MFA — disable TOTP MFA' })
  mfaDisableTotp(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.mfaDisableTotp(user.userId);
  }

  // ─── Passkeys (WebAuthn) ───────────────────────────────────────────────────

  @Post('passkey/register/options')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Passkey — get registration options (step 1)' })
  passkeyRegisterOptions(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.passkeyRegisterOptions(user.userId);
  }

  @Post('passkey/register/verify')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Passkey — verify registration and save credential (step 2)' })
  passkeyRegisterVerify(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: PasskeyRegisterVerifyDto,
  ) {
    return this.authService.passkeyRegisterVerify(user.userId, dto);
  }

  @Public()
  @Post('passkey/auth/options')
  @ApiOperation({ summary: 'Passkey — get authentication options (step 1, during MFA login)' })
  passkeyAuthOptions(@Body('mfaToken') mfaToken: string) {
    return this.authService.passkeyAuthOptions(mfaToken);
  }

  @Public()
  @Post('passkey/auth/verify')
  @ApiOperation({ summary: 'Passkey — verify authentication and complete login (step 2)' })
  passkeyAuthVerify(@Body() dto: PasskeyAuthVerifyDto) {
    return this.authService.passkeyAuthVerify(dto);
  }

  @Get('passkey/list')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Passkey — list registered passkeys' })
  passkeyList(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.passkeyList(user.userId);
  }

  @Delete('passkey/:id')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Passkey — delete a registered passkey' })
  passkeyDelete(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.authService.passkeyDelete(user.userId, id);
  }
}
