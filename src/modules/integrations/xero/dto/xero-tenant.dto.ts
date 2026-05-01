import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsNotEmpty } from 'class-validator';

export class XeroTenantActionDto {
  @ApiProperty({ description: 'Xero tenant/organisation ID' })
  @IsString()
  @IsNotEmpty()
  tenantId!: string;
}
