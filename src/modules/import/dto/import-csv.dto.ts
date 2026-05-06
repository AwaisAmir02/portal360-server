import { IsArray, IsEnum, IsObject, IsOptional, IsString } from 'class-validator';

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

  /** Base64-encoded CSV content OR raw text */
  @IsString()
  csvContent!: string;

  @IsArray()
  @IsObject({ each: true })
  mappings!: { csvColumn: string; systemField: string }[];

  @IsOptional()
  @IsString()
  /** For crm_contacts: link to an existing entity */
  entityId?: string;
}

export class ImportPreviewDto {
  @IsEnum(ImportResourceType)
  resourceType!: ImportResourceType;

  @IsString()
  csvContent!: string;
}
