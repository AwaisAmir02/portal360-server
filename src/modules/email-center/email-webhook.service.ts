import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailAccountProvider, EmailFolder } from '@prisma/client';
import {
  decryptIntegrationSecret,
  encryptIntegrationSecret,
} from '../../common/crypto/integration-token.crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { OutlookOAuthService } from '../integrations/email/outlook-oauth.service';
import { EmailMessagesService } from './email-messages.service';
import { parseEmailAddresses } from '../../common/utils/parse-email-addresses';

const TOKEN_SKEW_MS = 5 * 60 * 1000;

@Injectable()
export class EmailWebhookService {
  private readonly logger = new Logger(EmailWebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly messages: EmailMessagesService,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
    private readonly outlookOAuth: OutlookOAuthService,
  ) {}

  private get encKey(): string {
    return process.env.INTEGRATION_ENCRYPTION_KEY ?? '';
  }

  private decrypt(enc: string): string {
    return decryptIntegrationSecret(enc, this.encKey);
  }

  private get webhookBaseUrl(): string {
    return (
      process.env.GMAIL_WEBHOOK_BASE_URL?.trim().replace(/\/$/, '') ||
      process.env.API_PUBLIC_URL?.trim().replace(/\/$/, '') ||
      ''
    );
  }

  private get outlookWebhookSecret(): string {
    return process.env.OUTLOOK_WEBHOOK_SECRET?.trim() || 'portal360-wh-secret';
  }

  // ── Token helpers ──────────────────────────────────────────────────────────

  private async ensureOutlookToken(account: {
    id: string;
    accessTokenEnc: string;
    refreshTokenEnc: string | null;
    tokenExpiresAt: Date | null;
  }): Promise<string> {
    const expiresAt = account.tokenExpiresAt?.getTime() ?? 0;
    if (expiresAt > Date.now() + TOKEN_SKEW_MS) {
      return this.decrypt(account.accessTokenEnc);
    }
    if (!account.refreshTokenEnc) {
      throw new Error('Outlook refresh token missing');
    }
    const refresh = this.decrypt(account.refreshTokenEnc);
    const t = await this.outlookOAuth.refreshAccessToken(refresh);
    await this.prisma.emailAccount.update({
      where: { id: account.id },
      data: {
        accessTokenEnc: encryptIntegrationSecret(t.access_token, this.encKey),
        refreshTokenEnc: t.refresh_token
          ? encryptIntegrationSecret(t.refresh_token, this.encKey)
          : account.refreshTokenEnc,
        tokenExpiresAt: new Date(Date.now() + (t.expires_in ?? 3600) * 1000),
      },
    });
    return t.access_token;
  }

  // ── Gmail Watch API ────────────────────────────────────────────────────────

  async setupGmailWatch(accountId: string): Promise<void> {
    const account = await this.prisma.emailAccount.findUnique({
      where: { id: accountId },
    });
    if (!account || account.provider !== EmailAccountProvider.GMAIL) return;

    const topicName =
      process.env.GMAIL_PUBSUB_TOPIC ||
      'projects/portal360/topics/portal360-gmail-push';

    try {
      const accessToken = this.decrypt(account.accessTokenEnc);
      const res = await fetch(
        'https://gmail.googleapis.com/gmail/v1/users/me/watch',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            topicName,
            labelIds: ['INBOX', 'SENT'],
          }),
        },
      );
      if (!res.ok) {
        const err = await res.text();
        this.logger.warn({
          msg: 'gmail_watch_failed',
          accountId,
          status: res.status,
          err,
        });
        return;
      }
      const data = (await res.json()) as {
        historyId?: string;
        expiration?: string;
      };
      const expiresAt = data.expiration
        ? new Date(Number(data.expiration))
        : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

      await this.prisma.emailAccount.update({
        where: { id: accountId },
        data: {
          webhookSubscriptionId: data.historyId ?? null,
          webhookExpiresAt: expiresAt,
        },
      });
      this.logger.log({
        msg: 'gmail_watch_registered',
        accountId,
        historyId: data.historyId,
        expiresAt,
      });
    } catch (err) {
      this.logger.error({
        msg: 'gmail_watch_error',
        accountId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // ── Outlook Graph Webhook ──────────────────────────────────────────────────

  async setupOutlookWebhook(accountId: string): Promise<void> {
    const account = await this.prisma.emailAccount.findUnique({
      where: { id: accountId },
    });
    if (!account || account.provider !== EmailAccountProvider.OUTLOOK) return;

    const notificationUrl = `${this.webhookBaseUrl}/api/email-center/webhooks/microsoft?accountId=${accountId}`;
    const expiresAt = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000); // 2 days

    try {
      const accessToken = await this.ensureOutlookToken(account);
      const res = await fetch('https://graph.microsoft.com/v1.0/subscriptions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          changeType: 'created',
          notificationUrl,
          resource: 'me/mailFolders/inbox/messages',
          expirationDateTime: expiresAt.toISOString(),
          clientState: this.outlookWebhookSecret,
        }),
      });

      if (!res.ok) {
        const err = await res.text();
        this.logger.warn({
          msg: 'outlook_webhook_failed',
          accountId,
          status: res.status,
          err,
        });
        return;
      }
      const data = (await res.json()) as { id?: string; expirationDateTime?: string };
      await this.prisma.emailAccount.update({
        where: { id: accountId },
        data: {
          webhookSubscriptionId: data.id ?? null,
          webhookExpiresAt: data.expirationDateTime
            ? new Date(data.expirationDateTime)
            : expiresAt,
        },
      });
      this.logger.log({
        msg: 'outlook_webhook_registered',
        accountId,
        subscriptionId: data.id,
      });
    } catch (err) {
      this.logger.error({
        msg: 'outlook_webhook_error',
        accountId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // ── Webhook Renewal ────────────────────────────────────────────────────────

  async renewExpiringSubscriptions(): Promise<void> {
    const threshold = new Date(Date.now() + 12 * 60 * 60 * 1000); // 12 hours ahead
    const expiring = await this.prisma.emailAccount.findMany({
      where: {
        status: 'ACTIVE',
        webhookExpiresAt: { lte: threshold },
      },
      select: {
        id: true,
        provider: true,
        webhookSubscriptionId: true,
        accessTokenEnc: true,
        refreshTokenEnc: true,
        tokenExpiresAt: true,
      },
    });

    for (const acct of expiring) {
      try {
        if (acct.provider === EmailAccountProvider.GMAIL) {
          await this.setupGmailWatch(acct.id);
        } else if (acct.provider === EmailAccountProvider.OUTLOOK) {
          await this.renewOutlookSubscription(acct);
        }
      } catch (err) {
        this.logger.warn({
          msg: 'webhook_renewal_failed',
          accountId: acct.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  private async renewOutlookSubscription(account: {
    id: string;
    webhookSubscriptionId: string | null;
    accessTokenEnc: string;
    refreshTokenEnc: string | null;
    tokenExpiresAt: Date | null;
  }): Promise<void> {
    if (!account.webhookSubscriptionId) {
      await this.setupOutlookWebhook(account.id);
      return;
    }
    const newExpiry = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    try {
      const accessToken = await this.ensureOutlookToken(account);
      const res = await fetch(
        `https://graph.microsoft.com/v1.0/subscriptions/${account.webhookSubscriptionId}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ expirationDateTime: newExpiry.toISOString() }),
        },
      );
      if (!res.ok) {
        // Subscription may have expired — create a new one
        await this.setupOutlookWebhook(account.id);
        return;
      }
      await this.prisma.emailAccount.update({
        where: { id: account.id },
        data: { webhookExpiresAt: newExpiry },
      });
      this.logger.log({ msg: 'outlook_subscription_renewed', accountId: account.id });
    } catch {
      await this.setupOutlookWebhook(account.id);
    }
  }

  // ── Incoming Webhook Handlers ──────────────────────────────────────────────

  async handleGmailWebhook(body: unknown): Promise<void> {
    // Gmail sends: { message: { data: base64, messageId, publishTime }, subscription }
    const raw = body as Record<string, unknown>;
    const message = raw.message as Record<string, unknown> | undefined;
    if (!message?.data) {
      this.logger.warn({ msg: 'gmail_webhook_no_data' });
      return;
    }

    let parsed: { emailAddress?: string; historyId?: number };
    try {
      const decoded = Buffer.from(message.data as string, 'base64').toString('utf-8');
      parsed = JSON.parse(decoded);
    } catch {
      this.logger.warn({ msg: 'gmail_webhook_parse_error' });
      return;
    }

    if (!parsed.emailAddress) return;

    const account = await this.prisma.emailAccount.findFirst({
      where: {
        emailAddress: parsed.emailAddress.toLowerCase(),
        provider: EmailAccountProvider.GMAIL,
        status: 'ACTIVE',
      },
      select: {
        id: true,
        clientId: true,
        webhookSubscriptionId: true,
        accessTokenEnc: true,
        saveAttachments: true,
      },
    });
    if (!account) {
      this.logger.warn({
        msg: 'gmail_webhook_account_not_found',
        emailAddress: parsed.emailAddress,
      });
      return;
    }

    const startHistoryId =
      account.webhookSubscriptionId || String(parsed.historyId ?? '');
    if (!startHistoryId) return;

    await this.processGmailHistory(account, startHistoryId, parsed.historyId);
  }

  async handleOutlookWebhook(
    body: unknown,
    validationToken?: string,
  ): Promise<string | void> {
    // Outlook sends a validationToken on subscription creation — must echo it back
    if (validationToken) {
      this.logger.log({ msg: 'outlook_webhook_validation' });
      return validationToken;
    }

    const raw = body as {
      value?: Array<{
        subscriptionId?: string;
        clientState?: string;
        resourceData?: Record<string, unknown>;
        changeType?: string;
      }>;
    };

    for (const notification of raw.value ?? []) {
      if (notification.clientState !== this.outlookWebhookSecret) {
        this.logger.warn({ msg: 'outlook_webhook_invalid_clientState' });
        continue;
      }

      const subscriptionId = notification.subscriptionId;
      if (!subscriptionId) continue;

      const account = await this.prisma.emailAccount.findFirst({
        where: {
          webhookSubscriptionId: subscriptionId,
          provider: EmailAccountProvider.OUTLOOK,
          status: 'ACTIVE',
        },
        select: {
          id: true,
          clientId: true,
          accessTokenEnc: true,
          refreshTokenEnc: true,
          tokenExpiresAt: true,
          saveAttachments: true,
        },
      });

      if (!account) continue;

      // Process new message(s) from the notification
      const messageOdataId = notification.resourceData?.['@odata.id'] as string | undefined;
      if (messageOdataId) {
        await this.fetchAndImportOutlookMessage(account, messageOdataId);
      }
    }
  }

  // ── Gmail Incremental Sync ─────────────────────────────────────────────────

  private async processGmailHistory(
    account: {
      id: string;
      clientId: string;
      accessTokenEnc: string;
      saveAttachments: boolean;
    },
    startHistoryId: string,
    newHistoryId?: number,
  ): Promise<void> {
    const accessToken = this.decrypt(account.accessTokenEnc);

    const params = new URLSearchParams({
      startHistoryId,
      historyTypes: 'messageAdded',
      labelId: 'INBOX',
    });

    const res = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/history?${params}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );

    if (!res.ok) {
      this.logger.warn({
        msg: 'gmail_history_fetch_failed',
        accountId: account.id,
        status: res.status,
      });
      // Fallback: update historyId to prevent infinite retries
      if (newHistoryId) {
        await this.prisma.emailAccount.update({
          where: { id: account.id },
          data: { webhookSubscriptionId: String(newHistoryId) },
        });
      }
      return;
    }

    const data = (await res.json()) as {
      history?: Array<{
        messagesAdded?: Array<{ message: { id: string } }>;
      }>;
      historyId?: string;
    };

    const messageIds = new Set<string>();
    for (const h of data.history ?? []) {
      for (const added of h.messagesAdded ?? []) {
        messageIds.add(added.message.id);
      }
    }

    let inserted = 0;
    for (const msgId of messageIds) {
      try {
        const imported = await this.fetchAndImportGmailMessage(account, msgId, accessToken);
        if (imported) inserted++;
      } catch (err) {
        this.logger.warn({
          msg: 'gmail_message_import_failed',
          accountId: account.id,
          msgId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // Update historyId for next webhook
    const latestHistoryId = data.historyId ?? String(newHistoryId ?? startHistoryId);
    await this.prisma.emailAccount.update({
      where: { id: account.id },
      data: { webhookSubscriptionId: latestHistoryId },
    });

    if (inserted > 0) {
      await this.pushEmailNewEvent(account.clientId, inserted);
    }

    this.logger.log({
      msg: 'gmail_history_processed',
      accountId: account.id,
      inserted,
      historyId: latestHistoryId,
    });
  }

  private async fetchAndImportGmailMessage(
    account: { id: string; clientId: string; saveAttachments: boolean },
    msgId: string,
    accessToken: string,
  ): Promise<boolean> {
    const msgRes = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${msgId}?format=full`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!msgRes.ok) return false;
    const msg = (await msgRes.json()) as Record<string, unknown>;

    const headers = (
      (msg.payload as Record<string, unknown>)?.headers as Array<{
        name: string;
        value: string;
      }>
    ) ?? [];
    const getHeader = (name: string) =>
      headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';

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
      where: { accountId: account.id, externalId: msgId },
      select: { id: true },
    });

    await this.messages.importMessage({
      clientId: account.clientId,
      accountId: account.id,
      externalId: msgId,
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

    return !existing; // true = newly inserted
  }

  // ── Outlook Message Fetch ──────────────────────────────────────────────────

  private async fetchAndImportOutlookMessage(
    account: {
      id: string;
      clientId: string;
      accessTokenEnc: string;
      refreshTokenEnc: string | null;
      tokenExpiresAt: Date | null;
      saveAttachments: boolean;
    },
    odataId: string,
  ): Promise<void> {
    const accessToken = await this.ensureOutlookToken(account);

    // odataId is like "Users/{id}/Messages/{msgId}" — convert to graph URL
    const graphUrl = odataId.startsWith('https://')
      ? odataId
      : `https://graph.microsoft.com/v1.0/${odataId}`;

    const res = await fetch(
      `${graphUrl}?$select=id,conversationId,subject,bodyPreview,from,toRecipients,ccRecipients,isRead,receivedDateTime,hasAttachments`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!res.ok) {
      this.logger.warn({
        msg: 'outlook_message_fetch_failed',
        accountId: account.id,
        status: res.status,
      });
      return;
    }
    const msg = (await res.json()) as Record<string, unknown>;
    const externalId = msg.id as string | undefined;
    if (!externalId) return;

    const from = msg.from as
      | { emailAddress?: { address?: string; name?: string } }
      | undefined;

    const existing = await this.prisma.emailMessage.findFirst({
      where: { accountId: account.id, externalId },
      select: { id: true },
    });

    await this.messages.importMessage({
      clientId: account.clientId,
      accountId: account.id,
      externalId,
      externalThreadId: msg.conversationId as string | undefined,
      subject: (msg.subject as string) || '(no subject)',
      snippet: msg.bodyPreview as string | undefined,
      fromName: from?.emailAddress?.name,
      fromAddress: from?.emailAddress?.address ?? '',
      toAddresses: (
        (msg.toRecipients as Array<{ emailAddress?: { address?: string } }>) ?? []
      )
        .map((r) => r.emailAddress?.address ?? '')
        .filter(Boolean),
      ccAddresses: (
        (msg.ccRecipients as Array<{ emailAddress?: { address?: string } }>) ?? []
      )
        .map((r) => r.emailAddress?.address ?? '')
        .filter(Boolean),
      folder: EmailFolder.INBOX,
      isRead: (msg.isRead as boolean) ?? false,
      receivedAt: msg.receivedDateTime
        ? new Date(msg.receivedDateTime as string)
        : new Date(),
      hasAttachments: account.saveAttachments
        ? ((msg.hasAttachments as boolean) ?? false)
        : false,
      attachments: [],
    });

    if (!existing) {
      await this.pushEmailNewEvent(account.clientId, 1);
    }
  }

  // ── Socket.IO Push ─────────────────────────────────────────────────────────

  async pushEmailNewEvent(clientId: string, count: number): Promise<void> {
    try {
      await this.redis.publishWs({
        event: 'email:new',
        clientId,
        payload: {
          count,
          timestamp: new Date().toISOString(),
        },
      });
    } catch (err) {
      this.logger.warn({
        msg: 'email_ws_push_failed',
        clientId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async pushUnreadCountUpdate(clientId: string): Promise<void> {
    try {
      const counts = await this.prisma.emailMessage.groupBy({
        by: ['folder'],
        where: { clientId, isRead: false },
        _count: { id: true },
      });
      const payload = Object.fromEntries(
        counts.map((r) => [r.folder, r._count.id]),
      );
      await this.redis.publishWs({
        event: 'email:unread_count',
        clientId,
        payload,
      });
    } catch (err) {
      this.logger.warn({
        msg: 'email_unread_push_failed',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
