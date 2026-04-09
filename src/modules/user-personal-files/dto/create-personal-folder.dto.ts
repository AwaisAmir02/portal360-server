import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class CreatePersonalFolderDto {
  @ApiPropertyOptional({ description: 'Parent folder id; omit for root' })
  @IsOptional()
  @IsString()
  parentId?: string | null;

  @ApiPropertyOptional({ example: 'Tax 2026' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name!: string;

  @ApiPropertyOptional({
    enum: ['slate', 'orange', 'red', 'amber', 'emerald', 'violet'],
  })
  @IsOptional()
  @IsString()
  colorKey?: string;

  @ApiPropertyOptional({ type: [String], description: 'Tag labels' })
  @IsOptional()
  tags?: string[];
}
