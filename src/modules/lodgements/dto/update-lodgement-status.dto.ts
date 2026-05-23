import { IsIn, IsOptional, IsString } from 'class-validator';

export class UpdateLodgementStatusDto {
  @IsIn(['pending', 'lodged', 'overdue', 'in_progress'])
  status!: 'pending' | 'lodged' | 'overdue' | 'in_progress';

  @IsOptional()
  @IsString()
  notes?: string;
}
