import { IsDateString, IsEnum, IsObject, IsOptional, IsString } from 'class-validator';
import { CrmActivityStatusV2 } from '@prisma/client';

export class UpdateActivityDto {
  @IsOptional()
  @IsEnum(CrmActivityStatusV2)
  status?: CrmActivityStatusV2;

  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  subject?: string;

  @IsOptional()
  @IsString()
  body?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsString()
  content?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @IsOptional()
  @IsDateString()
  happenedAt?: string;

  @IsOptional()
  @IsDateString()
  meetingDate?: string;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
