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

export type XeroTxKind = 'BANK' | 'INVOICES';

export type XeroTxSortField = 'date' | 'amount' | 'contact' | 'tenant';
export type XeroTxSortDir = 'asc' | 'desc';

/**
 * Query parameters for the consolidated Transaction Report.
 *
 * Two flavours selected by `kind`:
 *   - BANK     → bank transactions (matches the "View All" on the dashboard's
 *                Recent Bank Transactions card).
 *   - INVOICES → AR + AP invoices (matches the "View All" on Recent Invoices).
 *
 *   GET /integrations/xero/dashboard/reports/transactions
 *     ?kind=BANK&tenantIds=t1,t2&fromDate=2026-01-01&toDate=2026-06-30
 *     &page=1&pageSize=50&sortBy=date&sortDir=desc
 *     &status=AUTHORISED&type=SPEND&search=stripe
 */
export class XeroTxReportQueryDto {
  @ApiPropertyOptional({
    description: 'Which transaction kind to report on.',
    enum: ['BANK', 'INVOICES'],
    default: 'BANK',
  })
  @IsOptional()
  @IsIn(['BANK', 'INVOICES'])
  kind?: XeroTxKind;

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

  @ApiPropertyOptional({ description: 'Date range start (ISO). Default: 90 days ago.' })
  @IsOptional()
  @IsDateString()
  fromDate?: string;

  @ApiPropertyOptional({ description: 'Date range end (ISO). Default: today.' })
  @IsOptional()
  @IsDateString()
  toDate?: string;

  @ApiPropertyOptional({
    description:
      'Bypass the cache freshness window. Used when the user explicitly requests a refresh.',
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

  // ─── Filters ────────────────────────────────────────────────────────────
  // Different shapes per `kind`; the service ignores irrelevant filters.

  @ApiPropertyOptional({
    description:
      'BANK: SPEND / RECEIVE / SPEND-OVERPAYMENT / SPEND-PREPAYMENT / RECEIVE-OVERPAYMENT / RECEIVE-PREPAYMENT. INVOICES: ACCREC / ACCPAY.',
  })
  @IsOptional()
  @IsString()
  type?: string;

  @ApiPropertyOptional({
    description:
      'INVOICES: DRAFT / SUBMITTED / AUTHORISED / PAID / VOIDED / DELETED. BANK has no Status filter (it has IsReconciled).',
  })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({ description: 'BANK only: filter by reconciliation state.' })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  isReconciled?: boolean;

  @ApiPropertyOptional({ description: 'Substring match against contact name + reference/invoice number.' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: 'Minimum amount (absolute value).' })
  @IsOptional()
  @Type(() => Number)
  amountMin?: number;

  @ApiPropertyOptional({ description: 'Maximum amount (absolute value).' })
  @IsOptional()
  @Type(() => Number)
  amountMax?: number;

  // ─── Sort + paginate ─────────────────────────────────────────────────────

  @ApiPropertyOptional({
    description: 'Sort field.',
    enum: ['date', 'amount', 'contact', 'tenant'],
    default: 'date',
  })
  @IsOptional()
  @IsIn(['date', 'amount', 'contact', 'tenant'])
  sortBy?: XeroTxSortField;

  @ApiPropertyOptional({
    description: 'Sort direction.',
    enum: ['asc', 'desc'],
    default: 'desc',
  })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDir?: XeroTxSortDir;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 500 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  pageSize?: number;
}
