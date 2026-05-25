import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class RegisterDto {
  @ApiProperty({ example: 'owner@acme.com' })
  @IsEmail()
  email!: string;

  @ApiProperty({ minLength: 8, example: 'SecureP@ss1' })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;

  @ApiPropertyOptional({
    description:
      'If set, completes signup as a CLIENT team member for the invite’s client (email must match invite).',
    example: 'a1b2c3d4e5f6g7h8i9j0',
  })
  @IsOptional()
  @IsString()
  @MinLength(8)
  inviteToken?: string;

  @ApiPropertyOptional({
    description:
      'Required when not using inviteToken — display name of the new tenant (company).',
    example: 'Acme Inc',
  })
  @ValidateIf((o: RegisterDto) => !o.inviteToken)
  @IsNotEmpty()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  clientName?: string;

  @ApiPropertyOptional({
    description:
      'Required when not using inviteToken — plan to subscribe the new tenant to (from GET /billing/plans). A trial subscription is created at signup.',
    example: 'clxxxxxxxxxxxxxxxxxxxxxxxx',
  })
  @ValidateIf((o: RegisterDto) => !o.inviteToken)
  @IsNotEmpty()
  @IsString()
  @MinLength(10)
  @MaxLength(40)
  planId?: string;

  // --- Optional owner + company profile (stored on User / Client at signup) ---

  @ApiPropertyOptional({ example: 'Jane' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  firstName?: string;

  @ApiPropertyOptional({ example: 'Doe' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  lastName?: string;

  @ApiPropertyOptional({
    description: 'Optional public profile image URL for the owner account.',
    example: 'https://lh3.googleusercontent.com/a/example-photo',
  })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  profileImage?: string;

  @ApiPropertyOptional({ example: '123 Main St' })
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

  @ApiPropertyOptional({
    description: 'Trading or workspace display name',
    example: 'Acme Advisory',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  tradingName?: string;

  @ApiPropertyOptional({ example: 'Accounting' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  industry?: string;

  @ApiPropertyOptional({ example: '2-10' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  companySize?: string;

  @ApiPropertyOptional({
    description: 'Licensed user seats for per-user plan pricing (unit price × seats).',
    example: 5,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  licensedSeats?: number;

}
