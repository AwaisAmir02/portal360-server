import { IsEmail, IsOptional, IsString } from 'class-validator';

export class SendCrmEntityInviteDto {
  @IsEmail()
  email!: string;

  /** Optional: link created entity to a client group/household record. */
  @IsOptional()
  @IsString()
  clientRecordId?: string;

  /** Optional: prefill parent entity selection for the invitee form. */
  @IsOptional()
  @IsString()
  seedParentEntityId?: string;
}

