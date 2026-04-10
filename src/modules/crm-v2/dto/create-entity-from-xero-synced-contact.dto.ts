import { IsNotEmpty, IsString } from 'class-validator';

export class CreateEntityFromXeroSyncedContactDto {
  @IsString()
  @IsNotEmpty()
  syncedRecordId!: string;
}
