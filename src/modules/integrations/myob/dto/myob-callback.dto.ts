import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MinLength } from 'class-validator';

export class MyobCallbackDto {
  @ApiProperty({ description: 'Authorization code from MYOB redirect' })
  @IsString()
  @IsNotEmpty()
  code!: string;

  @ApiProperty({
    description: 'State value returned from /integrations/myob/authorize',
  })
  @IsString()
  @MinLength(8)
  state!: string;

  @ApiPropertyOptional({
    description:
      'Business ID provided by modern MYOB Business accounts in the OAuth callback. ' +
      'Required when the MYOB account does not return company files via the discovery endpoint.',
  })
  @IsString()
  @IsOptional()
  businessId?: string;
}
