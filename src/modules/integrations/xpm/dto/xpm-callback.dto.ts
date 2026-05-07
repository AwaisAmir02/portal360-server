import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class XpmCallbackDto {
  @ApiProperty({ description: 'Authorization code from Xero OAuth redirect' })
  @IsString()
  @IsNotEmpty()
  code: string;

  @ApiProperty({ description: 'State token from buildAuthorizeResponse' })
  @IsString()
  @IsNotEmpty()
  state: string;

  @ApiPropertyOptional({ description: 'PKCE code verifier returned by GET /authorize' })
  @IsOptional()
  @IsString()
  codeVerifier?: string;
}
