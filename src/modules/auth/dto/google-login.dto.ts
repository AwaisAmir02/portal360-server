import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class GoogleLoginDto {
  @ApiProperty({ description: 'Google ID token from frontend OAuth flow' })
  @IsOptional()
  @IsString()
  @MinLength(20)
  idToken?: string;

  @ApiPropertyOptional({
    description: 'Required when creating new account',
    example: 'Acme Inc',
  })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  clientName?: string;

  @ApiPropertyOptional({
    description: 'Required when creating new account',
    example: 'clxxxxxxxxxxxxxxxxxxxxxxxx',
  })
  @IsOptional()
  @IsString()
  @MinLength(10)
  @MaxLength(40)
  planId?: string;
}
