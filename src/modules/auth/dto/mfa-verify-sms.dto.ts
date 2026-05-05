import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length, MinLength } from 'class-validator';

export class MfaVerifySmsDto {
  @ApiProperty({ example: '+15550001234' })
  @IsString()
  @MinLength(7)
  phone!: string;

  @ApiProperty({ example: '482910', description: '6-digit code from SMS' })
  @IsString()
  @Length(6, 6)
  code!: string;
}
