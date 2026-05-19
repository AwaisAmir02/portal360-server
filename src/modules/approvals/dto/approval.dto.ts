import { IsBoolean, IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { ApprovalRule } from '@prisma/client';

export class VoteApprovalDto {
  @IsBoolean()
  approved!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string;
}

export class CancelApprovalDto {
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;
}

export class TransitionTaskStatusDto {
  @IsString()
  customStatusId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;

  @IsOptional()
  @IsEnum(ApprovalRule)
  approvalRule?: ApprovalRule;
}
