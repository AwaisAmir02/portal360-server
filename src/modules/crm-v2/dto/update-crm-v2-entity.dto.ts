import { PartialType } from '@nestjs/swagger';
import { AddClientWizardEntityDto } from './create-add-client-wizard.dto';

/** Same field surface as add-wizard entity; all optional for PATCH. */
export class UpdateCrmV2EntityDto extends PartialType(AddClientWizardEntityDto) {}
