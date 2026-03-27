import { ApiPropertyOptional } from '@nestjs/swagger';
import { CrmLeadStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

export class ListCrmLeadsQueryDto {
  @ApiPropertyOptional({ enum: CrmLeadStatus })
  @IsOptional()
  @IsEnum(CrmLeadStatus)
  status?: CrmLeadStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  assignedToUserId?: string;

  @ApiPropertyOptional({ description: 'Search title, company, email' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;
}
