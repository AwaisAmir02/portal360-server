import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class DisconnectXeroDto {
  @ApiPropertyOptional({ description: 'Tenant ID to disconnect; omit to disconnect all' })
  @IsOptional()
  @IsString()
  tenantId?: string;
}
