import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  MinLength,
  Min,
} from 'class-validator';

export class CreateCommunicationFileDto {
  @ApiProperty({ example: 'https://storage.example.com/brief.pdf' })
  @IsString()
  @MinLength(8)
  @MaxLength(4000)
  @IsUrl({ require_tld: false })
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
