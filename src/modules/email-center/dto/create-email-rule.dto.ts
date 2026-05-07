import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Min,
  ArrayNotEmpty,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

/**
 * DTO for condition object: {field, operator, value, caseSensitive?}
 */
export class EmailRuleConditionDto {
  @ApiProperty({
    enum: [
      'FROM',
      'TO',
      'CC',
      'BCC',
      'SUBJECT',
      'BODY',
      'FROM_DOMAIN',
      'RECIPIENT_COUNT',
      'HAS_ATTACHMENTS',
      'SENDER_IN_CONTACTS',
    ],
    description: 'Email field to match against',
  })
  @IsString()
  field!: string;

  @ApiProperty({
    enum: [
      'EQUALS',
      'CONTAINS',
      'NOT_CONTAINS',
      'STARTS_WITH',
      'ENDS_WITH',
      'MATCHES_REGEX',
      'GREATER_THAN',
      'LESS_THAN',
    ],
    description: 'Matching operator',
  })
  @IsString()
  operator!: string;

  @ApiProperty({
    description: 'Value to match',
    example: 'newsletter@example.com',
  })
  @IsString()
  value!: string;

  @ApiPropertyOptional({
    description: 'Case-sensitive matching (default: false)',
  })
  @IsOptional()
  @IsBoolean()
  caseSensitive?: boolean;
}

/**
 * DTO for action object: {type, value, metadata?}
 */
export class EmailRuleActionDto {
  @ApiProperty({
    enum: [
      'TAG',
      'MOVE_TO_FOLDER',
      'MARK_AS_READ',
      'MARK_AS_UNREAD',
      'STAR',
      'FLAG',
      'ASSIGN_TO_USER',
      'DELETE',
      'SKIP_INBOX',
      'AUTO_REPLY',
      'FORWARD_TO',
      'CREATE_TASK',
      'LINK_TO_CRM',
      'APPLY_LABEL',
    ],
    description: 'Type of action to execute',
  })
  @IsString()
  type!: string;

  @ApiProperty({
    description: 'Value depends on action type (e.g., tag ID, folder name, user ID)',
    example: 'tag-123-abc',
  })
  @IsString()
  value!: string;

  @ApiPropertyOptional({
    description: 'Additional metadata for the action',
  })
  @IsOptional()
  metadata?: Record<string, any>;
}

export class CreateEmailRuleDto {
  @ApiProperty({
    description: 'Rule name',
    example: 'Tag all newsletter emails',
  })
  @IsString()
  name!: string;

  @ApiPropertyOptional({
    description: 'Rule description',
    example: 'Automatically tag and organize newsletter emails',
  })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({
    type: [EmailRuleConditionDto],
    description: 'Conditions to match (all must match = AND logic)',
    example: [
      {
        field: 'FROM',
        operator: 'CONTAINS',
        value: 'newsletter',
        caseSensitive: false,
      },
    ],
  })
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => EmailRuleConditionDto)
  conditions!: EmailRuleConditionDto[];

  @ApiProperty({
    type: [EmailRuleActionDto],
    description: 'Actions to execute when conditions match',
    example: [
      {
        type: 'TAG',
        value: 'tag-id-here',
      },
      {
        type: 'MARK_AS_READ',
        value: '',
      },
    ],
  })
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => EmailRuleActionDto)
  actions!: EmailRuleActionDto[];

  @ApiPropertyOptional({
    description: 'Rule priority (lower = executes first)',
    default: 0,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  priority?: number;

  @ApiPropertyOptional({
    description: 'Stop processing further rules if this rule matches',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  stopIfMatch?: boolean;
}

export class UpdateEmailRuleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => EmailRuleConditionDto)
  conditions?: EmailRuleConditionDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => EmailRuleActionDto)
  actions?: EmailRuleActionDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  priority?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  stopIfMatch?: boolean;
}

/**
 * DTO for testing a rule (dry-run)
 */
export class TestEmailRuleDto {
  @ApiProperty({ example: 'sender@example.com' })
  @IsString()
  from!: string;

  @ApiProperty({ type: [String], example: ['recipient@example.com'] })
  @IsArray()
  to!: string[];

  @ApiProperty({ example: 'Test Subject' })
  @IsString()
  subject!: string;

  @ApiProperty({ example: 'Test email body content' })
  @IsString()
  body!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  hasAttachments?: boolean;
}

