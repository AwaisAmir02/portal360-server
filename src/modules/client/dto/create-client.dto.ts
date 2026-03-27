import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateClientDto {
  @ApiProperty({
    example: 'Acme Corp',
    description: 'Company / tenant display name',
  })
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  name!: string;

  @ApiProperty({
    example: 'clxxxxxxxxxxxxxxxxxxxxxxxx',
    description:
      'Plan from GET /billing/plans; trial subscription is created with this plan.',
  })
  @IsNotEmpty()
  @IsString()
  @MinLength(10)
  @MaxLength(40)
  planId!: string;

  @ApiPropertyOptional({ example: 'acme-corp' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  slug?: string;
}
