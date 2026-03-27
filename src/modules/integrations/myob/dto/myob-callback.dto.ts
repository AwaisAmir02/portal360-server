import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MinLength } from 'class-validator';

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
}
