import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class ConnectVerifimeDto {
  @ApiProperty({ description: 'VerifiMe webhook secret for signature verification' })
  @IsString()
  @IsNotEmpty()
  verifimeWebhookSecret!: string;

  @ApiPropertyOptional({ description: 'VerifiMe organisation code (overrides env default)' })
  @IsString()
  @IsOptional()
  verifimeOrgCode?: string;
}
