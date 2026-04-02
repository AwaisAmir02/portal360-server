import { IsBoolean, IsEnum, IsObject, IsOptional, IsString } from 'class-validator';
import { CrmCustomFieldAttachToV2 } from '@prisma/client';

export class CreateSavedFilterV2Dto {
  @IsString()
  name!: string;

  @IsEnum(CrmCustomFieldAttachToV2)
  attachTo!: CrmCustomFieldAttachToV2;

  @IsObject()
  filterJson!: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}
