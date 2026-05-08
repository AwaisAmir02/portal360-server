import { IsArray, IsString, IsOptional } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class RunCheckDto {
  @ApiPropertyOptional({
    type: [String],
    description: 'Verification check types to run. Falls back to schedule selection if omitted.',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  checkTypes?: string[];
}

export class ListResultsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  page?: number;

  @ApiPropertyOptional()
  @IsOptional()
  limit?: number;

  @ApiPropertyOptional()
  @IsOptional()
  status?: string;
}
