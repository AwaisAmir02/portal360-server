import { IsEnum, IsOptional, IsString } from 'class-validator';
import { CrmCustomFieldAttachToV2 } from '@prisma/client';

export class RevealProtectedFieldDto {
  @IsEnum(CrmCustomFieldAttachToV2)
  attachTo!: CrmCustomFieldAttachToV2;

  @IsString()
  fieldKey!: string;

  @IsString()
  password!: string;

  @IsOptional()
  @IsString()
  entityId?: string;

  @IsOptional()
  @IsString()
  contactId?: string;
}
