import { Type } from 'class-transformer';
import { IsArray, IsEnum, IsOptional, IsString, ValidateNested } from 'class-validator';

export enum ImportResourceType {
  CrmEntities = 'crm_entities',
  CrmContacts = 'crm_contacts',
  CrmLeads = 'crm_leads',
  Tasks = 'tasks',
  Team = 'team',
}

export class ColumnMapping {
  @IsString() csvColumn!: string;
  @IsString() systemField!: string;
}

export class ImportExecuteDto {
  @IsEnum(ImportResourceType)
  resourceType!: ImportResourceType;

  @IsString()
  csvContent!: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ColumnMapping)
  mappings!: ColumnMapping[];

  @IsOptional()
  @IsString()
  entityId?: string;
}

export class ImportPreviewDto {
  @IsEnum(ImportResourceType)
  resourceType!: ImportResourceType;

  @IsString()
  csvContent!: string;
}
