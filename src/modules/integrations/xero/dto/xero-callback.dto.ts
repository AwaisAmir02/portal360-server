import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MinLength } from 'class-validator';

export class XeroCallbackDto {
  @ApiProperty({ description: 'Authorization code from Xero redirect' })
  @IsString()
  @IsNotEmpty()
  code!: string;

  @ApiProperty({
    description: 'State value returned from /integrations/xero/authorize',
  })
  @IsString()
  @MinLength(8)
  state!: string;
}
