import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class StartExternalAccountDto {
  @ApiProperty({
    example: 'quickbooks:company-123',
    description: 'Scoped external account identifier to lock',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  accountId!: string;

  @ApiProperty({
    example: 'usr_123',
    description: 'Authenticated Portal360 user requesting the lock',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  userId!: string;
}
