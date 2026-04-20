import { ApiPropertyOptional } from '@nestjs/swagger';
import { EmailFolder, EmailMessageStatus } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
} from 'class-validator';

export class UpdateMessageDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isRead?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isStarred?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isPinned?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isFlagged?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isPrivate?: boolean;

  @ApiPropertyOptional({ enum: EmailFolder })
  @IsOptional()
  @IsEnum(EmailFolder)
  folder?: EmailFolder;

  @ApiPropertyOptional({ enum: EmailMessageStatus })
  @IsOptional()
  @IsEnum(EmailMessageStatus)
  status?: EmailMessageStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  assignedToId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  internalNote?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  crmEntityId?: string;
}

export class BulkUpdateMessagesDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsString({ each: true })
  messageIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isRead?: boolean;

  @ApiPropertyOptional({ enum: EmailFolder })
  @IsOptional()
  @IsEnum(EmailFolder)
  folder?: EmailFolder;
}
