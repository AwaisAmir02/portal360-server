import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';

export class AddTaskBillingItemDto {
  @ApiProperty({
    description: 'Billing item ID',
    example: '69e9b009884535961f229b48',
  })
  @IsString()
  @IsNotEmpty()
  billingItemId: string;

  @ApiProperty({
    description: 'Quantity of the billing item',
    example: 1,
    default: 1,
  })
  @IsNumber()
  @Min(1)
  quantity: number;

  @ApiPropertyOptional({
    description: 'Discount amount',
    example: 0,
    default: 0,
  })
  @IsNumber()
  @IsOptional()
  @Min(0)
  discount?: number;
}
