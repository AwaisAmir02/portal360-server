import { IsString, IsOptional } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class FinalizeDto {
  @ApiPropertyOptional({ description: 'VerifiMe organisation code' })
  @IsOptional()
  @IsString()
  verifimeOrgCode?: string;
}
