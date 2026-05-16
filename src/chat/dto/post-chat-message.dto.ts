import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

class ChatAttachmentDto {
  @ApiProperty({ example: 'report.pdf' })
  @IsString()
  @MaxLength(255)
  fileName!: string;

  @ApiProperty({ example: 'https://cdn.example.com/files/report.pdf' })
  @IsString()
  @MaxLength(5000)
  fileUrl!: string;

  @ApiPropertyOptional({ example: 'application/pdf' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  mimeType?: string;

  @ApiPropertyOptional({ example: 283749 })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  sizeBytes?: number;
}

export class PostChatMessageDto {
  @ApiProperty({ example: 'Hello team' })
  @IsString()
  @MaxLength(4000)
  body!: string;

  @ApiPropertyOptional({
    enum: ['text', 'file', 'voice'],
    description: 'Optional semantic message type for rich composer payloads.',
  })
  @IsOptional()
  @IsString()
  @IsIn(['text', 'file', 'voice'])
  messageType?: 'text' | 'file' | 'voice';

  @ApiPropertyOptional({
    type: [ChatAttachmentDto],
    description: 'Optional file or voice attachments that the frontend can render.',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ChatAttachmentDto)
  attachments?: ChatAttachmentDto[];

  @ApiPropertyOptional({
    example: 'general',
    description: 'Logical room; default `general`.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  roomKey?: string;

  @ApiPropertyOptional({
    description: 'ID of the message being replied to (for threaded replies).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(36)
  replyToId?: string;
}
