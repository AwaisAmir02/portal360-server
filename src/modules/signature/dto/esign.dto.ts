import {
  IsString,
  IsOptional,
  IsArray,
  IsBoolean,
  IsNumber,
  IsEmail,
  ValidateNested,
  IsEnum,
  Min,
  Max,
} from 'class-validator';
import { ESignDocumentStatus } from '@prisma/client';
import { Type, Transform, plainToInstance } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';


export class FieldPositionDto {
  @ApiPropertyOptional() @IsOptional() @IsNumber() page?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() x?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() y?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() width?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() height?: number;
}

export class SignatureFieldDto {
  @ApiPropertyOptional() @IsOptional() @IsString() fieldId?: string;
  @ApiProperty() @IsString() label: string;
  @ApiPropertyOptional() @IsOptional() @IsString() type?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() required?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsEmail() assignedTo?: string;
  @ApiPropertyOptional() @IsOptional() @ValidateNested() @Type(() => FieldPositionDto) position?: FieldPositionDto;
}

export class SignerDto {
  @ApiProperty() @IsString() name: string;
  @ApiProperty() @IsEmail() email: string;
  @ApiPropertyOptional() @IsOptional() @IsString() role?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() order?: number;
}


export class CreateDocumentDto {
  @ApiProperty() @IsString() title: string;
  @ApiPropertyOptional() @IsOptional() @IsString() description?: string;
  @ApiPropertyOptional({ description: 'Existing File Center file id to use as the PDF source' })
  @IsOptional()
  @IsString()
  sourceFileId?: string;

  @ApiProperty({ type: () => [SignerDto] })
  @Transform(({ value }) => {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return Array.isArray(parsed) ? plainToInstance(SignerDto, parsed) : parsed;
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SignerDto)
  signers: SignerDto[];

  @ApiPropertyOptional({ type: () => [SignatureFieldDto] })
  @IsOptional()
  @Transform(({ value }) => {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return Array.isArray(parsed) ? plainToInstance(SignatureFieldDto, parsed) : parsed;
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SignatureFieldDto)
  fields?: SignatureFieldDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  signingOrder?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => (value ? parseInt(value, 10) : undefined))
  @IsNumber()
  @Min(1)
  expiryDays?: number;

  @ApiPropertyOptional() @IsOptional() @IsString() message?: string;
}


export class SendDocumentDto {
  @ApiPropertyOptional() @IsOptional() @IsString() message?: string;
}


export class CompletedFieldDto {
  @ApiProperty() @IsString() fieldId: string;
  @ApiProperty() @IsString() type: string;
  @ApiPropertyOptional() @IsOptional() @IsString() value?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() signatureDataUrl?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() page?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() x?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() y?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() width?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() height?: number;
}

export class SubmitSignatureDto {
  @ApiProperty({ type: () => [CompletedFieldDto] })
  @Transform(({ value }) => (typeof value === 'string' ? JSON.parse(value) : value))
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CompletedFieldDto)
  fields: CompletedFieldDto[];
}


export class DeclineDocumentDto {
  @ApiPropertyOptional() @IsOptional() @IsString() reason?: string;
}


export class VoidDocumentDto {
  @ApiPropertyOptional() @IsOptional() @IsString() reason?: string;
}


export class ListDocumentsQueryDto {
  @ApiPropertyOptional() @IsOptional() @Transform(({ value }) => parseInt(value, 10)) @IsNumber() @Min(1) page?: number = 1;
  @ApiPropertyOptional() @IsOptional() @Transform(({ value }) => parseInt(value, 10)) @IsNumber() @Min(1) @Max(100) limit?: number = 20;
  @ApiPropertyOptional({ enum: ESignDocumentStatus }) @IsOptional() @IsEnum(ESignDocumentStatus) status?: ESignDocumentStatus;
  @ApiPropertyOptional() @IsOptional() @IsString() search?: string;
}

export class ESignConsentDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  agreed!: boolean;
}

export class AccessCodeDto {
  @ApiProperty()
  @IsString()
  code!: string;
}

export class OtpVerifyDto {
  @ApiProperty()
  @IsString()
  code!: string;
}

export class ExtendExpiryDto {
  @ApiProperty({ description: 'New expiry date (ISO 8601)' })
  @IsString()
  expiresAt!: string;
}

export class DelegateDto {
  @ApiProperty()
  @IsString()
  name!: string;

  @ApiProperty()
  @IsEmail()
  email!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}

export class RemindSignerDto {
  @ApiProperty({ description: 'Signer id to remind' })
  @IsString()
  signerId!: string;
}
