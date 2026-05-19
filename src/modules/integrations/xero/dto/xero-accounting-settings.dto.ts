import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdateXeroAccountingSettingsDto {
  @ApiPropertyOptional({ description: 'Default revenue account code for sales invoices (ACCREC)' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  revenueAccountCode?: string;

  @ApiPropertyOptional({ description: 'Default expense account code for bills (ACCPAY)' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  expenseAccountCode?: string;

  @ApiPropertyOptional({ description: 'Default bank account code when recording payments' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  paymentAccountCode?: string;

  @ApiPropertyOptional({ description: 'Default tax type for sales line items' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  defaultSalesTaxType?: string;

  @ApiPropertyOptional({ description: 'Default tax type for purchase line items' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  defaultPurchaseTaxType?: string;
}
