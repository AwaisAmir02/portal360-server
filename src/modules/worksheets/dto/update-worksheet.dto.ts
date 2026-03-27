import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class UpdateWorksheetDto {
  @ApiPropertyOptional({ example: 'Q2 Delivery Board - Updated' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name?: string;

  @ApiPropertyOptional({ example: 'Updated details for worksheet' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;
}
