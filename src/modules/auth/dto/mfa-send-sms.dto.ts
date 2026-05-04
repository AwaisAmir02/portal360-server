import { ApiProperty } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';

export class MfaSendSmsDto {
  @ApiProperty({ example: '+15550001234', description: 'E.164 phone number' })
  @IsString()
  @MinLength(7)
  phone!: string;
}
