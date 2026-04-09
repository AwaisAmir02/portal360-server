import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MinLength, ValidateIf } from 'class-validator';

/** Require password and/or OTP — backend requires at least one to be valid. */
export class SensitiveDeleteDto {
  @ApiPropertyOptional({ description: 'Account password' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  password?: string;

  @ApiPropertyOptional({ description: '6-digit code from email (after POST send-delete-otp)' })
  @IsOptional()
  @IsString()
  @ValidateIf((o: SensitiveDeleteDto) => Boolean(o.otp?.trim()))
  otp?: string;
}
