import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class MyobSelectCompanyDto {
  @ApiProperty({ description: 'MYOB company file ID (business ID from OAuth or file listing)' })
  @IsString()
  @IsNotEmpty()
  companyFileId!: string;

  @ApiProperty({ description: 'Full base URI for the MYOB company file API' })
  @IsString()
  @IsNotEmpty()
  companyFileUri!: string;

  @ApiPropertyOptional({ description: 'Display name for the company file' })
  @IsString()
  @IsOptional()
  companyFileName?: string;
}
