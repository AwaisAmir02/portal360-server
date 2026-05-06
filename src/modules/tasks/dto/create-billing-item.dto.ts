import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';

export class CreateBillingItemDto {
  @ApiProperty({
    description: 'Name of the billing item',
    example: 'Company Branded T-Shirt Small Black',
  })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiPropertyOptional({
    description: 'Description of the billing item',
    example: 'Check out our website for other offers!',
  })
  @IsString()
  @IsOptional()
  description?: string;

  @ApiProperty({
    description: 'Unit price of the billing item',
    example: 40,
  })
  @IsNumber()
  @Min(0)
  unitPrice: number;

  @ApiPropertyOptional({
    description: 'Account code for accounting integration',
    example: '200',
  })
  @IsString()
  @IsOptional()
  accountCode?: string;

  @ApiPropertyOptional({
    description: 'Tax type',
    example: 'OUTPUT',
    default: 'OUTPUT',
  })
  @IsString()
  @IsOptional()
  taxType?: string;
}
