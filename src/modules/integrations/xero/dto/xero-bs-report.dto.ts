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

export type XeroBSTimeframe = 'MONTH' | 'QUARTER' | 'YEAR';

/**
 * Query parameters for the consolidated Balance Sheet report.
 *
 * Mirrors Xero's `ReportBalanceSheet` endpoint — same point-in-time semantics
 * (single `date` rather than from/to) — but adds `tenantIds` for multi-file
 * consolidation. Comparison `periods` walk **backwards** from `date`.
 *
 *   GET /integrations/xero/dashboard/reports/balance-sheet
 *     ?tenantIds=t1,t2&date=2026-06-30&periods=3&timeframe=MONTH
 */
export class XeroBSReportQueryDto {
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

  @ApiPropertyOptional({ description: 'Point-in-time balance date (ISO date). Default: today.' })
  @IsOptional()
  @IsDateString()
  date?: string;

  @ApiPropertyOptional({
    description:
      'Number of comparison periods (1–11), walking BACKWARDS from `date`. When set, response contains multiple period columns.',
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
  timeframe?: XeroBSTimeframe;

  @ApiPropertyOptional({ description: 'Filter by tracking option ID (1).' })
  @IsOptional()
  @IsString()
  trackingOptionID1?: string;

  @ApiPropertyOptional({ description: 'Filter by tracking option ID (2).' })
  @IsOptional()
  @IsString()
  trackingOptionID2?: string;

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
