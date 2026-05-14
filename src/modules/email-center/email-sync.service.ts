import { Injectable, Logger } from '@nestjs/common';
import { EmailAccountProvider, EmailFolder } from '@prisma/client';
import {
  decryptIntegrationSecret,
  encryptIntegrationSecret,
} from '../../common/crypto/integration-token.crypto';
import { OutlookOAuthService } from '../integrations/email/outlook-oauth.service';
import { PrismaService } from '../../prisma/prisma.service';
import { EmailAccountsService } from './email-accounts.service';
import { EmailMessagesService } from './email-messages.service';

const TOKEN_SKEW_MS = 5 * 60 * 1000;

@Injectable()
export class EmailSyncService {
  private readonly logger = new Logger(EmailSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: EmailAccountsService,
    private readonly messages: EmailMessagesService,
    private readonly outlookOAuth: OutlookOAuthService,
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
        toAddresses: to ? [to] : [],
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
        OR: [{ userId: actor.userId }, { allowOrgSend: true }],
      },
    });
    if (!account) throw new Error('Email account not found');

    if (dto.attachmentUrls?.length) {
      const fetched = await this.fetchAttachmentUrls(dto.attachmentUrls);
      if (fetched.length) {
        dto.attachmentFiles = [...(dto.attachmentFiles ?? []), ...fetched];
      }
    }

    if (account.provider === EmailAccountProvider.GMAIL) {
      const accessToken = this.decryptToken(account.accessTokenEnc);
      return this.sendViaGmail(accessToken, dto);
    }

    if (account.provider === EmailAccountProvider.OUTLOOK) {
      let accessToken = await this.ensureOutlookAccessToken(account);
      try {
        return await this.sendViaOutlook(accessToken, dto);
      } catch (err) {
        if (err instanceof Error && err.message.includes('401')) {
          // Token expired between the check and the send — force-refresh and retry once
          accessToken = await this.refreshOutlookToken(account);
          return this.sendViaOutlook(accessToken, dto);
        }
        throw err;
      }
    }

    throw new Error('Unsupported provider for sending');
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

  async handleWebhook(provider: string, body: unknown): Promise<{ received: boolean }> {
    this.logger.log({ msg: 'webhook_received', provider, body });
    // Gmail push notifications contain base64-encoded message data
    // Outlook webhooks contain subscription validation or change notifications
    // Trigger a background sync for affected accounts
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
