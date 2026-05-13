import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class UpdatePersonalFileDto {
  @ApiPropertyOptional({ example: 'report.pdf' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  fileName?: string;

  @ApiPropertyOptional({ description: 'Target folder id for moving the file' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  folderId?: string;
}
