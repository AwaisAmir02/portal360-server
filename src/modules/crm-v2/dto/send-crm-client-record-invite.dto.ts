import { IsEmail, IsOptional, IsString } from 'class-validator';

export class SendCrmClientRecordInviteDto {
  @IsEmail()
  email!: string;

  /** Optional: attach invite to an existing client record (edit flow). */
  @IsOptional()
  @IsString()
  recordId?: string;
}

