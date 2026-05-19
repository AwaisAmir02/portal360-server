import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsNotEmpty, IsString } from 'class-validator';

export class XeroTenantActionDto {
  @ApiProperty({ description: 'Xero tenant/organisation ID' })
  @IsString()
  @IsNotEmpty()
  tenantId!: string;
}

export class XeroTenantIgnoredDto {
  @ApiProperty({ description: 'Whether the tenant is ignored (excluded from sync)' })
  @IsBoolean()
  ignored!: boolean;
}
