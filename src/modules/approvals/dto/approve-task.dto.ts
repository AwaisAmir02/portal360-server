import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class ApproveTaskDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  isApproved!: boolean;

  @ApiPropertyOptional({ example: 'Missing required documents' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  rejectionComment?: string;
}