import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MinLength } from 'class-validator';

export class QuickbooksCallbackDto {
  @ApiProperty({ description: 'Authorization code from Intuit redirect' })
  @IsString()
  @IsNotEmpty()
  code!: string;

  @ApiProperty({ description: 'State from /integrations/quickbooks/authorize' })
  @IsString()
  @MinLength(8)
  state!: string;

  @ApiProperty({ description: 'Company realm id (must match Intuit redirect)' })
  @IsString()
  @IsNotEmpty()
  realmId!: string;
}
