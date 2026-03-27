import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TenantMemberKind } from '@prisma/client';
import { IsEmail, IsEnum, IsOptional, IsString } from 'class-validator';

export class InviteTeamDto {
  @ApiProperty({
    example: 'teammate@acme.com',
    description: 'Invitee email (must match signup email)',
  })
  @IsString()
  @IsEmail()
  email!: string;

  @ApiPropertyOptional({
    enum: TenantMemberKind,
    enumName: 'TenantMemberKind',
    default: TenantMemberKind.STAFF,
    description:
      'STAFF = internal team member; CLIENT_PORTAL = external client portal (same JWT role CLIENT; used for UI / policies).',
  })
  @IsOptional()
  @IsEnum(TenantMemberKind)
  memberKind?: TenantMemberKind;
}
