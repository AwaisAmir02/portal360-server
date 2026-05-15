import { IsNotEmpty, IsString } from 'class-validator';

export class CreateEntityFromQuickbooksSyncedContactDto {
  @IsString()
  @IsNotEmpty()
  syncedRecordId!: string;
}
