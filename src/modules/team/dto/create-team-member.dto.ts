import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TenantMemberKind } from '@prisma/client';
import {
  IsDateString,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateTeamMemberDto {
  @ApiProperty({ example: 'teammate@acme.com' })
  @IsEmail()
  email!: string;

  @ApiPropertyOptional({
    enum: TenantMemberKind,
    enumName: 'TenantMemberKind',
    default: TenantMemberKind.STAFF,
    description:
      'STAFF = internal team; CLIENT_PORTAL = client portal user (same role CLIENT).',
  })
  @IsOptional()
  @IsEnum(TenantMemberKind)
  memberKind?: TenantMemberKind;

  @ApiProperty({ minLength: 8, example: 'SecureP@ss123' })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;

  @ApiPropertyOptional({ example: 'John Doe' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  fullName?: string;

  @ApiPropertyOptional({ example: '+1 415 555 0100' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string;

  @ApiPropertyOptional({ example: 'Engineering Manager' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  designation?: string;

  @ApiPropertyOptional({ example: '11-50' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  companySize?: string;

  @ApiPropertyOptional({ example: 'United States' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  country?: string;

  @ApiPropertyOptional({ example: 'America/New_York' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional({ example: '1990-05-15' })
  @IsOptional()
  @IsDateString()
  dateOfBirth?: string;

  @ApiPropertyOptional({
    example: 'https://cdn.example.com/u/avatar.png',
    description: 'HTTPS URL, existing Portal360 asset URL, or data URL.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(4_000_000)
  profileImage?: string;
}
