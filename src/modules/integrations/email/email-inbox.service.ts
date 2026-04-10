import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { IntegrationProvider } from '@prisma/client';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { IntegrationTokenService } from '../integration-token.service';
import { IntegrationsRepository } from '../integrations.repository';

export type InboxMessageSummaryDto = {
  id: string;
  threadId?: string;
  subject: string;
  from: string;
  snippet: string;
  receivedAt: string;
  isRead?: boolean;
};

export type InboxListResultDto = {
  provider: 'GMAIL' | 'OUTLOOK';
  messages: InboxMessageSummaryDto[];
  nextCursor: string | null;
};

export type EmailMessageDetailDto = {
  provider: 'GMAIL' | 'OUTLOOK';
  id: string;
  subject: string;
  from: string;
  to: string[];
  receivedAt: string;
  isRead?: boolean;
  bodyText?: string;
  bodyHtml?: string;
};

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

@Injectable()
export class EmailInboxService {
  private readonly logger = new Logger(EmailInboxService.name);

  constructor(
    private readonly repo: IntegrationsRepository,
    private readonly tokens: IntegrationTokenService,
  ) {}

  private requireOwner(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new ForbiddenException('Client scope required');
    return actor.clientId;
  }

  private async getConnection(
    clientId: string,
    provider: Extract<IntegrationProvider, 'GMAIL' | 'OUTLOOK'>,
  ) {
    const conn = await this.repo.findConnectionByClientProvider(clientId, provider);
    if (!conn) {
      throw new NotFoundException(
        `No ${provider} mailbox connected for this workspace`,
      );
    }
    return conn;
  }

  async listInbox(
    actor: AuthenticatedUser,
    provider: 'GMAIL' | 'OUTLOOK',
    cursor?: string,
    limit = DEFAULT_LIMIT,
  ): Promise<InboxListResultDto> {
    const clientId = this.requireOwner(actor);
    const take = Math.min(Math.max(1, limit), MAX_LIMIT);
    if (provider === 'GMAIL') {
      return this.listGmailInbox(clientId, cursor, take);
    }
    return this.listOutlookInbox(clientId, cursor, take);
  }

  async getMessage(
    actor: AuthenticatedUser,
    provider: 'GMAIL' | 'OUTLOOK',
    messageId: string,
  ): Promise<EmailMessageDetailDto> {
    const clientId = this.requireOwner(actor);
    if (!messageId?.trim()) {
      throw new BadRequestException('messageId is required');
    }
    if (provider === 'GMAIL') {
      return this.getGmailMessage(clientId, messageId.trim());
    }
    return this.getOutlookMessage(clientId, messageId.trim());
  }

  private async listGmailInbox(
    clientId: string,
    pageToken: string | undefined,
    maxResults: number,
  ): Promise<InboxListResultDto> {
    const conn = await this.getConnection(clientId, 'GMAIL');
    const access = await this.tokens.ensureGmailAccessToken(conn);
    const sp = new URLSearchParams({
      maxResults: String(maxResults),
      labelIds: 'INBOX',
    });
    if (pageToken) sp.set('pageToken', pageToken);
    const listUrl = `https://gmail.googleapis.com/gmail/v1/users/me/messages?${sp.toString()}`;
    const listRes = await fetch(listUrl, {
      headers: { Authorization: `Bearer ${access}` },
    });
    const listJson = (await listRes.json()) as {
      messages?: Array<{ id: string; threadId?: string }>;
      nextPageToken?: string;
      resultSizeEstimate?: number;
    };
    if (!listRes.ok) {
      this.logger.warn({ msg: 'gmail_list_failed', status: listRes.status, listJson });
      throw new BadRequestException('Could not load Gmail inbox.');
    }
    const refs = listJson.messages ?? [];
    const summaries: InboxMessageSummaryDto[] = [];
    for (const ref of refs) {
      try {
        const m = await this.fetchGmailMessageMinimal(access, ref.id);
        summaries.push({
          id: ref.id,
          threadId: ref.threadId ?? m.threadId,
          subject: m.subject,
          from: m.from,
          snippet: m.snippet,
          receivedAt: m.receivedAt,
          isRead: m.isRead,
        });
      } catch (e) {
        this.logger.debug({
          msg: 'gmail_message_minimal_skip',
          id: ref.id,
          err: (e as Error).message,
        });
      }
    }
    return {
      provider: 'GMAIL',
      messages: summaries,
      nextCursor: listJson.nextPageToken ?? null,
    };
  }

  private async fetchGmailMessageMinimal(
    access: string,
    messageId: string,
  ): Promise<{
    subject: string;
    from: string;
    snippet: string;
    receivedAt: string;
    threadId?: string;
    isRead?: boolean;
  }> {
    const sp = new URLSearchParams({ format: 'metadata' });
    for (const h of ['Subject', 'From', 'Date']) sp.append('metadataHeaders', h);
    const url = `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?${sp.toString()}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${access}` },
    });
    const data = (await res.json()) as {
      snippet?: string;
      threadId?: string;
      labelIds?: string[];
      payload?: { headers?: Array<{ name: string; value: string }> };
    };
    if (!res.ok) {
      throw new Error('gmail_get_failed');
    }
    const headers = data.payload?.headers ?? [];
    const map: Record<string, string> = {};
    for (const h of headers) {
      map[h.name.toLowerCase()] = h.value;
    }
    const subject = map.subject ?? '(no subject)';
    const from = map.from ?? '';
    const dateHdr = map.date ?? new Date().toUTCString();
    const receivedAt = new Date(dateHdr).toISOString();
    return {
      subject,
      from,
      snippet: data.snippet ?? '',
      receivedAt,
      threadId: data.threadId,
      isRead: !(data.labelIds ?? []).includes('UNREAD'),
    };
  }

  private async listOutlookInbox(
    clientId: string,
    cursor: string | undefined,
    top: number,
  ): Promise<InboxListResultDto> {
    const conn = await this.getConnection(clientId, 'OUTLOOK');
    const access = await this.tokens.ensureOutlookAccessToken(conn);
    let url: string;
    if (cursor?.trim()) {
      try {
        url = Buffer.from(cursor.trim(), 'base64url').toString('utf8');
      } catch {
        throw new BadRequestException('Invalid inbox cursor');
      }
      if (!url.startsWith('https://graph.microsoft.com/')) {
        throw new BadRequestException('Invalid inbox cursor');
      }
    } else {
      const sp = new URLSearchParams({
        $top: String(top),
        $orderby: 'receivedDateTime desc',
        $select:
          'id,subject,from,bodyPreview,receivedDateTime,isRead,conversationId',
      });
      url = `https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?${sp.toString()}`;
    }
    const res = await fetch(url, { headers: { Authorization: `Bearer ${access}` } });
    const data = (await res.json()) as {
      value?: Array<{
        id: string;
        subject?: string;
        from?: { emailAddress?: { name?: string; address?: string } };
        bodyPreview?: string;
        receivedDateTime?: string;
        isRead?: boolean;
        conversationId?: string;
      }>;
      '@odata.nextLink'?: string;
    };
    if (!res.ok) {
      this.logger.warn({ msg: 'outlook_inbox_list_failed', status: res.status, data });
      throw new BadRequestException('Could not load Outlook inbox.');
    }
    const rows = data.value ?? [];
    const messages: InboxMessageSummaryDto[] = rows.map((r) => {
      const addr = r.from?.emailAddress;
      const fromStr = addr
        ? `${addr.name ? `${addr.name} ` : ''}<${addr.address ?? ''}>`.trim()
        : '';
      return {
        id: r.id,
        threadId: r.conversationId,
        subject: r.subject ?? '(no subject)',
        from: fromStr,
        snippet: r.bodyPreview ?? '',
        receivedAt: r.receivedDateTime
          ? new Date(r.receivedDateTime).toISOString()
          : new Date().toISOString(),
        isRead: r.isRead,
      };
    });
    const nextLink = data['@odata.nextLink'];
    const nextCursor = nextLink
      ? Buffer.from(nextLink, 'utf8').toString('base64url')
      : null;
    return { provider: 'OUTLOOK', messages, nextCursor };
  }

  private async getGmailMessage(
    clientId: string,
    messageId: string,
  ): Promise<EmailMessageDetailDto> {
    const conn = await this.getConnection(clientId, 'GMAIL');
    const access = await this.tokens.ensureGmailAccessToken(conn);
    const url = `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?format=full`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${access}` },
    });
    const data = (await res.json()) as GmailFullMessage;
    if (!res.ok) {
      throw new NotFoundException('Message not found');
    }
    const headers = flattenGmailHeaders(data.payload);
    const subject = headers.subject ?? '(no subject)';
    const from = headers.from ?? '';
    const toRaw = headers.to ?? '';
    const to = toRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const dateHdr = headers.date ?? new Date().toUTCString();
    const { text, html } = extractGmailBody(data.payload);
    return {
      provider: 'GMAIL',
      id: messageId,
      subject,
      from,
      to,
      receivedAt: new Date(dateHdr).toISOString(),
      bodyText: text,
      bodyHtml: html,
    };
  }

  private async getOutlookMessage(
    clientId: string,
    messageId: string,
  ): Promise<EmailMessageDetailDto> {
    const conn = await this.getConnection(clientId, 'OUTLOOK');
    const access = await this.tokens.ensureOutlookAccessToken(conn);
    const sp = new URLSearchParams({
      $select: 'subject,from,toRecipients,body,receivedDateTime,isRead',
    });
    const url = `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(messageId)}?${sp.toString()}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${access}` },
    });
    const r = (await res.json()) as {
      subject?: string;
      from?: { emailAddress?: { name?: string; address?: string } };
      toRecipients?: Array<{ emailAddress?: { name?: string; address?: string } }>;
      body?: { contentType?: string; content?: string };
      receivedDateTime?: string;
      isRead?: boolean;
    };
    if (!res.ok) {
      throw new NotFoundException('Message not found');
    }
    const addr = r.from?.emailAddress;
    const fromStr = addr
      ? `${addr.name ? `${addr.name} ` : ''}<${addr.address ?? ''}>`.trim()
      : '';
    const to = (r.toRecipients ?? [])
      .map((t) => {
        const a = t.emailAddress;
        return a?.address ? (a.name ? `${a.name} <${a.address}>` : a.address) : '';
      })
      .filter(Boolean);
    const ct = r.body?.contentType?.toLowerCase() ?? '';
    const content = r.body?.content ?? '';
    return {
      provider: 'OUTLOOK',
      id: messageId,
      subject: r.subject ?? '(no subject)',
      from: fromStr,
      to,
      receivedAt: r.receivedDateTime
        ? new Date(r.receivedDateTime).toISOString()
        : new Date().toISOString(),
      isRead: r.isRead,
      bodyHtml: ct.includes('html') ? content : undefined,
      bodyText: ct.includes('html') ? undefined : content,
    };
  }
}

type GmailPart = {
  mimeType?: string;
  body?: { data?: string; size?: number };
  parts?: GmailPart[];
};

type GmailPayload = {
  headers?: Array<{ name: string; value: string }>;
  parts?: GmailPart[];
  body?: { data?: string };
  mimeType?: string;
};

type GmailFullMessage = {
  payload?: GmailPayload;
};

function flattenGmailHeaders(
  payload?: GmailPayload,
): Record<string, string> {
  const map: Record<string, string> = {};
  const headers = payload?.headers ?? [];
  for (const h of headers) {
    map[h.name.toLowerCase()] = h.value;
  }
  return map;
}

function decodeGmailBodyData(b64url: string): string {
  const pad = b64url.length % 4 === 0 ? '' : '='.repeat(4 - (b64url.length % 4));
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/') + pad;
  return Buffer.from(b64, 'base64').toString('utf8');
}

function extractGmailBody(
  payload?: GmailPayload,
): { text?: string; html?: string } {
  let text: string | undefined;
  let html: string | undefined;
  const visit = (p?: GmailPart) => {
    if (!p) return;
    const mt = p.mimeType?.toLowerCase() ?? '';
    if (p.body?.data) {
      const raw = decodeGmailBodyData(p.body.data);
      if (mt === 'text/plain') text = raw;
      if (mt === 'text/html') html = raw;
    }
    if (p.parts) for (const c of p.parts) visit(c);
  };
  if (payload?.body?.data) {
    const mt = payload.mimeType?.toLowerCase() ?? '';
    const raw = decodeGmailBodyData(payload.body.data);
    if (mt === 'text/plain') text = raw;
    if (mt === 'text/html') html = raw;
  }
  if (payload?.parts) for (const c of payload.parts) visit(c);
  return { text, html };
}
