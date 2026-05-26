import {
  BadRequestException,
  ForbiddenException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import {
  EmailSyncTimeframe,
  IntegrationProvider,
  UserRole,
} from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { GmailIntegrationService } from '../integrations/email/gmail-integration.service';
import { OutlookIntegrationService } from '../integrations/email/outlook-integration.service';
import { GmailOAuthService } from '../integrations/email/gmail-oauth.service';
import { OutlookOAuthService } from '../integrations/email/outlook-oauth.service';
import { IntegrationOAuthStateService } from '../integrations/integration-oauth-state.service';
import { ConfigService } from '@nestjs/config';
import { CreateEmailAccountDto } from './dto/create-email-account.dto';
import {
  CreateEmailRuleDto,
  UpdateEmailRuleDto,
  TestEmailRuleDto,
} from './dto/create-email-rule.dto';
import { CreateEmailSignatureDto } from './dto/create-email-signature.dto';
import {
  CreateEmailTagDto,
  UpdateEmailTagDto,
} from './dto/create-email-tag.dto';
import {
  CreateEmailTemplateDto,
  UpdateEmailTemplateDto,
} from './dto/create-email-template.dto';
import {
  AddSharedMailboxMemberDto,
  CreateSharedMailboxDto,
} from './dto/create-shared-mailbox.dto';
import { ListEmailMessagesDto } from './dto/list-email-messages.dto';
import { SaveDraftDto } from './dto/save-draft.dto';
import { SendMessageDto } from './dto/send-message.dto';
import {
  BulkUpdateMessagesDto,
  UpdateMessageDto,
} from './dto/update-message.dto';
import { UpdateEmailAccountDto } from './dto/update-email-account.dto';
import { EmailAccountsService } from './email-accounts.service';
import { EmailMessagesService } from './email-messages.service';
import { EmailRulesService } from './email-rules.service';
import { EmailSyncService } from './email-sync.service';
import { EmailTagsService } from './email-tags.service';
import { EmailTemplatesService } from './email-templates.service';
import { SharedMailboxesService } from './shared-mailboxes.service';
import { EmailWebhookService } from './email-webhook.service';

@ApiTags('Email Center')
@ApiBearerAuth('access-token')
@Controller('email-center')
export class EmailCenterController {
  constructor(
    private readonly accountsService: EmailAccountsService,
    private readonly messagesService: EmailMessagesService,
    private readonly tagsService: EmailTagsService,
    private readonly sharedMailboxService: SharedMailboxesService,
    private readonly templatesService: EmailTemplatesService,
    private readonly syncService: EmailSyncService,
    private readonly emailRulesService: EmailRulesService,
    private readonly gmailOAuth: GmailOAuthService,
    private readonly outlookOAuth: OutlookOAuthService,
    private readonly gmailService: GmailIntegrationService,
    private readonly outlookService: OutlookIntegrationService,
    private readonly oauthState: IntegrationOAuthStateService,
    private readonly config: ConfigService,
    private readonly webhookService: EmailWebhookService,
  ) {}

  private buildOAuthEmailSettings(query: Record<string, string | undefined>) {
    const syncTimeframe =
      query.syncTimeframe?.trim() || EmailSyncTimeframe.LAST_12_MONTHS;
    if (
      !Object.values(EmailSyncTimeframe).includes(
        syncTimeframe as EmailSyncTimeframe,
      )
    ) {
      throw new BadRequestException('Invalid sync timeframe');
    }
    return {
      syncTimeframe: syncTimeframe as EmailSyncTimeframe,
      syncFromDate: query.syncFromDate?.trim() || null,
      saveAttachments: query.saveAttachments === 'true',
      orgVisible: query.orgVisible === 'true',
      orgVisibleClientMapped: query.orgVisibleClientMapped === 'true',
      allowOrgSend: query.allowOrgSend === 'true',
    };
  }

  // ── OAuth for Email Center ─────────────────────────────────────────────────

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('accounts/gmail/authorize')
  @ApiOperation({ summary: 'Start Gmail OAuth for Email Center account' })
  async gmailAuthorize(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: Record<string, string | undefined>,
  ) {
    if (!actor.clientId) {
      throw new ForbiddenException(
        'Workspace is required before connecting Gmail. Finish onboarding or sign in as the account owner.',
      );
    }
    const state = await this.oauthState.createState({
      clientId: actor.clientId,
      userId: actor.userId,
      provider: IntegrationProvider.GMAIL,
      source: 'email_center',
      redirectPath: '/communicationcenter',
      sharedMailboxId: query.sharedMailboxId?.trim() || null,
      emailAccountSettings: this.buildOAuthEmailSettings(query),
    });
    const url = this.gmailOAuth.buildAuthorizeUrl(state);
    return { url };
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('accounts/outlook/authorize')
  @ApiOperation({ summary: 'Start Outlook OAuth for Email Center account' })
  async outlookAuthorize(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: Record<string, string | undefined>,
  ) {
    if (!actor.clientId) {
      throw new ForbiddenException(
        'Workspace is required before connecting Outlook. Finish onboarding or sign in as the account owner.',
      );
    }
    const state = await this.oauthState.createState({
      clientId: actor.clientId,
      userId: actor.userId,
      provider: IntegrationProvider.OUTLOOK,
      source: 'email_center',
      redirectPath: '/communicationcenter',
      sharedMailboxId: query.sharedMailboxId?.trim() || null,
      emailAccountSettings: this.buildOAuthEmailSettings(query),
    });
    const url = this.outlookOAuth.buildAuthorizeUrl(state);
    return { url };
  }

  // ── Accounts ───────────────────────────────────────────────────────────────

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('accounts')
  @ApiOperation({ summary: 'List connected email accounts' })
  listAccounts(@CurrentUser() actor: AuthenticatedUser) {
    return this.accountsService.list(actor);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('accounts')
  @ApiOperation({
    summary: 'Connect a new email account (IMAP or already-OAuth-ed)',
  })
  connectAccount(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateEmailAccountDto,
  ) {
    return this.accountsService.connect(actor, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Patch('accounts/:id')
  @ApiOperation({ summary: 'Update connected email account settings' })
  updateAccount(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateEmailAccountDto,
  ) {
    return this.accountsService.update(actor, id, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Patch('accounts/:id/default')
  @ApiOperation({ summary: 'Set account as default' })
  setDefault(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.accountsService.setDefault(actor, id);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Delete('accounts/:id')
  @ApiOperation({ summary: 'Disconnect email account' })
  disconnect(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.accountsService.disconnect(actor, id);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('accounts/:id/sync')
  @ApiOperation({ summary: 'Trigger manual sync for an account' })
  syncAccount(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.syncService.syncAccount(id);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('sync')
  @ApiOperation({ summary: 'Sync all accounts for the current client' })
  syncAll(@CurrentUser() actor: AuthenticatedUser) {
    if (!actor.clientId) return { results: {} };
    return this.syncService.syncAllForClient(actor.clientId);
  }

  // ── Messages ───────────────────────────────────────────────────────────────

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('messages')
  @ApiOperation({ summary: 'List email messages (paginated, filterable)' })
  listMessages(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: ListEmailMessagesDto,
  ) {
    return this.messagesService.list(actor, query);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('messages/scheduled')
  @ApiOperation({ summary: 'List scheduled email sends' })
  listScheduledMessages(@CurrentUser() actor: AuthenticatedUser) {
    return this.syncService.listScheduledEmails(actor);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Delete('messages/scheduled/:id')
  @ApiOperation({ summary: 'Cancel a scheduled email send' })
  cancelScheduledMessage(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.syncService.cancelScheduledEmail(actor, id);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('messages/drafts')
  @ApiOperation({ summary: 'Create or update a draft email' })
  saveDraft(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: SaveDraftDto,
  ) {
    return this.messagesService.saveDraft(actor, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('messages/unread-counts')
  @ApiOperation({ summary: 'Unread count per folder' })
  unreadCounts(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('accountId') accountId?: string,
  ) {
    if (!actor.clientId) return {};
    return this.messagesService.getUnreadCountByFolder(actor, accountId);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('messages/:id')
  @ApiOperation({ summary: 'Get message detail (auto-marks read)' })
  getMessage(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.messagesService.getDetail(actor, id);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Patch('messages/:id')
  @ApiOperation({
    summary: 'Update message (read, star, pin, move, assign, status)',
  })
  updateMessage(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateMessageDto,
  ) {
    return this.messagesService.update(actor, id, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Patch('messages')
  @ApiOperation({ summary: 'Bulk update messages' })
  bulkUpdate(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: BulkUpdateMessagesDto,
  ) {
    return this.messagesService.bulkUpdate(actor, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Delete('messages/:id')
  @ApiOperation({ summary: 'Move message to trash' })
  trashMessage(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.messagesService.trash(actor, id);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('messages/:id/tags/:tagId')
  @ApiOperation({ summary: 'Add tag to message' })
  addTag(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') messageId: string,
    @Param('tagId') tagId: string,
  ) {
    return this.messagesService.addTag(actor, messageId, tagId);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Delete('messages/:id/tags/:tagId')
  @ApiOperation({ summary: 'Remove tag from message' })
  removeTag(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') messageId: string,
    @Param('tagId') tagId: string,
  ) {
    return this.messagesService.removeTag(actor, messageId, tagId);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('messages/send')
  @ApiOperation({ summary: 'Send email via connected account' })
  sendMessage(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: SendMessageDto,
  ) {
    // Delegates to existing email-send service via Gmail/Outlook API
    return this.syncService.sendEmail(actor, dto);
  }

  // ── Tags ───────────────────────────────────────────────────────────────────

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('tags')
  @ApiOperation({ summary: 'List email tags' })
  listTags(@CurrentUser() actor: AuthenticatedUser) {
    return this.tagsService.list(actor);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('tags')
  @ApiOperation({ summary: 'Create email tag' })
  createTag(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateEmailTagDto,
  ) {
    return this.tagsService.create(actor, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Patch('tags/:id')
  @ApiOperation({ summary: 'Update email tag' })
  updateTag(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateEmailTagDto,
  ) {
    return this.tagsService.update(actor, id, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Delete('tags/:id')
  @ApiOperation({ summary: 'Delete email tag' })
  deleteTag(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.tagsService.delete(actor, id);
  }

  // ── Shared Mailboxes ───────────────────────────────────────────────────────

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('shared-mailboxes')
  @ApiOperation({ summary: 'List shared mailboxes' })
  listSharedMailboxes(@CurrentUser() actor: AuthenticatedUser) {
    return this.sharedMailboxService.list(actor);
  }

  @Roles(UserRole.USER)
  @Post('shared-mailboxes')
  @ApiOperation({ summary: 'Create shared mailbox' })
  createSharedMailbox(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateSharedMailboxDto,
  ) {
    return this.sharedMailboxService.create(actor, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('shared-mailboxes/:id')
  @ApiOperation({ summary: 'Get shared mailbox detail' })
  getSharedMailbox(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.sharedMailboxService.getDetail(actor, id);
  }

  @Roles(UserRole.USER)
  @Post('shared-mailboxes/:id/members')
  @ApiOperation({ summary: 'Add member to shared mailbox' })
  addSharedMailboxMember(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: AddSharedMailboxMemberDto,
  ) {
    return this.sharedMailboxService.addMember(actor, id, dto);
  }

  @Roles(UserRole.USER)
  @Delete('shared-mailboxes/:id/members/:userId')
  @ApiOperation({ summary: 'Remove member from shared mailbox' })
  removeSharedMailboxMember(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('userId') userId: string,
  ) {
    return this.sharedMailboxService.removeMember(actor, id, userId);
  }

  @Roles(UserRole.USER)
  @Delete('shared-mailboxes/:id')
  @ApiOperation({ summary: 'Archive shared mailbox' })
  archiveSharedMailbox(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.sharedMailboxService.archive(actor, id);
  }

  // ── Templates ──────────────────────────────────────────────────────────────

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('templates')
  @ApiOperation({ summary: 'List email templates' })
  listTemplates(@CurrentUser() actor: AuthenticatedUser) {
    return this.templatesService.listTemplates(actor);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('templates/:id')
  @ApiOperation({ summary: 'Get template body' })
  getTemplate(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.templatesService.getTemplate(actor, id);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('templates')
  @ApiOperation({ summary: 'Create email template' })
  createTemplate(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateEmailTemplateDto,
  ) {
    return this.templatesService.createTemplate(actor, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Patch('templates/:id')
  @ApiOperation({ summary: 'Update email template' })
  updateTemplate(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateEmailTemplateDto,
  ) {
    return this.templatesService.updateTemplate(actor, id, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Delete('templates/:id')
  @ApiOperation({ summary: 'Delete email template' })
  deleteTemplate(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.templatesService.deleteTemplate(actor, id);
  }

  // ── Signatures ─────────────────────────────────────────────────────────────

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Get('signatures')
  @ApiOperation({ summary: 'List user email signatures' })
  listSignatures(@CurrentUser() actor: AuthenticatedUser) {
    return this.templatesService.listSignatures(actor);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Post('signatures')
  @ApiOperation({ summary: 'Create email signature' })
  createSignature(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateEmailSignatureDto,
  ) {
    return this.templatesService.createSignature(actor, dto);
  }

  @Roles(UserRole.USER, UserRole.CLIENT)
  @Delete('signatures/:id')
  @ApiOperation({ summary: 'Delete email signature' })
  deleteSignature(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.templatesService.deleteSignature(actor, id);
  }

  // ── Rules ──────────────────────────────────────────────────────────────────
  // 1. List all rules
  @Roles(UserRole.USER)
  @Get('email-rules/rules')
  @ApiOperation({ summary: 'List email automation rules' })
  listRules(@CurrentUser() actor: AuthenticatedUser) {
    return this.emailRulesService.list(actor);
  }

  // 2. Create a new rule
  @Roles(UserRole.USER)
  @Post('email-rules/rules')
  @ApiOperation({ summary: 'Create automation rule' })
  createRule(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateEmailRuleDto,
  ) {
    return this.emailRulesService.create(actor, dto);
  }

  // 3. Update an existing rule
  @Roles(UserRole.USER)
  @Patch('email-rules/rules/:id')
  @ApiOperation({ summary: 'Update automation rule' })
  updateRule(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateEmailRuleDto,
  ) {
    return this.emailRulesService.update(actor, id, dto);
  }

  // 4. Delete a rule
  @Roles(UserRole.USER)
  @Delete('email-rules/rules/:id')
  @ApiOperation({ summary: 'Delete automation rule' })
  deleteRule(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.emailRulesService.delete(actor, id);
  }

  // 5. Test a rule with sample data (Dry-Run)
  // Iska fayda ye hy kay user rule save karny say pehly check kar sakay ga
  @Roles(UserRole.USER)
  @Post('email-rules/rules/:id/test')
  @ApiOperation({ summary: 'Test a rule with sample email data (dry-run)' })
  testRule(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: TestEmailRuleDto,
  ) {
    // Hum service mein isay isDryRun: true kay sath pass karain gay
    return this.emailRulesService.testRule(actor, id, dto);
  }

  // 6. Get execution history for a SPECIFIC rule
  @Roles(UserRole.USER)
  @Get('email-rules/rules/:id/execution-history')
  @ApiOperation({ summary: 'Get execution history for a rule' })
  getRuleExecutionHistory(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
  ) {
    return this.emailRulesService.getExecutionHistory(actor, {
      ruleId: id,
      limit: limit || 100,
    });
  }

  // 7. Get history for a SPECIFIC email message
  @Roles(UserRole.USER)
  @Get('email-rules/execution-history/message/:messageId')
  @ApiOperation({ summary: 'Get all rule executions for a message' })
  getMessageExecutionHistory(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('messageId') messageId: string,
    @Query('limit', new ParseIntPipe({ optional: true })) limit?: number,
  ) {
    return this.emailRulesService.getExecutionHistory(actor, {
      messageId,
      limit: limit || 100,
    });
  }

  // ── Out of Office ─────────────────────────────────────────────────────────

  @Patch('accounts/:id/out-of-office')
  @ApiOperation({ summary: 'Set out-of-office mode for an account' })
  async setOutOfOffice(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') accountId: string,
    @Body()
    body: {
      enabled: boolean;
      message?: string;
      startDate?: string;
      endDate?: string;
    },
  ) {
    if (!actor.clientId)
      throw new BadRequestException('Client context required');
    return this.accountsService.setOutOfOffice(
      actor.clientId,
      accountId,
      actor.userId,
      {
        enabled: body.enabled,
        message: body.message,
        startDate: body.startDate ? new Date(body.startDate) : undefined,
        endDate: body.endDate ? new Date(body.endDate) : undefined,
      },
    );
  }

  // ── MARK (link email to CRM entity) ───────────────────────────────────────

  @Patch('messages/:id/mark')
  @ApiOperation({
    summary: 'Mark an email with a CRM entity and optional label',
  })
  async markMessage(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') messageId: string,
    @Body() body: { markedEntityId?: string | null; markLabel?: string | null },
  ) {
    if (!actor.clientId)
      throw new BadRequestException('Client context required');
    return this.messagesService.markMessage(actor.clientId, messageId, {
      markedEntityId: body.markedEntityId ?? null,
      markLabel: body.markLabel ?? null,
    });
  }

  // ── Write with AI ─────────────────────────────────────────────────────────

  @Post('ai/draft')
  @ApiOperation({ summary: 'Draft an email with AI using CRM context' })
  async aiDraft(
    @CurrentUser() actor: AuthenticatedUser,
    @Body()
    body: {
      prompt: string;
      entityId?: string;
      existingBody?: string;
      tone?: 'professional' | 'friendly' | 'formal';
    },
  ) {
    if (!actor.clientId)
      throw new BadRequestException('Client context required');
    return this.messagesService.draftWithAi(actor.clientId, actor.userId, body);
  }

  // ── Rules ──────────────────────────────────────────────────────────────────

  // ── Webhooks ───────────────────────────────────────────────────────────────

  // ── Webhooks (PUBLIC — no JWT, Google/Microsoft call this directly) ──────────

  @Public()
  @SkipThrottle()
  @ApiParam({ name: 'provider', enum: ['google', 'microsoft'] })
  @Post('webhooks/:provider')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Incoming webhook from Gmail or Outlook (public, no auth)' })
  async handleWebhook(
    @Param('provider') provider: string,
    @Body() body: unknown,
    @Query('validationToken') validationToken: string | undefined,
    @Res({ passthrough: false }) res: Response,
  ): Promise<void> {
    // Outlook subscription validation: echo back the token as plain text
    if (provider === 'microsoft' && validationToken) {
      res.status(200).setHeader('Content-Type', 'text/plain').send(validationToken);
      return;
    }

    try {
      if (provider === 'google') {
        await this.webhookService.handleGmailWebhook(body);
      } else if (provider === 'microsoft') {
        await this.webhookService.handleOutlookWebhook(body);
      }
    } catch (err) {
      // Always return 200 to provider — never 4xx/5xx or they'll retry aggressively
      const msg = err instanceof Error ? err.message : String(err);
      // Logger is accessible via webhookService internally; just swallow here
      void msg;
    }

    res.status(200).json({ received: true });
  }
}
