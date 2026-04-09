import {
  IsDateString,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
} from 'class-validator';
import { CrmActivityStatusV2, CrmActivityTypeV2 } from '@prisma/client';

export class CreateActivityDto {
  @IsString()
  entityId!: string;

  @IsOptional()
  @IsString()
  contactId?: string;

  @IsEnum(CrmActivityTypeV2)
  type!: CrmActivityTypeV2;

  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsString()
  content?: string;

  @IsOptional()
  @IsString()
  subject?: string;

  @IsOptional()
  @IsString()
  body?: string;

  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @IsOptional()
  @IsDateString()
  meetingDate?: string;

  @IsOptional()
  @IsEnum(CrmActivityStatusV2)
  status?: CrmActivityStatusV2;

  @IsOptional()
  @IsDateString()
  happenedAt?: string;

  /** e.g. `{ "source": "communication_center", "kind": "reminder" }` */
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
