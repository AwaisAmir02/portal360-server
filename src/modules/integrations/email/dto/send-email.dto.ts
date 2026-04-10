import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class SendEmailDto {
  @ApiProperty({ enum: ['GMAIL', 'OUTLOOK'] })
  @IsIn(['GMAIL', 'OUTLOOK'])
  provider!: 'GMAIL' | 'OUTLOOK';

  @ApiProperty({ example: 'client@example.com' })
  @IsString()
  @MaxLength(2000)
  /** Comma-separated allowed; split server-side. */
  to!: string;

  @ApiProperty({ required: false, example: 'ops@example.com, manager@example.com' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  /** Comma-separated allowed; split server-side. */
  cc?: string;

  @ApiProperty({ required: false, example: 'audit@example.com' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  /** Comma-separated allowed; split server-side. */
  bcc?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(998)
  subject!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500_000)
  bodyText?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500_000)
  bodyHtml?: string;
}
