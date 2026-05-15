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

  @ApiPropertyOptional({ example: '123 George St' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  registeredAddressLine1?: string;

  @ApiPropertyOptional({ example: 'Sydney' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  registeredCity?: string;

  @ApiPropertyOptional({ example: 'NSW' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  registeredState?: string;

  @ApiPropertyOptional({ example: '2000' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  registeredPostcode?: string;

  @ApiPropertyOptional({ example: 'Australia' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  registeredCountry?: string;

  @ApiPropertyOptional({ example: '+61 2 0000 0000' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  companyPhone?: string;

  @ApiPropertyOptional({ description: 'Trading / workspace display name' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  tradingName?: string;
}
