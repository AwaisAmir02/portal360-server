import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class MyobIgnoreTenantDto {
  @ApiProperty({ description: 'MYOB external ID of the company/contact to ignore' })
  @IsString()
  @IsNotEmpty()
  externalId!: string;

  @ApiPropertyOptional({ description: 'Resource type (default: Customers)', example: 'Customers' })
  @IsString()
  @IsOptional()
  resourceType?: string;
}

export class MyobRestoreTenantDto {
  @ApiProperty({ description: 'MYOB external ID of the company/contact to restore' })
  @IsString()
  @IsNotEmpty()
  externalId!: string;

  @ApiPropertyOptional({ description: 'Resource type (default: Customers)', example: 'Customers' })
  @IsString()
  @IsOptional()
  resourceType?: string;
}
