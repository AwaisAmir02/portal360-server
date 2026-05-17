import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export type XeroPLTimeframe = 'MONTH' | 'QUARTER' | 'YEAR';

/**
 * Query parameters for the consolidated Profit & Loss report.
 *
 * Mirrors Xero's `ReportProfitAndLoss` endpoint — same period semantics —
 * but adds `tenantIds` for multi-file consolidation.
 *
 *   GET /integrations/xero/dashboard/reports/profit-and-loss
 *     ?tenantIds=t1,t2&fromDate=2026-04-01&toDate=2026-06-30
 *     &periods=3&timeframe=MONTH&paymentsOnly=false
 */
export class XeroPLReportQueryDto {
  @ApiPropertyOptional({
    description:
      'Xero tenant IDs to consolidate. Omit to include all connected tenants.',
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

  @ApiPropertyOptional({ description: 'Period start (ISO date). Default: start of trailing 12 months.' })
  @IsOptional()
  @IsDateString()
  fromDate?: string;

  @ApiPropertyOptional({ description: 'Period end (ISO date). Default: today.' })
  @IsOptional()
  @IsDateString()
  toDate?: string;

  @ApiPropertyOptional({
    description:
      'Number of additional comparison periods (1–11). When set, response contains multiple period columns.',
    minimum: 0,
    maximum: 11,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(11)
  periods?: number;

  @ApiPropertyOptional({
    description: 'Period size when `periods` is set.',
    enum: ['MONTH', 'QUARTER', 'YEAR'],
  })
  @IsOptional()
  @IsIn(['MONTH', 'QUARTER', 'YEAR'])
  timeframe?: XeroPLTimeframe;

  @ApiPropertyOptional({ description: 'Filter by tracking category ID (Xero categoryID, applied per tenant).' })
  @IsOptional()
  @IsString()
  trackingCategoryID?: string;

  @ApiPropertyOptional({ description: 'Filter by tracking option ID.' })
  @IsOptional()
  @IsString()
  trackingOptionID?: string;

  @ApiPropertyOptional({ description: 'Use Xero standard layout (true) or organisation layout (false/default).' })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  standardLayout?: boolean;

  @ApiPropertyOptional({ description: 'If true, return cash-basis (payments-only) figures.' })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  paymentsOnly?: boolean;

  @ApiPropertyOptional({
    description:
      'Bypass the cache freshness window. The IMS cursor is still used, so refresh on unchanged data stays cheap.',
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
