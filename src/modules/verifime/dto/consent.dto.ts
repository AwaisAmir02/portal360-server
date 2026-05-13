import { IsArray, IsString, ArrayMinSize } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ConsentDto {
  @ApiProperty({
    type: [String],
    description: 'Must include both: verification_checks and aml_ctf_terms',
    example: ['verification_checks', 'aml_ctf_terms'],
  })
  @IsArray()
  @IsString({ each: true })
  @ArrayMinSize(2)
  consents: string[];
}
