import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';

export class MfaVerifyEmailDto {
  @ApiProperty({ example: '482910', description: '6-digit code from email' })
  @IsString()
  @Length(6, 6)
  code!: string;
}
