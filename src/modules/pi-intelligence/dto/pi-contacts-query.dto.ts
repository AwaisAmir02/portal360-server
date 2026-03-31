import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';

export class PiContactsQueryDto {
  @ApiPropertyOptional({
    enum: ['all', 'unmapped', 'mapped', 'ignored'],
    default: 'all',
  })
  @IsOptional()
  @IsIn(['all', 'unmapped', 'mapped', 'ignored'])
  filter?: 'all' | 'unmapped' | 'mapped' | 'ignored';

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 25 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}
