import { ApiPropertyOptional } from '@nestjs/swagger';
import { PartialType } from '@nestjs/swagger';
import { IsOptional, IsString, ValidateIf } from 'class-validator';
import { CreateCrmV2ContactDto } from './create-crm-v2-contact.dto';

export class UpdateCrmV2ContactDto extends PartialType(CreateCrmV2ContactDto) {
  @ApiPropertyOptional({
    description:
      'Set to a CRM entity id to link this contact; send null to move the row to firm directory only (no entity).',
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsString()
  entityId?: string | null;
}

