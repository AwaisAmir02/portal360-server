import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, MaxLength, MinLength, Min, Max } from 'class-validator';

export class CreateShareLinkDto {
  @ApiPropertyOptional({
    description: 'Optional password recipients must enter to open the link',
  })
  @IsOptional()
  @IsString()
  @MinLength(4)
  @MaxLength(200)
  password?: string;

  @ApiPropertyOptional({ description: 'Link lifetime in days (1–30)', default: 7 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  ttlDays?: number;
}
