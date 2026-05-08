import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
} from 'class-validator';

export class CreateServiceCatalogueItemDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsBoolean()
  amlDesignatedService?: boolean;

  @IsOptional()
  @IsNumber()
  defaultFee?: number;

  @IsOptional()
  @IsString()
  xeroMappingCode?: string;

  @IsOptional()
  @IsString()
  myobMappingCode?: string;
}

export class CreateServicePackageDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsNumber()
  basePrice?: number;

  /**
   * Optional package lines: which catalogue items are included.
   * Frontend may also send `customFee`, but we currently don't persist it
   * (use catalogue item defaultFee at engagement time).
   */
  @IsOptional()
  @IsArray()
  lines?: Array<{
    catalogueItemId: string;
    isOptional?: boolean;
    quantity?: number;
    customFee?: number;
  }>;
}

export class CreateEngagementServiceDto {
  @IsOptional()
  @IsString()
  crmLeadId?: string;

  @IsOptional()
  @IsString()
  entityId?: string;

  @IsOptional()
  @IsString()
  packageId?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  itemIds?: string[];

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsNumber()
  totalAgreedFee?: number;

  @IsOptional()
  @IsDateString()
  engagementDate?: string;

  @IsOptional()
  @IsString()
  notes?: string;
}
