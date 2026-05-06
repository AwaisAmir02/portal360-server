import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

export class OrderVerificationTypeItemDto {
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

export class CreateOrderDto {
  @ApiProperty({ description: 'CRM entity ID being verified' })
  @IsString()
  @IsNotEmpty()
  crmEntityId!: string;

  @ApiProperty({ description: 'End client email (receives VerifiMe invite)' })
  @IsEmail()
  endClientEmail!: string;

  @ApiPropertyOptional({ description: 'End client full name' })
  @IsString()
  @IsOptional()
  endClientName?: string;

  @ApiPropertyOptional({ description: 'End client phone number' })
  @IsString()
  @IsOptional()
  endClientPhone?: string;

  @ApiProperty({ type: [OrderVerificationTypeItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => OrderVerificationTypeItemDto)
  verificationTypes!: OrderVerificationTypeItemDto[];
}
