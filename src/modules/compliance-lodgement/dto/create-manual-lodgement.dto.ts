import { IsDateString, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateManualLodgementDto {
  @ApiProperty({ description: 'The entity ID to link this manual lodgement to' })
  @IsNotEmpty()
  @IsString()
  entityId!: string;

  @ApiProperty({ description: 'The code of the lodgement type (e.g. CUSTOM_BAS, TPAR_2026)' })
  @IsNotEmpty()
  @IsString()
  lodgementType!: string;

  @ApiProperty({ description: 'The human-readable name of the lodgement' })
  @IsNotEmpty()
  @IsString()
  lodgementName!: string;

  @ApiProperty({ description: 'The government or regulatory agency' })
  @IsNotEmpty()
  @IsString()
  agency!: string;

  @ApiProperty({ description: 'The frequency of the lodgement (e.g. MONTHLY, ANNUAL, EVENT_BASED)' })
  @IsNotEmpty()
  @IsString()
  frequency!: string;

  @ApiPropertyOptional({ description: 'The state jurisdiction if applicable' })
  @IsOptional()
  @IsString()
  jurisdiction?: string;

  @ApiPropertyOptional({ description: 'The due date as an ISO date string' })
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional({ description: 'Notes or internal details' })
  @IsOptional()
  @IsString()
  notes?: string;
}
