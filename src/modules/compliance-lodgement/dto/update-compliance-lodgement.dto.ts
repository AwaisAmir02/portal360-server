import { IsDateString, IsIn, IsOptional, IsString } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateComplianceLodgementDto {
  @ApiPropertyOptional({ description: 'Status of the lodgement: ACTIVE, INACTIVE, NOT_APPLICABLE', enum: ['ACTIVE', 'INACTIVE', 'NOT_APPLICABLE'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE', 'NOT_APPLICABLE'])
  status?: string;

  @ApiPropertyOptional({ description: 'Due date as an ISO date string' })
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional({ description: 'Start date of the reporting period as an ISO date string' })
  @IsOptional()
  @IsDateString()
  periodStart?: string;

  @ApiPropertyOptional({ description: 'End date of the reporting period as an ISO date string' })
  @IsOptional()
  @IsDateString()
  periodEnd?: string;

  @ApiPropertyOptional({ description: 'Date when the return was lodged as an ISO date string' })
  @IsOptional()
  @IsDateString()
  lodgedAt?: string;

  @ApiPropertyOptional({ description: 'Notes regarding the lodgement' })
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ description: 'Reference or confirmation number of the lodgement' })
  @IsOptional()
  @IsString()
  referenceNumber?: string;
}
