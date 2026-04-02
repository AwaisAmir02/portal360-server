import { IsArray, IsBoolean, IsEnum, IsOptional, IsString } from 'class-validator';
import { CrmCustomFieldAttachToV2, CrmCustomFieldTypeV2 } from '@prisma/client';

export class CreateCustomFieldV2Dto {
  @IsOptional()
  @IsEnum(CrmCustomFieldAttachToV2)
  attachTo!: CrmCustomFieldAttachToV2;

  @IsOptional()
  @IsEnum(CrmCustomFieldAttachToV2)
  appliesTo?: CrmCustomFieldAttachToV2;

  @IsString()
  name!: string;

  @IsString()
  label!: string;

  @IsEnum(CrmCustomFieldTypeV2)
  type!: CrmCustomFieldTypeV2;

  @IsOptional()
  @IsArray()
  options?: string[];

  @IsOptional()
  @IsBoolean()
  isRequired?: boolean;

  @IsOptional()
  @IsBoolean()
  isMasked?: boolean;
}
