import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class CreateCrmLeadNoteDto {
  @ApiProperty({ example: 'Client requested revised proposal by Friday.' })
  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  content!: string;
}
