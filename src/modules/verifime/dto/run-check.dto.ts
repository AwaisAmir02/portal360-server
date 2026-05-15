import { IsArray, IsString, IsOptional, IsIn } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class RunCheckDto {
  @ApiPropertyOptional({
    type: [String],
    description: 'Verification check types to run. Falls back to schedule/org defaults if omitted.',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  checkTypes?: string[];

  @ApiPropertyOptional({
    enum: ['entity', 'all_contacts', 'single_contact'],
    description:
      'Run scope. "entity" (default) verifies the entity itself. ' +
      '"all_contacts" verifies every contact under the entity. ' +
      '"single_contact" verifies one specific contact (requires contactId).',
  })
  @IsOptional()
  @IsString()
  @IsIn(['entity', 'all_contacts', 'single_contact'])
  scope?: 'entity' | 'all_contacts' | 'single_contact';

  @ApiPropertyOptional({
    description: 'CrmContactV2 ID. Required when scope = "single_contact".',
  })
  @IsOptional()
  @IsString()
  contactId?: string;
}

export class ListResultsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  page?: number;

  @ApiPropertyOptional()
  @IsOptional()
  limit?: number;

  @ApiPropertyOptional()
  @IsOptional()
  status?: string;
}
