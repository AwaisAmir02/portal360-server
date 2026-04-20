import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EmailAccountProvider, EmailSyncTimeframe } from '@prisma/client';
import {
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
} from 'class-validator';

export class CreateEmailAccountDto {
  @ApiProperty({ enum: EmailAccountProvider })
  @IsEnum(EmailAccountProvider)
  provider!: EmailAccountProvider;

  @ApiProperty({ example: 'john@example.com' })
  @IsEmail()
  emailAddress!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  displayName?: string;

  @ApiProperty({ description: 'OAuth access token or IMAP password' })
  @IsString()
  accessToken!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  refreshToken?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @ApiPropertyOptional({ description: 'Link to a shared mailbox' })
  @IsOptional()
  @IsString()
  sharedMailboxId?: string;

  @ApiPropertyOptional({ enum: EmailSyncTimeframe })
  @IsOptional()
  @IsEnum(EmailSyncTimeframe)
  syncTimeframe?: EmailSyncTimeframe;

  @ApiPropertyOptional({
    description: 'Required when syncTimeframe is CUSTOM. Emails before this date are skipped.',
  })
  @IsOptional()
  @IsDateString()
  syncFromDate?: string;

  @ApiPropertyOptional({ description: 'Save attachments from synced emails' })
  @IsOptional()
  @IsBoolean()
  saveAttachments?: boolean;

  @ApiPropertyOptional({ description: 'Make the full mailbox visible to the organization' })
  @IsOptional()
  @IsBoolean()
  orgVisible?: boolean;

  @ApiPropertyOptional({
    description: 'When orgVisible is false, expose only messages mapped to clients',
  })
  @IsOptional()
  @IsBoolean()
  orgVisibleClientMapped?: boolean;

  @ApiPropertyOptional({
    description: 'Allow other organization users to send using this mailbox',
  })
  @IsOptional()
  @IsBoolean()
  allowOrgSend?: boolean;
}
