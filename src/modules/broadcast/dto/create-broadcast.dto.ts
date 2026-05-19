import {
  IsString,
  IsOptional,
  IsDateString,
  IsArray,
  ValidateNested,
  IsEmail,
  IsIn,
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
  @IsOptional()
  @IsString()
  subject?: string;

  @IsOptional()
  @IsIn(['EMAIL', 'MESSAGE'])
  channel?: 'EMAIL' | 'MESSAGE';

  @IsOptional()
  @IsString()
  accountId?: string;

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
