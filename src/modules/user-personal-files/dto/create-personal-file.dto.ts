import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class CreatePersonalFileDto {
  @ApiPropertyOptional({ example: 'report.pdf' })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  fileName!: string;

  @ApiPropertyOptional({
    description: 'Public or signed URL where the file is stored',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  fileUrl!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  mimeType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  sizeBytes?: number;
}
