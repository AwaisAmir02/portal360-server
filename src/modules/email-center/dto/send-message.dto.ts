import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsDateString,
  IsEmail,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

class SendAttachmentDto {
  @ApiProperty()
  @IsString()
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  contentType?: string;

  @ApiProperty()
  @IsString()
  contentBase64!: string;
}

export class SendMessageDto {
  @ApiProperty()
  @IsString()
  accountId!: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @IsEmail({}, { each: true })
  to!: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsEmail({}, { each: true })
  cc?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsEmail({}, { each: true })
  bcc?: string[];

  @ApiProperty()
  @IsString()
  subject!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  bodyHtml?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  bodyText?: string;

  @ApiPropertyOptional({ description: 'Reply to this message id' })
  @IsOptional()
  @IsString()
  replyToMessageId?: string;

  @ApiPropertyOptional({ description: 'CRM entity required for scheduled sends' })
  @IsOptional()
  @IsString()
  crmEntityId?: string;

  @ApiPropertyOptional({ description: 'Signature id to append' })
  @IsOptional()
  @IsString()
  signatureId?: string;

  @ApiPropertyOptional({ description: 'Schedule send (ISO datetime)' })
  @IsOptional()
  @IsDateString()
  scheduledAt?: string;

  @ApiPropertyOptional({ description: 'File URLs to attach' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  attachmentUrls?: string[];

  @ApiPropertyOptional({ type: [SendAttachmentDto], description: 'Files to attach' })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SendAttachmentDto)
  attachmentFiles?: SendAttachmentDto[];
}
