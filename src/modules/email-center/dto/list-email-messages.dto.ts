import { ApiPropertyOptional } from '@nestjs/swagger';
import { EmailFolder } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class ListEmailMessagesDto {
  @ApiPropertyOptional({ enum: EmailFolder, default: EmailFolder.INBOX })
  @IsOptional()
  @IsEnum(EmailFolder)
  folder?: EmailFolder = EmailFolder.INBOX;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  accountId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  sharedMailboxId?: string;

  @ApiPropertyOptional({ enum: ['all', 'accounts', 'shared'] })
  @IsOptional()
  @IsIn(['all', 'accounts', 'shared'])
  mailboxScope?: 'all' | 'accounts' | 'shared';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  tagId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  q?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  unreadOnly?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  starredOnly?: boolean;

  @ApiPropertyOptional({ enum: ['receivedAt', 'fromAddress', 'subject'] })
  @IsOptional()
  @IsIn(['receivedAt', 'fromAddress', 'subject'])
  sortBy?: 'receivedAt' | 'fromAddress' | 'subject';

  @ApiPropertyOptional({ enum: ['asc', 'desc'] })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDir?: 'asc' | 'desc';

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number = 30;
}
