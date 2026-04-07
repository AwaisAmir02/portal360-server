import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  ValidateNested,
} from 'class-validator';
import { CreatePersonalFileDto } from './create-personal-file.dto';

export class BatchCreatePersonalFilesDto {
  @ApiProperty({ type: [CreatePersonalFileDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => CreatePersonalFileDto)
  files!: CreatePersonalFileDto[];
}
