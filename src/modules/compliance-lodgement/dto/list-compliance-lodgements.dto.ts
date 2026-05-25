import { IsDateString, IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class ListComplianceLodgementsDto {
  @ApiPropertyOptional({ description: 'Filter by entity ID' })
  @IsOptional()
  @IsString()
  entityId?: string;

  @ApiPropertyOptional({ description: 'Filter by status: ACTIVE, INACTIVE, NOT_APPLICABLE', enum: ['ACTIVE', 'INACTIVE', 'NOT_APPLICABLE'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE', 'NOT_APPLICABLE'])
  status?: string;

  @ApiPropertyOptional({ description: 'Filter by lodgement type (e.g. BAS, COMPANY_TAX_RETURN)' })
  @IsOptional()
  @IsString()
  lodgementType?: string;

  @ApiPropertyOptional({ description: 'Filter by jurisdiction (e.g. NSW, VIC)' })
  @IsOptional()
  @IsString()
  jurisdiction?: string;

  @ApiPropertyOptional({ description: 'Filter by government/regulatory agency (e.g. ATO, ASIC)' })
  @IsOptional()
  @IsString()
  agency?: string;

  @ApiPropertyOptional({ description: 'ISO date string. Filters for due dates before this date.' })
  @IsOptional()
  @IsDateString()
  dueBefore?: string;

  @ApiPropertyOptional({ description: 'ISO date string. Filters for due dates after this date.' })
  @IsOptional()
  @IsDateString()
  dueAfter?: string;

  @ApiPropertyOptional({ description: 'Page number for pagination', default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ description: 'Page size for pagination', default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number = 20;
}
