import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class ResetPasswordDto {
  @ApiProperty({ minLength: 16 })
  @IsString()
  @MinLength(16)
  token!: string;

  @ApiProperty({ minLength: 8, example: 'N3wSecureP@ss!' })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  newPassword!: string;
}
