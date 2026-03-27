import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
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
}
