import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CrmCustomFieldResourceType, CrmCustomFieldType } from '@prisma/client';
import {
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateCrmCustomFieldDto {
  @ApiProperty({ enum: CrmCustomFieldResourceType })
  @IsEnum(CrmCustomFieldResourceType)
  resourceType!: CrmCustomFieldResourceType;

  @ApiProperty({
    description:
      'Stable key used by UI and filters (snake_case letters/numbers/underscore)',
    example: 'entity_group',
  })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  @Matches(/^[a-z0-9_]+$/)
  name!: string;

  @ApiProperty({ example: 'Entity Group' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  label!: string;

  @ApiProperty({ enum: CrmCustomFieldType })
  @IsEnum(CrmCustomFieldType)
  type!: CrmCustomFieldType;

  @ApiPropertyOptional({
    description:
      'Optional metadata (e.g. dropdown options: { options: [{label, value}] })',
  })
  @IsOptional()
  @IsObject()
  options?: Record<string, unknown>;
}

