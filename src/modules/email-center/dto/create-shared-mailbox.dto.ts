import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  SharedMailboxRole,
  SharedMailboxTaskBillingType,
  SharedMailboxType,
  TaskPriority,
  TaskStatus,
} from '@prisma/client';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateIf,
} from 'class-validator';

export class CreateSharedMailboxDto {
  @ApiProperty()
  @IsString()
  name!: string;

  @ApiProperty({ example: 'support@company.com' })
  @IsEmail()
  emailAddress!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: SharedMailboxType, default: SharedMailboxType.INTERNAL })
  @IsOptional()
  @IsEnum(SharedMailboxType)
  mailboxType?: SharedMailboxType;

  @ApiPropertyOptional({ description: 'Required for client shared mailboxes' })
  @ValidateIf((dto: CreateSharedMailboxDto) => dto.mailboxType === SharedMailboxType.CLIENT)
  @IsString()
  crmEntityId?: string;

  @ApiPropertyOptional({ description: 'Create a task for every received email' })
  @IsOptional()
  @IsBoolean()
  autoCreateTasks?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  defaultTaskAssigneeIds?: string[];

  @ApiPropertyOptional({ description: 'Due within N days of task creation' })
  @IsOptional()
  @IsInt()
  @Min(0)
  defaultTaskDueDays?: number;

  @ApiPropertyOptional({ enum: SharedMailboxTaskBillingType })
  @IsOptional()
  @IsEnum(SharedMailboxTaskBillingType)
  defaultTaskBillingType?: SharedMailboxTaskBillingType;

  @ApiPropertyOptional({ description: 'Default value for value-based tasks' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  defaultTaskValue?: number;

  @ApiPropertyOptional({ enum: TaskStatus })
  @IsOptional()
  @IsEnum(TaskStatus)
  defaultTaskStatus?: TaskStatus;

  @ApiPropertyOptional({ enum: TaskPriority })
  @IsOptional()
  @IsEnum(TaskPriority)
  defaultTaskPriority?: TaskPriority;
}

export class AddSharedMailboxMemberDto {
  @ApiProperty()
  @IsString()
  userId!: string;

  @ApiPropertyOptional({ enum: SharedMailboxRole, default: SharedMailboxRole.AGENT })
  @IsOptional()
  @IsEnum(SharedMailboxRole)
  role?: SharedMailboxRole;
}
