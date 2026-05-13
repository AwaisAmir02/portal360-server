import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsPositive,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

export class VerificationTypeItemDto {
  @ApiProperty({ example: 'private_company' })
  @IsString()
  @IsNotEmpty()
  type!: string;

  @ApiProperty({ example: 1, required: false, default: 1 })
  @IsInt()
  @Min(1)
  @IsOptional()
  quantity?: number;
}

export class CalculatePriceDto {
  @ApiProperty({ type: [VerificationTypeItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => VerificationTypeItemDto)
  verificationTypes!: VerificationTypeItemDto[];
}
