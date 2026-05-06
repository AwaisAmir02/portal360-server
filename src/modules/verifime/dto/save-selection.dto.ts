import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMinSize,
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
} from 'class-validator';

export class SaveSelectionDto {
  @ApiProperty({ description: 'CRM entity ID the suggestion belongs to' })
  @IsString()
  @IsNotEmpty()
  crmEntityId!: string;

  @ApiPropertyOptional({ description: 'Name of the analyzed document' })
  @IsString()
  @IsOptional()
  documentName?: string;

  @ApiPropertyOptional({ description: 'Verification types suggested by AI', type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  suggestedVerifications?: string[];

  @ApiProperty({ description: 'Verification types selected by user', type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  selectedVerifications!: string[];
}
