import {
  decryptIntegrationSecret,
  encryptIntegrationSecret,
} from '../../common/crypto/integration-token.crypto';
import { OutlookOAuthService } from '../integrations/email/outlook-oauth.service';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import {
  CrmActivityStatusV2,
  CrmActivityTypeV2,
  EmailAccountProvider,
  EmailFolder,
  Prisma,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { randomUUID } from 'crypto';
import {
  parseEmailAddressList,
  parseEmailAddresses,
} from '../../common/utils/parse-email-addresses';
import { EmailAccountsService } from './email-accounts.service';
import { EmailMessagesService } from './email-messages.service';
import { RedisService } from '../../redis/redis.service';

const TOKEN_SKEW_MS = 5 * 60 * 1000;

@Injectable()
export class EmailSyncService {
  private readonly logger = new Logger(EmailSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: EmailAccountsService,
    private readonly messages: EmailMessagesService,
    private readonly outlookOAuth: OutlookOAuthService,
    private readonly redis: RedisService,
  ) { }

  private decryptToken(enc: string): string {
    return decryptIntegrationSecret(enc, process.env.INTEGRATION_ENCRYPTION_KEY ?? '');
  }

  private async ensureOutlookAccessToken(account: {
    id: string;
    accessTokenEnc: string;
    refreshTokenEnc: string | null;
    tokenExpiresAt: Date | null;
  }): Promise<string> {
    const expiresAt = account.tokenExpiresAt?.getTime() ?? 0;
    if (expiresAt > Date.now() + TOKEN_SKEW_MS) {
      return this.decryptToken(account.accessTokenEnc);
    }
    return this.refreshOutlookToken(account);
  }

  private async refreshOutlookToken(account: {
    id: string;
    refreshTokenEnc: string | null;
  }): Promise<string> {
    const key = process.env.INTEGRATION_ENCRYPTION_KEY ?? '';
    if (!account.refreshTokenEnc) {
      throw new Error('Outlook refresh token missing; reconnect Outlook.');
    }
    const refreshToken = decryptIntegrationSecret(account.refreshTokenEnc, key);
    const t = await this.outlookOAuth.refreshAccessToken(refreshToken);
    await this.prisma.emailAccount.update({
      where: { id: account.id },
      data: {
        accessTokenEnc: encryptIntegrationSecret(t.access_token, key),
        refreshTokenEnc: t.refresh_token
          ? encryptIntegrationSecret(t.refresh_token, key)
          : account.refreshTokenEnc,
        tokenExpiresAt: new Date(Date.now() + (t.expires_in ?? 3600) * 1000),
      },
    });
    this.logger.log({ msg: 'outlook_token_refreshed', accountId: account.id });
    return t.access_token;
  }

  private gmailAfterQuery(fromDate: Date | null): string {
    if (!fromDate) return '';
    const yyyy = fromDate.getUTCFullYear();
    const mm = String(fromDate.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(fromDate.getUTCDate()).padStart(2, '0');
    return ` after:${yyyy}/${mm}/${dd}`;
  }

  private outlookDeltaUrl(fromDate: Date | null): string {
    const base =
      'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$top=100';
    if (!fromDate) return base;
    return `${base}&$filter=${encodeURIComponent(
      `receivedDateTime ge ${fromDate.toISOString()}`,
    )}`;
  }

  private outlookMessagesUrl(
    folderId: string,
    fromDate: Date | null,
    dateField: 'receivedDateTime' | 'sentDateTime',
  ): string {
    const params = new URLSearchParams({
      '$top': '100',
      '$select':
        'id,conversationId,subject,bodyPreview,from,toRecipients,isRead,receivedDateTime,sentDateTime,hasAttachments',
    });
    if (fromDate) {
      params.set('$filter', `${dateField} ge ${fromDate.toISOString()}`);
    }
    return `https://graph.microsoft.com/v1.0/me/mailFolders/${folderId}/messages?${params}`;
  }

  async syncAccount(accountId: string): Promise<{ inserted: number; updated: number }> {
    const account = await this.prisma.emailAccount.findUnique({
      where: { id: accountId },
    });
    if (!account) return { inserted: 0, updated: 0 };

    try {
      const accessToken = this.decryptToken(account.accessTokenEnc);

      if (account.provider === EmailAccountProvider.GMAIL) {
        return await this.syncGmail(account, accessToken);
      } else if (account.provider === EmailAccountProvider.OUTLOOK) {
        return await this.syncOutlook(account, accessToken);
      }
      return { inserted: 0, updated: 0 };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error({ msg: 'email_sync_failed', accountId, error: msg });
      await this.accounts.markError(accountId, msg);
      return { inserted: 0, updated: 0 };
    }
  }


  private async syncGmail(
    account: {
      id: string;
      clientId: string;
      emailAddress: string;
      syncMetadata: unknown;
      syncFromDate: Date | null;
      saveAttachments: boolean;
    },
    accessToken: string,
  ): Promise<{ inserted: number; updated: number }> {
    const meta = (account.syncMetadata as Record<string, string> | null) ?? {};
    const pageToken: string | undefined = meta.nextPageToken;

    const params = new URLSearchParams({
      maxResults: '100',
      q: `(in:inbox OR in:sent)${this.gmailAfterQuery(account.syncFromDate)}`,
    });
    if (pageToken) params.set('pageToken', pageToken);

    const listRes = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!listRes.ok) throw new Error(`Gmail list failed: ${listRes.status}`);
    const listData = (await listRes.json()) as {
      messages?: { id: string }[];
      nextPageToken?: string;
    };

    let inserted = 0;
    let updated = 0;

    for (const { id } of listData.messages ?? []) {
      const msgRes = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=full`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      if (!msgRes.ok) continue;
      const msg = (await msgRes.json()) as Record<string, unknown>;

      const headers = (msg.payload as Record<string, unknown>)?.headers as Array<{
        name: string;
        value: string;
      }> | undefined;
      const getHeader = (name: string) =>
        headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';

      const subject = getHeader('Subject') || '(no subject)';
      const from = getHeader('From');
      const to = getHeader('To');
      const cc = getHeader('Cc');
      const date = getHeader('Date');
      const labelIds = (msg.labelIds as string[]) ?? [];

      const fromMatch = from.match(/^(?:"?(.+?)"?\s)?<?([^>]+)>?$/);
      const fromName = fromMatch?.[1];
      const fromAddress = fromMatch?.[2] ?? from;

      const folder = labelIds.includes('SENT')
        ? EmailFolder.SENT
        : labelIds.includes('TRASH')
          ? EmailFolder.TRASH
          : labelIds.includes('SPAM')
            ? EmailFolder.SPAM
            : EmailFolder.INBOX;

      const isRead = !labelIds.includes('UNREAD');

      const existing = await this.prisma.emailMessage.findFirst({
        where: { accountId: account.id, externalId: id },
        select: { id: true },
      });

      // Import the message and capture the result
      const importedMsg = await this.messages.importMessage({
        clientId: account.clientId,
        accountId: account.id,
        externalId: id,
        externalThreadId: msg.threadId as string | undefined,
        subject,
        snippet: msg.snippet as string | undefined,
        fromName,
        fromAddress,
        toAddresses: parseEmailAddresses(to),
        ccAddresses: parseEmailAddresses(cc),
        folder,
        isRead,
        receivedAt: date ? new Date(date) : new Date(),
        hasAttachments: account.saveAttachments
          ? JSON.stringify(msg.payload ?? {}).includes('"attachmentId"')
          : false,
        attachments: [],
        providerLabels: labelIds,
      });

      // --- AUTOMATION START ---
      if (!existing && folder === EmailFolder.INBOX) {
        this.runAutomationRules(importedMsg, account).catch(err =>
          this.logger.error(`Rule execution failed: ${err.message}`)
        );
      }
      // --- AUTOMATION END ---

      if (existing) updated++;
      else inserted++;
    }

    await this.accounts.updateSyncMeta(account.id, {
      nextPageToken: listData.nextPageToken ?? null,
    });

    return { inserted, updated };
  }


  private async syncOutlook(
    account: {
      id: string;
      clientId: string;
      emailAddress: string;
      syncMetadata: unknown;
      syncFromDate: Date | null;
      saveAttachments: boolean;
    },
    accessToken: string,
  ): Promise<{ inserted: number; updated: number }> {
    const folders: Array<{
      id: string;
      folder: EmailFolder;
      dateField: 'receivedDateTime' | 'sentDateTime';
    }> = [
        { id: 'inbox', folder: EmailFolder.INBOX, dateField: 'receivedDateTime' },
        { id: 'sentitems', folder: EmailFolder.SENT, dateField: 'sentDateTime' },
        { id: 'archive', folder: EmailFolder.ARCHIVE, dateField: 'receivedDateTime' },
        { id: 'junkemail', folder: EmailFolder.SPAM, dateField: 'receivedDateTime' },
        { id: 'deleteditems', folder: EmailFolder.TRASH, dateField: 'receivedDateTime' },
      ];

    let inserted = 0;
    let updated = 0;

    for (const folderConfig of folders) {
      let url: string | undefined = this.outlookMessagesUrl(
        folderConfig.id,
        account.syncFromDate,
        folderConfig.dateField,
      );
      let pageCount = 0;

      while (url && pageCount < 5) {
        pageCount++;
        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!res.ok) {
          this.logger.warn({
            msg: 'outlook_folder_sync_failed',
            folder: folderConfig.id,
            status: res.status,
          });
          break;
        }
        const data = (await res.json()) as {
          value?: Record<string, unknown>[];
          '@odata.nextLink'?: string;
        };

        for (const msg of data.value ?? []) {
          const externalId = msg.id as string | undefined;
          if (!externalId) continue;

          const existing = await this.prisma.emailMessage.findFirst({
            where: { accountId: account.id, externalId },
            select: { id: true },
          });

          const from = msg.from as
            | { emailAddress?: { address?: string; name?: string } }
            | undefined;
          const receivedAtRaw =
            folderConfig.folder === EmailFolder.SENT
              ? (msg.sentDateTime as string | undefined)
              : (msg.receivedDateTime as string | undefined);

          // Import message and store result for automation
          const importedMsg = await this.messages.importMessage({
            clientId: account.clientId,
            accountId: account.id,
            externalId,
            externalThreadId: msg.conversationId as string | undefined,
            subject: (msg.subject as string) || '(no subject)',
            snippet: msg.bodyPreview as string | undefined,
            fromName: from?.emailAddress?.name,
            fromAddress: from?.emailAddress?.address ?? account.emailAddress,
            toAddresses: (
              (msg.toRecipients as Array<{ emailAddress?: { address?: string } }>) ??
              []
            )
              .map((r) => r.emailAddress?.address ?? '')
              .filter(Boolean),
            folder: folderConfig.folder,
            isRead: (msg.isRead as boolean) ?? false,
            receivedAt: receivedAtRaw ? new Date(receivedAtRaw) : new Date(),
            hasAttachments: account.saveAttachments
              ? ((msg.hasAttachments as boolean) ?? false)
              : false,
            attachments: [],
          });

          // --- AUTOMATION START ---
          if (!existing && folderConfig.folder === EmailFolder.INBOX) {
            this.runAutomationRules(importedMsg, account).catch(err =>
              this.logger.error(`Outlook Rule execution failed: ${err.message}`)
            );
          }
          // --- AUTOMATION END ---

          if (existing) updated++;
          else inserted++;
        }

        url = data['@odata.nextLink'];
      }
    }

    await this.accounts.updateSyncMeta(account.id, {
      outlookLastSyncAt: new Date().toISOString(),
    });

    return { inserted, updated };
  }

  async syncAllForClient(clientId: string): Promise<Record<string, { inserted: number; updated: number }>> {
    const accts = await this.accounts.getActiveAccounts(clientId);
    const results: Record<string, { inserted: number; updated: number }> = {};
    for (const acct of accts) {
      results[acct.id] = await this.syncAccount(acct.id);
    }
    return results;
  }

  async sendEmail(
    actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser,
    dto: import('./dto/send-message.dto').SendMessageDto,
  ): Promise<{ success: boolean; messageId?: string }> {
    if (!actor.clientId) throw new Error('Client context required');
    const account = await this.prisma.emailAccount.findFirst({
      where: {
        id: dto.accountId,
        clientId: actor.clientId,
        OR: [
          { userId: actor.userId },
          { allowOrgSend: true },
          { sharedMailboxId: { not: null } },
        ],
      },
    });
    if (!account) throw new Error('Email account not found');

    if (dto.scheduledAt) {
      const scheduledAt = new Date(dto.scheduledAt);
      if (Number.isNaN(scheduledAt.getTime())) {
        throw new BadRequestException('Invalid scheduledAt value');
      }
      if (scheduledAt.getTime() <= Date.now()) {
        throw new BadRequestException('Scheduled send must be in the future');
      }

      let crmEntityId = dto.crmEntityId?.trim() || null;
      if (!crmEntityId && dto.replyToMessageId) {
        const sourceMessage = await this.prisma.emailMessage.findFirst({
          where: {
            id: dto.replyToMessageId,
            clientId: actor.clientId,
          },
          select: { crmEntityId: true },
        });
        crmEntityId = sourceMessage?.crmEntityId ?? null;
      }
      if (!crmEntityId) {
        throw new BadRequestException(
          'Select a client before scheduling this email',
        );
      }

      const entity = await this.prisma.crmEntityV2.findFirst({
        where: { id: crmEntityId, clientId: actor.clientId },
        select: { id: true },
      });
      if (!entity) {
        throw new BadRequestException('Selected client was not found');
      }

      const scheduledPayload = {
        accountId: dto.accountId,
        to: dto.to,
        cc: dto.cc ?? [],
        bcc: dto.bcc ?? [],
        subject: dto.subject,
        bodyHtml: dto.bodyHtml ?? null,
        bodyText: dto.bodyText ?? null,
        replyToMessageId: dto.replyToMessageId ?? null,
        signatureId: dto.signatureId ?? null,
        attachmentUrls: dto.attachmentUrls ?? [],
        attachmentFiles: (dto.attachmentFiles ?? []).map((file) => ({
          name: file.name,
          contentType: file.contentType ?? null,
          contentBase64: file.contentBase64,
        })),
      } satisfies Prisma.InputJsonValue;

      const scheduled = await this.prisma.crmActivityV2.create({
        data: {
          clientId: actor.clientId,
          entityId: crmEntityId,
          type: CrmActivityTypeV2.EMAIL_LOG,
          title: dto.subject?.trim() || 'Scheduled email',
          description: `Scheduled for ${scheduledAt.toISOString()}`,
          dueDate: scheduledAt,
          subject: dto.to.join(', '),
          body: dto.bodyText ?? dto.bodyHtml ?? null,
          content: dto.bodyHtml ?? dto.bodyText ?? null,
          status: CrmActivityStatusV2.OPEN,
          createdById: actor.userId,
          metadata: {
            source: 'communication_center',
            kind: 'scheduled_email',
            dispatchStatus: 'queued',
            accountId: dto.accountId,
            accountEmail: account.emailAddress,
            scheduledPayload,
          } as Prisma.InputJsonValue,
        },
        select: { id: true },
      });

      return { success: true, messageId: scheduled.id };
    }

    if (dto.attachmentUrls?.length) {
      const fetched = await this.fetchAttachmentUrls(dto.attachmentUrls);
      if (fetched.length) {
        dto.attachmentFiles = [...(dto.attachmentFiles ?? []), ...fetched];
      }
    }

    const accessToken = this.decryptToken(account.accessTokenEnc);

    let result: { success: boolean; messageId?: string };
    if (account.provider === EmailAccountProvider.GMAIL) {
      result = await this.sendViaGmail(accessToken, dto);
    } else if (account.provider === EmailAccountProvider.OUTLOOK) {
      result = await this.sendViaOutlook(accessToken, dto);
    } else {
      throw new Error('Unsupported provider for sending');
    }

    await this.persistSentMessage(account, dto, result.messageId);
    void this.syncAccount(account.id).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn({ msg: 'post_send_sync_failed', accountId: account.id, error: msg });
    });

    return result;
  }

  private stripHtml(html?: string | null): string {
    if (!html) return '';
    return html
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private async resolveCrmEntityIdForSend(
    clientId: string,
    dto: import('./dto/send-message.dto').SendMessageDto,
  ): Promise<string | null> {
    const explicit = dto.crmEntityId?.trim();
    if (explicit) return explicit;

    if (dto.replyToMessageId) {
      const source = await this.prisma.emailMessage.findFirst({
        where: { id: dto.replyToMessageId, clientId },
        select: { crmEntityId: true },
      });
      if (source?.crmEntityId) return source.crmEntityId;
    }

    const recipients = parseEmailAddressList([
      ...dto.to,
      ...(dto.cc ?? []),
      ...(dto.bcc ?? []),
    ]);
    if (recipients.length === 0) return null;

    const entityByEmail = await this.prisma.crmEntityV2.findFirst({
      where: {
        clientId,
        email: { in: recipients, mode: 'insensitive' },
      },
      select: { id: true },
    });
    if (entityByEmail) return entityByEmail.id;

    const contact = await this.prisma.crmContactV2.findFirst({
      where: {
        clientId,
        entityId: { not: null },
        email: { in: recipients, mode: 'insensitive' },
      },
      select: { entityId: true },
    });
    return contact?.entityId ?? null;
  }

  private async persistSentMessage(
    account: {
      id: string;
      clientId: string;
      emailAddress: string;
    },
    dto: import('./dto/send-message.dto').SendMessageDto,
    providerMessageId?: string,
  ): Promise<void> {
    const crmEntityId = await this.resolveCrmEntityIdForSend(account.clientId, dto);
    const externalId =
      providerMessageId?.trim() || `local-sent-${randomUUID()}`;
    const bodyText =
      dto.bodyText?.trim() || this.stripHtml(dto.bodyHtml ?? null);
    const snippet =
      bodyText.slice(0, 240) ||
      this.stripHtml(dto.bodyHtml ?? null).slice(0, 240) ||
      dto.subject?.trim() ||
      '(no subject)';

    await this.messages.importMessage({
      clientId: account.clientId,
      accountId: account.id,
      externalId,
      subject: dto.subject?.trim() || '(no subject)',
      snippet,
      fromAddress: account.emailAddress,
      toAddresses: [...dto.to],
      ccAddresses: dto.cc ?? [],
      bodyHtml: dto.bodyHtml ?? undefined,
      bodyText: bodyText || undefined,
      folder: EmailFolder.SENT,
      isRead: true,
      receivedAt: new Date(),
      hasAttachments: (dto.attachmentFiles?.length ?? 0) > 0,
      attachments: [],
      crmEntityId,
    });
  }

  async listScheduledEmails(
    actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser,
  ) {
    if (!actor.clientId) return [];
    const activities = await this.prisma.crmActivityV2.findMany({
      where: {
        clientId: actor.clientId,
        type: CrmActivityTypeV2.EMAIL_LOG,
      },
      include: {
        entity: {
          select: { id: true, entityName: true },
        },
        createdBy: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
          },
        },
      },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'desc' }],
      take: 200,
    });

    return activities
      .map((activity) => {
        const rawMeta =
          activity.metadata &&
          typeof activity.metadata === 'object' &&
          !Array.isArray(activity.metadata)
            ? (activity.metadata as Record<string, unknown>)
            : {};
        if (
          rawMeta.source !== 'communication_center' ||
          rawMeta.kind !== 'scheduled_email'
        ) {
          return null;
        }

        const payload =
          rawMeta.scheduledPayload &&
          typeof rawMeta.scheduledPayload === 'object' &&
          !Array.isArray(rawMeta.scheduledPayload)
            ? (rawMeta.scheduledPayload as Record<string, unknown>)
            : {};

        return {
          id: activity.id,
          subject: activity.title,
          dueAt: activity.dueDate,
          status:
            typeof rawMeta.dispatchStatus === 'string'
              ? rawMeta.dispatchStatus
              : 'queued',
          accountId:
            typeof rawMeta.accountId === 'string' ? rawMeta.accountId : null,
          accountEmail:
            typeof rawMeta.accountEmail === 'string'
              ? rawMeta.accountEmail
              : null,
          recipients: Array.isArray(payload.to)
            ? payload.to.filter((value): value is string => typeof value === 'string')
            : [],
          cc: Array.isArray(payload.cc)
            ? payload.cc.filter((value): value is string => typeof value === 'string')
            : [],
          bcc: Array.isArray(payload.bcc)
            ? payload.bcc.filter((value): value is string => typeof value === 'string')
            : [],
          entity: activity.entity,
          createdBy: activity.createdBy,
          lastError:
            typeof rawMeta.lastError === 'string' ? rawMeta.lastError : null,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }

  async cancelScheduledEmail(
    actor: import('../../common/interfaces/authenticated-user.interface').AuthenticatedUser,
    scheduledId: string,
  ) {
    if (!actor.clientId) throw new BadRequestException('Client context required');
    const activity = await this.prisma.crmActivityV2.findFirst({
      where: {
        id: scheduledId,
        clientId: actor.clientId,
        type: CrmActivityTypeV2.EMAIL_LOG,
      },
      select: {
        id: true,
        createdById: true,
        metadata: true,
      },
    });
    if (!activity) throw new BadRequestException('Scheduled email not found');
    if (actor.role !== UserRole.USER && activity.createdById !== actor.userId) {
      throw new BadRequestException('You cannot cancel this scheduled email');
    }

    const previous =
      activity.metadata &&
      typeof activity.metadata === 'object' &&
      !Array.isArray(activity.metadata)
        ? (activity.metadata as Record<string, unknown>)
        : {};

    await this.prisma.crmActivityV2.update({
      where: { id: scheduledId },
      data: {
        status: CrmActivityStatusV2.CANCELED,
        metadata: {
          ...previous,
          dispatchStatus: 'canceled',
          canceledAt: new Date().toISOString(),
        } as Prisma.InputJsonValue,
      },
    });
    return { success: true };
  }

  private async fetchAttachmentUrls(
    urls: string[],
  ): Promise<Array<{ name: string; contentType?: string; contentBase64: string }>> {
    const results: Array<{ name: string; contentType?: string; contentBase64: string }> = [];
    for (const url of urls.slice(0, 10)) {
      try {
        if (url.startsWith('data:')) {
          const match = url.match(/^data:([^;,]+);base64,(.+)$/s);
          if (match) {
            const [, contentType, contentBase64] = match;
            results.push({ name: 'attachment', contentType, contentBase64 });
          }
          continue;
        }
        if (!url.startsWith('http://') && !url.startsWith('https://')) continue;
        const res = await fetch(url);
        if (!res.ok) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 25_000_000) continue;
        const contentType = res.headers.get('content-type')?.split(';')[0].trim() ?? 'application/octet-stream';
        const rawName = url.split('/').pop()?.split('?')[0] ?? 'attachment';
        const name = decodeURIComponent(rawName) || 'attachment';
        results.push({ name, contentType, contentBase64: buf.toString('base64') });
      } catch {
        // skip failed downloads — don't block the send
      }
    }
    return results;
  }

  private async sendViaGmail(
    accessToken: string,
    dto: import('./dto/send-message.dto').SendMessageDto,
  ): Promise<{ success: boolean; messageId?: string }> {
    const toLine = dto.to.join(', ');
    const ccLine = dto.cc?.join(', ') ?? '';
    const bccLine = dto.bcc?.join(', ') ?? '';
    const headers = [
      `To: ${toLine}`,
      ccLine ? `Cc: ${ccLine}` : '',
      bccLine ? `Bcc: ${bccLine}` : '',
      `Subject: ${dto.subject}`,
      'MIME-Version: 1.0',
    ].filter(Boolean);
    const body = dto.bodyHtml ?? dto.bodyText ?? '';
    const files = dto.attachmentFiles ?? [];
    const raw =
      files.length > 0
        ? this.buildGmailMultipartMessage(headers, body, files)
        : [
          ...headers,
          'Content-Type: text/html; charset=UTF-8',
          '',
          body,
        ].join('\r\n');

    const encoded = Buffer.from(raw).toString('base64url');
    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw: encoded }),
    });
    if (!res.ok) throw new Error(`Gmail send failed: ${res.status}`);
    const data = (await res.json()) as { id: string };
    return { success: true, messageId: data.id };
  }

  private async sendViaOutlook(
    accessToken: string,
    dto: import('./dto/send-message.dto').SendMessageDto,
  ): Promise<{ success: boolean; messageId?: string }> {
    const body = {
      message: {
        subject: dto.subject,
        body: { contentType: 'HTML', content: dto.bodyHtml ?? dto.bodyText ?? '' },
        toRecipients: dto.to.map((a) => ({ emailAddress: { address: a } })),
        ccRecipients: (dto.cc ?? []).map((a) => ({ emailAddress: { address: a } })),
        bccRecipients: (dto.bcc ?? []).map((a) => ({ emailAddress: { address: a } })),
        attachments: (dto.attachmentFiles ?? []).map((file) => ({
          '@odata.type': '#microsoft.graph.fileAttachment',
          name: file.name,
          contentType: file.contentType ?? 'application/octet-stream',
          contentBytes: file.contentBase64,
        })),
      },
      saveToSentItems: true,
    };
    const res = await fetch('https://graph.microsoft.com/v1.0/me/sendMail', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Outlook send failed: ${res.status}`);
    return { success: true };
  }

  private buildGmailMultipartMessage(
    headers: string[],
    bodyHtml: string,
    files: Array<{ name: string; contentType?: string; contentBase64: string }>,
  ): string {
    const boundary = `portal360_${Date.now().toString(36)}`;
    const parts = [
      ...headers,
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: 7bit',
      '',
      bodyHtml,
    ];

    for (const file of files) {
      const filename = file.name.replace(/"/g, '\\"');
      parts.push(
        `--${boundary}`,
        `Content-Type: ${file.contentType ?? 'application/octet-stream'}; name="${filename}"`,
        'Content-Transfer-Encoding: base64',
        `Content-Disposition: attachment; filename="${filename}"`,
        '',
        file.contentBase64,
      );
    }

    parts.push(`--${boundary}--`);
    return parts.join('\r\n');
  }

  async handleWebhook(
    provider: string,
    body: unknown,
    validationToken?: string,
  ): Promise<{ received: boolean } | string> {
    this.logger.log({ msg: 'webhook_received', provider });

    // Lazy-import to avoid circular DI — EmailWebhookService is resolved at runtime
    // via the module registry when handleWebhook is called from the controller.
    // We use a ModuleRef-free approach: the controller injects EmailWebhookService
    // directly and calls it. This stub remains for backward-compat only.
    return { received: true };
  }

  private async runAutomationRules(message: any, account: any) {
    try {
      // 1. Fetch Rules (JSON structures handles directly)
      const rules = await this.prisma.emailRule.findMany({
        where: {
          clientId: account.clientId,
          isActive: true
        },
        orderBy: { priority: 'asc' },
      });

      if (!rules.length) return;

      for (const rule of rules) {
        let isMatch = false;
        const conditions = rule.conditions as any[];

        // 2. Condition Check Logic
        for (const cond of conditions) {
          const emailValue = (message[cond.field.toLowerCase()] || '').toString().toLowerCase();
          const targetValue = cond.value.toLowerCase();

          if (cond.operator === 'STARTS_WITH') {
            isMatch = emailValue.startsWith(targetValue);
          } else if (cond.operator === 'CONTAINS') {
            isMatch = emailValue.includes(targetValue);
          } else if (cond.operator === 'EQUALS') {
            isMatch = emailValue === targetValue;
          }

          if (isMatch) break;
        }

        // 3. Action Execution
        if (isMatch) {
          const actions = rule.actions as any[];
          for (const action of actions) {
            if (action.type === 'FORWARD_TO') {
              this.logger.log(`[Automation] Rule "${rule.name}" matched. Forwarding to ${action.value}`);

              // System-level dummy actor for sending
              const systemActor: any = {
                clientId: account.clientId,
                userId: 'SYSTEM_AUTOMATION'
              };

              await this.sendEmail(systemActor, {
                accountId: account.id,
                to: [action.value],
                subject: `[Auto-Forward]: ${message.subject}`,
                bodyHtml: `
                <div style="font-family: sans-serif; border-left: 4px solid #4F46E5; padding-left: 15px;">
                  <p style="color: #64748b; font-size: 12px;">This email was automatically forwarded by your CRM Rules Engine.</p>
                  <hr />
                  ${message.snippet || 'No content preview available.'}
                </div>
              `,
              });
            }
          }
          // Agar "Stop Processing" on hai to aglay rules skip karein
          if (rule.stopIfMatch) break;
        }
      }
    } catch (error: any) {
      this.logger.error(`Automation failed for message ${message.id}: ${error.message}`);
    }
  }
}


// private async syncOutlook(
//   account: {
//     id: string;
//     clientId: string;
//     emailAddress: string;
//     syncMetadata: unknown;
//     syncFromDate: Date | null;
//     saveAttachments: boolean;
//   },
//   accessToken: string,
// ): Promise<{ inserted: number; updated: number }> {
//   const folders: Array<{
//     id: string;
//     folder: EmailFolder;
//     dateField: 'receivedDateTime' | 'sentDateTime';
//   }> = [
//       { id: 'inbox', folder: EmailFolder.INBOX, dateField: 'receivedDateTime' },
//       { id: 'sentitems', folder: EmailFolder.SENT, dateField: 'sentDateTime' },
//       { id: 'archive', folder: EmailFolder.ARCHIVE, dateField: 'receivedDateTime' },
//       { id: 'junkemail', folder: EmailFolder.SPAM, dateField: 'receivedDateTime' },
//       { id: 'deleteditems', folder: EmailFolder.TRASH, dateField: 'receivedDateTime' },
//     ];

//   let inserted = 0;
//   let updated = 0;

//   for (const folderConfig of folders) {
//     let url: string | undefined = this.outlookMessagesUrl(
//       folderConfig.id,
//       account.syncFromDate,
//       folderConfig.dateField,
//     );
//     let pageCount = 0;

//     while (url && pageCount < 5) {
//       pageCount++;
//       const res = await fetch(url, {
//         headers: { Authorization: `Bearer ${accessToken}` },
//       });
//       if (!res.ok) {
//         this.logger.warn({
//           msg: 'outlook_folder_sync_failed',
//           folder: folderConfig.id,
//           status: res.status,
//         });
//         break;
//       }
//       const data = (await res.json()) as {
//         value?: Record<string, unknown>[];
//         '@odata.nextLink'?: string;
//       };

//       for (const msg of data.value ?? []) {
//         const externalId = msg.id as string | undefined;
//         if (!externalId) continue;

//         const existing = await this.prisma.emailMessage.findFirst({
//           where: { accountId: account.id, externalId },
//           select: { id: true },
//         });

//         const from = msg.from as
//           | { emailAddress?: { address?: string; name?: string } }
//           | undefined;
//         const receivedAtRaw =
//           folderConfig.folder === EmailFolder.SENT
//             ? (msg.sentDateTime as string | undefined)
//             : (msg.receivedDateTime as string | undefined);

//         await this.messages.importMessage({
//           clientId: account.clientId,
//           accountId: account.id,
//           externalId,
//           externalThreadId: msg.conversationId as string | undefined,
//           subject: (msg.subject as string) || '(no subject)',
//           snippet: msg.bodyPreview as string | undefined,
//           fromName: from?.emailAddress?.name,
//           fromAddress: from?.emailAddress?.address ?? account.emailAddress,
//           toAddresses: (
//             (msg.toRecipients as Array<{ emailAddress?: { address?: string } }>) ??
//             []
//           )
//             .map((r) => r.emailAddress?.address ?? '')
//             .filter(Boolean),
//           folder: folderConfig.folder,
//           isRead: (msg.isRead as boolean) ?? false,
//           receivedAt: receivedAtRaw ? new Date(receivedAtRaw) : new Date(),
//           hasAttachments: account.saveAttachments
//             ? ((msg.hasAttachments as boolean) ?? false)
//             : false,
//           attachments: [],
//         });

//         if (existing) updated++;
//         else inserted++;
//       }

//       url = data['@odata.nextLink'];
//     }
//   }

//   await this.accounts.updateSyncMeta(account.id, {
//     outlookLastSyncAt: new Date().toISOString(),
//   });

//   return { inserted, updated };
// }

// private async syncGmail(
//   account: {
//     id: string;
//     clientId: string;
//     emailAddress: string;
//     syncMetadata: unknown;
//     syncFromDate: Date | null;
//     saveAttachments: boolean;
//   },
//   accessToken: string,
// ): Promise<{ inserted: number; updated: number }> {
//   const meta = (account.syncMetadata as Record<string, string> | null) ?? {};
//   const pageToken: string | undefined = meta.nextPageToken;

//   const params = new URLSearchParams({
//     maxResults: '100',
//     q: `(in:inbox OR in:sent)${this.gmailAfterQuery(account.syncFromDate)}`,
//   });
//   if (pageToken) params.set('pageToken', pageToken);

//   const listRes = await fetch(
//     `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params}`,
//     { headers: { Authorization: `Bearer ${accessToken}` } },
//   );
//   if (!listRes.ok) throw new Error(`Gmail list failed: ${listRes.status}`);
//   const listData = (await listRes.json()) as {
//     messages?: { id: string }[];
//     nextPageToken?: string;
//   };

//   let inserted = 0;
//   let updated = 0;

//   for (const { id } of listData.messages ?? []) {
//     const msgRes = await fetch(
//       `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=full`,
//       { headers: { Authorization: `Bearer ${accessToken}` } },
//     );
//     if (!msgRes.ok) continue;
//     const msg = (await msgRes.json()) as Record<string, unknown>;

//     const headers = (msg.payload as Record<string, unknown>)?.headers as Array<{
//       name: string;
//       value: string;
//     }> | undefined;
//     const getHeader = (name: string) =>
//       headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';

//     const subject = getHeader('Subject') || '(no subject)';
//     const from = getHeader('From');
//     const to = getHeader('To');
//     const date = getHeader('Date');
//     const labelIds = (msg.labelIds as string[]) ?? [];

//     const fromMatch = from.match(/^(?:"?(.+?)"?\s)?<?([^>]+)>?$/);
//     const fromName = fromMatch?.[1];
//     const fromAddress = fromMatch?.[2] ?? from;

//     const folder = labelIds.includes('SENT')
//       ? EmailFolder.SENT
//       : labelIds.includes('TRASH')
//         ? EmailFolder.TRASH
//         : labelIds.includes('SPAM')
//           ? EmailFolder.SPAM
//           : EmailFolder.INBOX;

//     const isRead = !labelIds.includes('UNREAD');

//     const existing = await this.prisma.emailMessage.findFirst({
//       where: { accountId: account.id, externalId: id },
//       select: { id: true },
//     });

//     await this.messages.importMessage({
//       clientId: account.clientId,
//       accountId: account.id,
//       externalId: id,
//       externalThreadId: msg.threadId as string | undefined,
//       subject,
//       snippet: msg.snippet as string | undefined,
//       fromName,
//       fromAddress,
//       toAddresses: to ? [to] : [],
//       folder,
//       isRead,
//       receivedAt: date ? new Date(date) : new Date(),
//       hasAttachments: account.saveAttachments
//         ? JSON.stringify(msg.payload ?? {}).includes('"attachmentId"')
//         : false,
//       attachments: [],
//       providerLabels: labelIds,
//     });

//     if (existing) updated++;
//     else inserted++;
//   }

//   await this.accounts.updateSyncMeta(account.id, {
//     nextPageToken: listData.nextPageToken ?? null,
//   });

//   return { inserted, updated };
// }
