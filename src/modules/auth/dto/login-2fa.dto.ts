import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, Length, MinLength } from 'class-validator';

export class Login2faDto {
  @ApiProperty({
    description:
      'Short-lived token from POST /auth/login when requiresTwoFactor is true (expires in ~5 minutes)',
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
  })
  @IsString()
  @MinLength(20)
  @IsNotEmpty()
  twoFactorToken!: string;

  @ApiProperty({
    description: '6-digit code from authenticator app',
    example: '123456',
  })
  @IsString()
  @Length(6, 6)
  totpCode!: string;
}
