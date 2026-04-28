import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString, MinLength } from 'class-validator';

export class MfaChallengeSendDto {
  @ApiProperty({ description: 'Short-lived MFA token from POST /auth/login' })
  @IsString()
  @MinLength(20)
  mfaToken!: string;

  @ApiProperty({ enum: ['email', 'sms'], description: 'Which method to use (totp needs no send step)' })
  @IsIn(['email', 'sms'])
  method!: 'email' | 'sms';
}
