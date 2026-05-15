import { IsNotEmpty, IsString } from 'class-validator';

export class CreateEntityFromMyobSyncedContactDto {
  @IsString()
  @IsNotEmpty()
  syncedRecordId!: string;
}
