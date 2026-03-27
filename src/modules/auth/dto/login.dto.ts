import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsOptional,
  IsString,
  Length,
  MinLength,
} from 'class-validator';

export class LoginDto {
  @ApiProperty({ example: 'owner@acme.com' })
  @IsEmail()
  email!: string;

  @ApiProperty({ example: 'SecureP@ss1' })
  @IsString()
  @MinLength(1)
  password!: string;

  @ApiPropertyOptional({
    description:
      'Optional: if 2FA is enabled, you can send the TOTP here in the same request (legacy one-step). Otherwise omit and use POST /auth/login/2fa after receiving twoFactorToken.',
    example: '123456',
  })
  @IsOptional()
  @IsString()
  @Length(6, 6)
  totpCode?: string;
}
