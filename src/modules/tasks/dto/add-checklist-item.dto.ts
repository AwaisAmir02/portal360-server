import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class AddChecklistItemDto {
  @ApiProperty({ example: 'Gather all dependency updates' })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  text!: string;
}
