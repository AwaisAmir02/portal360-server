import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class CreateXeroInvoiceLineDto {
  @IsString()
  @IsNotEmpty()
  description!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0.0001)
  quantity!: number;

  @Type(() => Number)
  @IsNumber()
  unitAmount!: number;

  @IsOptional()
  @IsString()
  accountCode?: string;

  @IsOptional()
  @IsString()
  taxType?: string;

  @IsOptional()
  @IsString()
  itemCode?: string;
}

export class CreateXeroInvoiceDto {
  @IsString()
  @IsNotEmpty()
  contactId!: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateXeroInvoiceLineDto)
  lineItems?: CreateXeroInvoiceLineDto[];

  /** Legacy single-line create (used when lineItems omitted). */
  @ValidateIf((o: CreateXeroInvoiceDto) => !o.lineItems?.length)
  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  amount?: number;

  @ValidateIf((o: CreateXeroInvoiceDto) => !o.lineItems?.length)
  @IsString()
  @IsNotEmpty()
  description?: string;

  @IsOptional()
  @IsDateString()
  date?: string;

  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @IsOptional()
  @IsString()
  reference?: string;

  @IsOptional()
  @IsIn(['DRAFT', 'SUBMITTED', 'AUTHORISED'])
  status?: 'DRAFT' | 'SUBMITTED' | 'AUTHORISED';
}
