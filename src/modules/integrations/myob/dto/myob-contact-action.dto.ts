import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class MyobCreateContactDto {
  @ApiProperty({ description: 'MYOB contact UID to create a mapping for' })
  @IsString()
  @IsNotEmpty()
  externalId!: string;

  @ApiPropertyOptional({ description: 'Resource type (default: Customers)', example: 'Customers' })
  @IsString()
  @IsOptional()
  resourceType?: string;

  @ApiPropertyOptional({ description: 'Optional notes about this mapping' })
  @IsString()
  @IsOptional()
  notes?: string;
}

export class MyobMapContactDto {
  @ApiProperty({ description: 'MYOB contact UID to link' })
  @IsString()
  @IsNotEmpty()
  externalId!: string;

  @ApiProperty({ description: 'Internal CRM lead ID to link this MYOB contact to' })
  @IsString()
  @IsNotEmpty()
  crmLeadId!: string;

  @ApiPropertyOptional({ description: 'Resource type (default: Customers)', example: 'Customers' })
  @IsString()
  @IsOptional()
  resourceType?: string;
}

export class MyobCreateOrgsDto {
  @ApiProperty({
    type: [String],
    description: 'Array of MYOB contact UIDs to bulk-register as pending mappings',
    example: ['abc-123', 'def-456'],
  })
  @IsArray()
  @IsNotEmpty()
  externalIds!: string[];

  @ApiPropertyOptional({ description: 'Resource type for all contacts (default: Customers)', example: 'Customers' })
  @IsString()
  @IsOptional()
  resourceType?: string;
}
