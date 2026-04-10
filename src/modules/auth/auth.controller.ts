import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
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
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Register',
    description:
      'Creates a **USER** (tenant owner), **Client**, and **Subscription** for the selected `planId` in one atomic transaction. Paid plans start as **TRIALING**; free (`priceCents` 0) as **ACTIVE**. Or completes signup as **CLIENT** when `inviteToken` is provided.',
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
}
