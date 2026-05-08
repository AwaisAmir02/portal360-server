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
