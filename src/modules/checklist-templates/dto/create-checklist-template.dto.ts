import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsString, MaxLength, MinLength } from 'class-validator';

export class CreateChecklistTemplateDto {
  @ApiProperty({ example: 'Monthly close' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiProperty({ example: ['Reconcile bank', 'Post journals', 'Review GST'], type: [String] })
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  items!: string[];
}
