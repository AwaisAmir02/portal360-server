import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class ReleaseExternalAccountDto {
  @ApiProperty({
    example: 'quickbooks:company-123',
    description: 'Scoped external account identifier to unlock',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  accountId!: string;

  @ApiProperty({
    example: 'usr_123',
    description: 'Authenticated Portal360 user releasing the lock',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  userId!: string;

  @ApiPropertyOptional({
    example: false,
    description: 'When true, an ADMIN can force release the lock',
  })
  @IsOptional()
  @IsBoolean()
  force?: boolean;
}
