import {
  IsString,
  IsOptional,
  IsDateString,
  IsArray,
  ValidateNested,
  IsEmail,
} from 'class-validator';
import { Type } from 'class-transformer';

class BroadcastRecipientInputDto {
  @IsOptional()
  @IsString()
  entityId?: string;

  @IsEmail()
  email!: string;

  @IsOptional()
  @IsString()
  name?: string;
}

export class CreateBroadcastDto {
  @IsString()
  subject!: string;

  @IsString()
  bodyHtml!: string;

  @IsOptional()
  @IsString()
  bodyText?: string;

  @IsOptional()
  @IsDateString()
  scheduledAt?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BroadcastRecipientInputDto)
  recipients!: BroadcastRecipientInputDto[];
}
