import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class AddAttachmentDto {
  @ApiProperty({ example: 'https://cdn.portal360.com/files/screenshot.png' })
  @IsUrl({ require_protocol: true })
  @MaxLength(2048)
  fileUrl!: string;

  @ApiProperty({ example: 'screenshot.png' })
  @IsString()
  @MaxLength(255)
  fileName!: string;

  @ApiPropertyOptional({ example: 'image/png' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  mimeType?: string;

  @ApiPropertyOptional({ example: 182993 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(250_000_000)
  sizeBytes?: number;
}
