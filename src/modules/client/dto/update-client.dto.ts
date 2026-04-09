import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsUrl,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class UpdateClientDto {
  @ApiPropertyOptional({
    description: 'Company display name',
    example: 'Acme Inc',
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  companyName?: string;

  @ApiPropertyOptional({ example: 'Software' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  industry?: string;

  @ApiPropertyOptional({ example: '51-200' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  companySize?: string;

  @ApiPropertyOptional({
    description: 'HTTPS URL, existing Portal360 asset URL, or data URL.',
    example: 'https://cdn.example.com/branding/logo.svg',
  })
  @IsOptional()
  @IsString()
  @MaxLength(4_000_000)
  logo?: string;

  @ApiPropertyOptional({ example: 'https://acme.com' })
  @IsOptional()
  @IsString()
  @IsUrl({ require_protocol: true })
  @MaxLength(2048)
  website?: string;
}
