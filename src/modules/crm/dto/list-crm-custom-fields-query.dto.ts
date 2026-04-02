import { ApiPropertyOptional } from '@nestjs/swagger';
import { CrmCustomFieldResourceType } from '@prisma/client';
import { IsEnum, IsOptional } from 'class-validator';

export class ListCrmCustomFieldsQueryDto {
  @ApiPropertyOptional({ enum: CrmCustomFieldResourceType })
  @IsOptional()
  @IsEnum(CrmCustomFieldResourceType)
  resourceType?: CrmCustomFieldResourceType;
}

