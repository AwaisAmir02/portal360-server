import { IsBoolean, IsEnum, IsString } from 'class-validator';
import { CrmCustomFieldAttachToV2 } from '@prisma/client';

export class UpsertFieldProtectionPolicyDto {
  @IsEnum(CrmCustomFieldAttachToV2)
  attachTo!: CrmCustomFieldAttachToV2;

  @IsString()
  fieldKey!: string;

  @IsBoolean()
  isProtected!: boolean;

  @IsBoolean()
  requirePassword!: boolean;
}
