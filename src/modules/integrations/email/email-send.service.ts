import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { IntegrationProvider } from '@prisma/client';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import { IntegrationTokenService } from '../integration-token.service';
import { IntegrationsRepository } from '../integrations.repository';
import type { SendEmailDto } from './dto/send-email.dto';

function toBase64Url(buf: Buffer): string {
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function buildRfc822(
  toList: string[],
  ccList: string[],
  bccList: string[],
  subject: string,
  bodyText?: string,
  bodyHtml?: string,
): string {
  const hasHtml = Boolean(bodyHtml?.trim());
  const body = hasHtml ? bodyHtml!.trim() : (bodyText ?? '').trim();
  if (!body) {
    throw new BadRequestException('Provide bodyText or bodyHtml');
  }
  const encodedSubject = Buffer.from(subject, 'utf8').toString('base64');
  const b64Subject = `=?UTF-8?B?${encodedSubject}?=`;
  if (hasHtml) {
    const ccHeader = ccList.length ? [`Cc: ${ccList.join(', ')}`] : [];
    const bccHeader = bccList.length ? [`Bcc: ${bccList.join(', ')}`] : [];
    return [
      `To: ${toList.join(', ')}`,
      ...ccHeader,
      ...bccHeader,
      `Subject: ${b64Subject}`,
      'MIME-Version: 1.0',
      'Content-Type: text/html; charset=UTF-8',
      '',
      body,
    ].join('\r\n');
  }
  return [
    `To: ${toList.join(', ')}`,
    ...(ccList.length ? [`Cc: ${ccList.join(', ')}`] : []),
    ...(bccList.length ? [`Bcc: ${bccList.join(', ')}`] : []),
    `Subject: ${b64Subject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    '',
    body,
  ].join('\r\n');
}

@Injectable()
export class EmailSendService {
  private readonly logger = new Logger(EmailSendService.name);

  constructor(
    private readonly repo: IntegrationsRepository,
    private readonly tokens: IntegrationTokenService,
  ) {}

  private requireOwner(actor: AuthenticatedUser): string {
    if (!actor.clientId) throw new ForbiddenException('Client scope required');
    return actor.clientId;
  }

  private parseTo(raw: string): string[] {
    return [
      ...new Set(
        raw
          .split(/[,;]/)
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ];
  }

  async send(actor: AuthenticatedUser, dto: SendEmailDto) {
    const clientId = this.requireOwner(actor);
    const provider = dto.provider;
    const conn = await this.repo.findConnectionByClientProvider(
      clientId,
      provider,
    );
    if (!conn) {
      throw new NotFoundException(
        `No ${provider} mailbox connected for this workspace`,
      );
    }

    const toList = this.parseTo(dto.to);
    const ccList = this.parseTo(dto.cc ?? '');
    const bccList = this.parseTo(dto.bcc ?? '');
    if (!toList.length) {
      throw new BadRequestException('At least one recipient is required');
    }

    if (provider === IntegrationProvider.GMAIL) {
      const access = await this.tokens.ensureGmailAccessToken(conn);
      const raw = buildRfc822(
        toList,
        ccList,
        bccList,
        dto.subject,
        dto.bodyText,
        dto.bodyHtml,
      );
      const encoded = toBase64Url(Buffer.from(raw, 'utf8'));
      const res = await fetch(
        'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${access}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ raw: encoded }),
        },
      );
      const data = (await res.json()) as Record<string, unknown>;
      if (!res.ok) {
        this.logger.warn({ msg: 'gmail_send_failed', status: res.status, data });
        const errObj = data.error as { message?: string } | undefined;
        const msg =
          typeof errObj?.message === 'string'
            ? errObj.message
            : `Gmail send failed (${res.status})`;
        throw new BadRequestException(msg);
      }
      return { sent: true, provider, id: data.id as string | undefined };
    }

    if (provider === IntegrationProvider.OUTLOOK) {
      const access = await this.tokens.ensureOutlookAccessToken(conn);
      const content =
        dto.bodyHtml?.trim() ||
        dto.bodyText?.trim() ||
        (() => {
          throw new BadRequestException('Provide bodyText or bodyHtml');
        })();
      const contentType = dto.bodyHtml?.trim() ? 'HTML' : 'Text';
      const res = await fetch('https://graph.microsoft.com/v1.0/me/sendMail', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${access}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            subject: dto.subject,
            body: {
              contentType,
              content,
            },
            toRecipients: toList.map((address) => ({
              emailAddress: { address },
            })),
            ...(ccList.length
              ? {
                  ccRecipients: ccList.map((address) => ({
                    emailAddress: { address },
                  })),
                }
              : {}),
            ...(bccList.length
              ? {
                  bccRecipients: bccList.map((address) => ({
                    emailAddress: { address },
                  })),
                }
              : {}),
          },
        }),
      });
      if (!res.ok) {
        const errText = await res.text();
        this.logger.warn({
          msg: 'outlook_send_failed',
          status: res.status,
          errText: errText.slice(0, 500),
        });
        throw new BadRequestException(`Outlook send failed (${res.status})`);
      }
      return { sent: true, provider };
    }

    throw new BadRequestException('Unsupported provider');
  }
}
