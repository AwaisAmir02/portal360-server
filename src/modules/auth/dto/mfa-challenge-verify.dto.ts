import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString, Length, MinLength } from 'class-validator';

export class MfaChallengeVerifyDto {
  @ApiProperty({ description: 'Short-lived MFA token from POST /auth/login' })
  @IsString()
  @MinLength(20)
  mfaToken!: string;

  @ApiProperty({ enum: ['email', 'sms', 'totp'] })
  @IsIn(['email', 'sms', 'totp'])
  method!: 'email' | 'sms' | 'totp';

  @ApiProperty({ example: '482910' })
  @IsString()
  @Length(6, 6)
  code!: string;
}
