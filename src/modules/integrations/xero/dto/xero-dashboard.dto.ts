import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsOptional,
  IsString,
} from 'class-validator';

/**
 * Multi-tenant filter used by every consolidated-dashboard endpoint.
 *
 * `tenantIds` may be supplied as:
 *   - a comma-separated string:  ?tenantIds=t1,t2,t3
 *   - repeated query parameter:  ?tenantIds=t1&tenantIds=t2
 *   - a JSON array (POST body)
 *
 * When omitted or empty, the service consolidates across **all** active,
 * non-ignored tenants for the calling client.
 */
export class XeroDashboardQueryDto {
  @ApiPropertyOptional({
    description:
      'Xero tenant IDs to include in the consolidated view. Omit to include all connected tenants.',
    type: [String],
    isArray: true,
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(0)
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @Transform(({ value }: { value: unknown }) => {
    if (value == null) return undefined;
    if (Array.isArray(value)) return value.map(String).filter(Boolean);
    if (typeof value === 'string') {
      return value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
    return undefined;
  })
  tenantIds?: string[];

  @ApiPropertyOptional({
    description: 'Window start (ISO date). Defaults to start of trailing 12 months.',
  })
  @IsOptional()
  @IsDateString()
  fromDate?: string;

  @ApiPropertyOptional({
    description: 'Window end (ISO date). Defaults to today.',
  })
  @IsOptional()
  @IsDateString()
  toDate?: string;

  @ApiPropertyOptional({
    description:
      'Bypass the cache freshness window. The IMS cursor is still used, so a refresh on unchanged data is cheap (empty delta from Xero).',
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === true || value === 'true' || value === '1' || value === 1) return true;
    if (value === false || value === 'false' || value === '0' || value === 0) return false;
    return undefined;
  })
  @Type(() => Boolean)
  @IsBoolean()
  force?: boolean;
}
