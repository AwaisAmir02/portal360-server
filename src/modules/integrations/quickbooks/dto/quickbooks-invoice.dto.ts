import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class QuickbooksCustomerRefDto {
  @ApiProperty({ description: 'QuickBooks Customer Id' })
  @IsString()
  @IsNotEmpty()
  externalId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;
}

export class QuickbooksLineItemDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  description!: string;

  @ApiProperty()
  @IsNumber()
  quantity!: number;

  @ApiProperty()
  @IsNumber()
  unitAmount!: number;

  @ApiPropertyOptional({ description: 'QB Item Id (default "1")' })
  @IsOptional()
  @IsString()
  itemRef?: string;

  @ApiPropertyOptional({ description: 'QB TaxCode ref (default "TAX")' })
  @IsOptional()
  @IsString()
  taxCodeRef?: string;
}

export class CreateQuickbooksInvoiceDto {
  @ApiProperty({ type: QuickbooksCustomerRefDto })
  @ValidateNested()
  @Type(() => QuickbooksCustomerRefDto)
  customer!: QuickbooksCustomerRefDto;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  invoiceNumber!: string;

  @ApiProperty({ example: '2024-01-15' })
  @IsDateString()
  invoiceDate!: string;

  @ApiProperty({ example: '2024-02-15' })
  @IsDateString()
  dueDate!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ type: [QuickbooksLineItemDto] })
  @ValidateNested({ each: true })
  @Type(() => QuickbooksLineItemDto)
  lineItems!: QuickbooksLineItemDto[];
}
