import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class CreateWorksheetDto {
  @ApiProperty({ example: 'Q2 Delivery Board' })
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name!: string;

  @ApiPropertyOptional({ example: 'Execution plan for Q2 roadmap items' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;
}
