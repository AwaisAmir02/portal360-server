import { IsBoolean, IsEmail, IsOptional, IsString, ValidateIf } from 'class-validator';

export class CreateCrmV2ContactDto {
  @IsString()
  firstName!: string;

  @IsOptional()
  @IsString()
  lastName?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  role?: string;

  @IsOptional()
  @IsString()
  tfn?: string;

  @IsOptional()
  @IsString()
  din?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsBoolean()
  isPrimaryContact?: boolean;

  @IsOptional()
  @IsBoolean()
  hasPortalAccess?: boolean;

  @ValidateIf((o: CreateCrmV2ContactDto) => o.hasPortalAccess === true)
  @IsString()
  portalPassword?: string;
}
