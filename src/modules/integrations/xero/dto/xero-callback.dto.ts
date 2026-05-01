import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MinLength } from 'class-validator';

export class XeroCallbackDto {
  @ApiProperty({ description: 'Authorization code from Xero redirect' })
  @IsString()
  @IsNotEmpty()
  code!: string;

  @ApiProperty({ description: 'State value returned from /integrations/xero/authorize' })
  @IsString()
  @MinLength(8)
  state!: string;

  @ApiPropertyOptional({ description: 'PKCE code verifier (required when PKCE was used in auth-url)' })
  @IsOptional()
  @IsString()
  codeVerifier?: string;
}
