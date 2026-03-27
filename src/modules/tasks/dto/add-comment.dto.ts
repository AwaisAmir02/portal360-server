import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class AddCommentDto {
  @ApiProperty({ example: 'I have completed the first draft.' })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  content!: string;
}
