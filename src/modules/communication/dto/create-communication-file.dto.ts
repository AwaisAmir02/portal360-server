import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  Min,
} from 'class-validator';

export class CreateCommunicationFileDto {
  @ApiProperty({
    example: 'https://storage.example.com/brief.pdf',
    description: 'External URL, existing Portal360 asset URL, or data URL.',
  })
  @IsString()
  @MinLength(8)
  @MaxLength(5_000_000)
  fileUrl!: string;

  @ApiProperty({ example: 'brief.pdf' })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  fileName!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  mimeType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  sizeBytes?: number;
}
