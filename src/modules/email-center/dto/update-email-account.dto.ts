import { ApiPropertyOptional } from '@nestjs/swagger';
import { EmailSyncTimeframe } from '@prisma/client';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
} from 'class-validator';

export class UpdateEmailAccountDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  displayName?: string;

  @ApiPropertyOptional({
    description:
      'Optional shared mailbox id. Send empty string to unlink the account.',
  })
  @IsOptional()
  @IsString()
  sharedMailboxId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @ApiPropertyOptional({ enum: EmailSyncTimeframe })
  @IsOptional()
  @IsEnum(EmailSyncTimeframe)
  syncTimeframe?: EmailSyncTimeframe;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  syncFromDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  saveAttachments?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  orgVisible?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  orgVisibleClientMapped?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowOrgSend?: boolean;
}
