import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import sgMail from '@sendgrid/mail';
import {
  PROD_RESET_PASSWORD_BASE_URL,
  PROD_TENANT_PORTAL_ORIGIN,
  resolveResetPasswordBaseUrl,
  resolveTenantPortalBrowserOrigin,
} from '../config/portal-domains';

function isLocalDevelopmentRuntime(): boolean {
  return (process.env.NODE_ENV ?? '').trim().toLowerCase() === 'development';
}

function isLeakyOrigin(url: string): boolean {
  const lower = (url ?? '').toLowerCase();
  if (!lower) return true;
  return (
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.includes('::1') ||
    lower.includes('.azurewebsites.net') ||
    lower.includes('0.0.0.0')
  );
}

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly from: string;
  private readonly isConfigured: boolean;
  /** HTTPS PNG — works in Gmail, Outlook, Apple Mail (many clients do not render SVG in img). */
  private readonly portalEmailLogoUrl: string;

  constructor(private readonly config: ConfigService) {
    const apiKey =
      this.config.get<string>('sendgrid.apiKey') ??
      process.env.SENDGRID_API_KEY ??
      '';
    this.from =
      this.config.get<string>('sendgrid.fromEmail') ??
      process.env.SENDGRID_FROM_EMAIL ??
      'no-reply@portal360.local';
    this.portalEmailLogoUrl =
      this.config.get<string>('email.portalLogoUrl')?.trim() ||
      'https://res.cloudinary.com/dpz0exww7/image/upload/v1778464172/b3n4jj4hrzycpv915e4e.png';
    this.isConfigured = apiKey.length > 0;
    if (this.isConfigured) {
      sgMail.setApiKey(apiKey);
    } else {
      this.logger.warn('SendGrid API key missing; email sending is disabled.');
    }
  }

  /**
   * Reset-password URL used inside customer emails. Computed at SEND time
   * (not at boot) so we never bake a stale value into the service:
   *  - Production / staging / any non-`development` runtime → always the
   *    hardcoded live URL. Stale `RESET_PASSWORD_BASE_URL` is ignored.
   *  - Local dev → respects `RESET_PASSWORD_BASE_URL` if explicit AND does
   *    not look like a leaky origin (localhost / azurewebsites.net).
   *  - Defensive last-resort guard: even if everything above somehow returned
   *    a leaky URL, we still force `PROD_RESET_PASSWORD_BASE_URL`. This is
   *    the "ek baar hardcode kar do" the team kept asking for.
   */
  private get resetBaseUrl(): string {
    if (!isLocalDevelopmentRuntime()) {
      return PROD_RESET_PASSWORD_BASE_URL;
    }
    const fromConfig =
      this.config.get<string>('auth.resetPasswordBaseUrl') ??
      process.env.RESET_PASSWORD_BASE_URL ??
      resolveResetPasswordBaseUrl(process.env);
    if (isLeakyOrigin(fromConfig)) {
      this.logger.warn(
        `resetBaseUrl override "${fromConfig}" looks like a leaky/local origin — falling back to ${PROD_RESET_PASSWORD_BASE_URL}`,
      );
      return PROD_RESET_PASSWORD_BASE_URL;
    }
    return fromConfig.replace(/\/+$/, '');
  }

  /**
   * Tenant portal origin used for buttons in invite / branded emails. Same
   * resolve-at-send-time rules as {@link resetBaseUrl}.
   */
  private get appPublicUrl(): string {
    if (!isLocalDevelopmentRuntime()) {
      return PROD_TENANT_PORTAL_ORIGIN;
    }
    const appUrlFromConfig = (
      this.config.get<string>('auth.appPublicUrl') ??
      process.env.APP_PUBLIC_URL ??
      process.env.NEXT_PUBLIC_APP_URL ??
      ''
    ).replace(/\/+$/, '');
    const resolved =
      appUrlFromConfig || resolveTenantPortalBrowserOrigin(process.env);
    if (isLeakyOrigin(resolved)) {
      return PROD_TENANT_PORTAL_ORIGIN;
    }
    return resolved;
  }

  /** True when `SENDGRID_API_KEY` is set — OTP and transactional mail can be sent. */
  isDeliveryConfigured(): boolean {
    return this.isConfigured;
  }

  async sendWelcomeEmail(email: string, name: string): Promise<void> {
    const inner = `
      <p style="margin:0 0 16px;font-size:16px;line-height:1.5;color:#0f172a;">Hi ${this.escapeHtml(name)},</p>
      <p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#334155;">Your Portal360 workspace is ready. Open the app to invite your team, connect tools, and run workflows in one place.</p>
    `;
    await this.sendEmail(
      email,
      'Welcome to Portal360',
      this.wrapBrandHtml('Welcome aboard', inner),
    );
  }

  async sendForgotPasswordEmail(
    email: string,
    resetToken: string,
    opts?: { name?: string | null; expiresInMinutes?: number },
  ): Promise<void> {
    const link = `${this.resetBaseUrl}?token=${encodeURIComponent(resetToken)}`;
    const greetingName =
      (opts?.name?.trim() || email.split('@')[0] || 'there').slice(0, 80);
    const expiresInMinutes = Math.max(1, Math.round(opts?.expiresInMinutes ?? 20));
    const inner = `
      <p style="margin:0 0 14px;font-size:16px;line-height:1.5;color:#0f172a;">Hi ${this.escapeHtml(greetingName)},</p>
      <p style="margin:0 0 22px;font-size:15px;line-height:1.65;color:#334155;">
        We received a request to reset the password for your Portal360 account
        (<strong style="color:#0f172a;">${this.escapeHtml(email)}</strong>).
        Click the button below to choose a new password.
      </p>
      ${this.emailCtaButtonCentered(link, 'Reset password')}
      <p style="margin:0 0 16px;font-size:13px;line-height:1.6;color:#64748b;text-align:center;">
        This secure link expires in <strong style="color:#0f172a;">${expiresInMinutes} minute${expiresInMinutes === 1 ? '' : 's'}</strong>.
      </p>
      <p style="margin:0 0 12px;font-size:12px;line-height:1.55;color:#64748b;">
        If the button doesn&rsquo;t work, copy and paste this URL into your browser:<br/>
        <span style="word-break:break-all;color:#475569;">${this.escapeHtml(link)}</span>
      </p>
      <p style="margin:18px 0 0;font-size:12px;color:#64748b;">If you did not request a password reset, you can safely ignore this email — your password will stay the same.</p>
    `;
    await this.sendEmail(
      email,
      'Reset your Portal360 password',
      this.wrapBrandHtml('Password reset', inner),
    );
  }

  async sendOTPEmail(email: string, otp: string): Promise<void> {
    const inner = `
      <p style="margin:0 0 12px;font-size:15px;color:#334155;">Use this code to continue:</p>
      <div style="margin:0 0 24px;padding:16px 20px;border-radius:16px;background:#eef2ff;border:1px solid #c7d2fe;text-align:center;">
        <span style="font-size:28px;font-weight:700;letter-spacing:0.25em;color:#312e81;font-family:ui-monospace,Menlo,monospace;">${this.escapeHtml(otp)}</span>
      </div>
      <p style="margin:0;font-size:12px;color:#64748b;">This code expires soon. Do not share it with anyone.</p>
    `;
    await this.sendEmail(
      email,
      'Your Portal360 verification code',
      this.wrapBrandHtml('Verification code', inner),
    );
  }

  async sendTemplateEmail(params: {
    to: string;
    subject: string;
    template: string;
    payload: Record<string, unknown>;
  }): Promise<void> {
    if (params.template === 'welcome') {
      await this.sendWelcomeEmail(
        params.to,
        String(params.payload.clientName ?? params.payload.email ?? 'there'),
      );
      return;
    }
    if (params.template === 'forgot_password') {
      const rawName =
        typeof params.payload.name === 'string' ? params.payload.name : '';
      const rawExpiry =
        typeof params.payload.expiresInMinutes === 'number'
          ? params.payload.expiresInMinutes
          : Number(params.payload.expiresInMinutes ?? 0);
      await this.sendForgotPasswordEmail(
        params.to,
        String(params.payload.token ?? ''),
        {
          name: rawName,
          expiresInMinutes: Number.isFinite(rawExpiry) && rawExpiry > 0
            ? rawExpiry
            : undefined,
        },
      );
      return;
    }
    if (params.template === 'auth_otp') {
      await this.sendOTPEmail(params.to, String(params.payload.code ?? ''));
      return;
    }
    if (params.template === 'team_invite') {
      const token = String(params.payload.inviteToken ?? '');
      const base = this.appPublicUrl.replace(/\/+$/, '');
      const link = base
        ? `${base}/get-started?invite=${encodeURIComponent(token)}`
        : '';
      const inner = link
        ? `
        <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#334155;">You've been invited to join a team on Portal360.</p>
        ${this.emailCtaButton(link, 'Accept invitation')}
        <p style="margin:0;font-size:12px;line-height:1.55;color:#64748b;">This link expires in 7 days. If the button doesn't work, paste this URL into your browser:<br/><span style="word-break:break-all;color:#475569;">${this.escapeHtml(link)}</span></p>
      `
        : `
        <p style="margin:0 0 12px;font-size:15px;color:#334155;">Use this invite token when signing up:</p>
        <p style="margin:0;font-size:13px;font-family:ui-monospace,Menlo,monospace;color:#1e293b;word-break:break-all;background:#f8fafc;padding:12px 14px;border-radius:10px;border:1px solid #e2e8f0;">${this.escapeHtml(token)}</p>
      `;
      await this.sendEmail(
        params.to,
        params.subject || 'You are invited to Portal360',
        this.wrapCrmTransactionalHtml('Team invitation', inner, undefined),
      );
      return;
    }
    if (params.template === 'crm_client_invite') {
      const token = String(params.payload.token ?? '');
      const orgName = String(params.payload.organizationName ?? '').trim() || 'Your practice';
      const logoUrl = this.toAbsolutePublicUrl(
        params.payload.organizationLogo as string | null | undefined,
      );
      const expiresRaw = String(params.payload.expiresAt ?? '');
      let expiryLine = '';
      try {
        if (expiresRaw) {
          const d = new Date(expiresRaw);
          if (!Number.isNaN(d.getTime())) {
            expiryLine = d.toLocaleDateString('en-AU', {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            });
          }
        }
      } catch {
        /* ignore */
      }
      const base = this.appPublicUrl.replace(/\/+$/, '');
      const link = base
        ? `${base}/crm/client-invite?token=${encodeURIComponent(token)}`
        : '';
      const pathAndQuery = `/crm/client-invite?token=${encodeURIComponent(token)}`;
      const inner = link
        ? `
        <p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#475569;">Hello,</p>
        <p style="margin:0 0 18px;font-size:15px;line-height:1.65;color:#334155;"><strong style="color:#0f172a;">${this.escapeHtml(orgName)}</strong> invited you to complete a short client profile so they can work with you through Portal360.</p>
        ${this.emailCtaButton(link, 'Complete your profile')}
        ${expiryLine ? `<p style="margin:0 0 16px;font-size:13px;color:#64748b;">This secure link expires on <strong style="color:#0f172a;">${this.escapeHtml(expiryLine)}</strong>.</p>` : `<p style="margin:0 0 16px;font-size:13px;color:#64748b;">This secure link expires soon.</p>`}
        <p style="margin:0;font-size:12px;line-height:1.55;color:#64748b;">If the button doesn’t work, copy and paste this URL into your browser:<br/><span style="word-break:break-all;color:#475569;">${this.escapeHtml(link)}</span></p>
      `
        : `
        <p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#475569;">Hello,</p>
        <p style="margin:0 0 18px;font-size:15px;line-height:1.65;color:#334155;"><strong style="color:#0f172a;">${this.escapeHtml(orgName)}</strong> invited you to complete a short client profile so they can work with you through Portal360.</p>
        ${expiryLine ? `<p style="margin:0 0 14px;font-size:13px;color:#64748b;">Please complete this before <strong style="color:#0f172a;">${this.escapeHtml(expiryLine)}</strong>.</p>` : ''}
        <p style="margin:0 0 14px;font-size:13px;line-height:1.55;color:#475569;">The server is not configured with a public web address (<strong style="color:#0f172a;">APP_PUBLIC_URL</strong>), so this email cannot include a one-click button. Ask your practice for your Portal360 web address, then append this path in your browser:</p>
        <div style="margin:0 0 16px;padding:14px 16px;border-radius:14px;background:#eef2ff;border:1px solid #c7d2fe;">
          <p style="margin:0 0 8px;font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#4338ca;">Open in browser</p>
          <p style="margin:0;font-size:12px;font-family:ui-monospace,Menlo,monospace;color:#312e81;word-break:break-all;line-height:1.5;">${this.escapeHtml(pathAndQuery)}</p>
        </div>
        <p style="margin:0 0 10px;font-size:12px;color:#64748b;">Your invite token:</p>
        <p style="margin:0;font-size:12px;font-family:ui-monospace,Menlo,monospace;color:#1e293b;word-break:break-all;">${this.escapeHtml(token)}</p>
      `;
      await this.sendEmail(
        params.to,
        params.subject || `Portal360 — Complete your client profile (${orgName})`,
        this.wrapCrmTransactionalHtml('Complete your client profile', inner, {
          organizationName: orgName,
          organizationLogoUrl: logoUrl,
        }),
      );
      return;
    }
    if (params.template === 'crm_entity_invite') {
      const token = String(params.payload.token ?? '');
      const orgName = String(params.payload.organizationName ?? '').trim() || 'Your practice';
      const logoUrl = this.toAbsolutePublicUrl(
        params.payload.organizationLogo as string | null | undefined,
      );
      const expiresRaw = String(params.payload.expiresAt ?? '');
      let expiryLine = '';
      try {
        if (expiresRaw) {
          const d = new Date(expiresRaw);
          if (!Number.isNaN(d.getTime())) {
            expiryLine = d.toLocaleDateString('en-AU', {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            });
          }
        }
      } catch {
        /* ignore */
      }
      const base = this.appPublicUrl.replace(/\/+$/, '');
      const link = base
        ? `${base}/crm/entity-invite?token=${encodeURIComponent(token)}`
        : '';
      const pathAndQuery = `/crm/entity-invite?token=${encodeURIComponent(token)}`;
      const inner = link
        ? `
        <p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#475569;">Hello,</p>
        <p style="margin:0 0 18px;font-size:15px;line-height:1.65;color:#334155;"><strong style="color:#0f172a;">${this.escapeHtml(orgName)}</strong> invited you to confirm entity details in Portal360.</p>
        ${this.emailCtaButton(link, 'Complete entity details')}
        ${expiryLine ? `<p style="margin:0 0 16px;font-size:13px;color:#64748b;">This secure link expires on <strong style="color:#0f172a;">${this.escapeHtml(expiryLine)}</strong>.</p>` : `<p style="margin:0 0 16px;font-size:13px;color:#64748b;">This secure link expires soon.</p>`}
        <p style="margin:0;font-size:12px;line-height:1.55;color:#64748b;">If the button doesn’t work, copy and paste this URL into your browser:<br/><span style="word-break:break-all;color:#475569;">${this.escapeHtml(link)}</span></p>
      `
        : `
        <p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#475569;">Hello,</p>
        <p style="margin:0 0 18px;font-size:15px;line-height:1.65;color:#334155;"><strong style="color:#0f172a;">${this.escapeHtml(orgName)}</strong> invited you to confirm entity details in Portal360.</p>
        ${expiryLine ? `<p style="margin:0 0 14px;font-size:13px;color:#64748b;">Please complete this before <strong style="color:#0f172a;">${this.escapeHtml(expiryLine)}</strong>.</p>` : ''}
        <p style="margin:0 0 14px;font-size:13px;line-height:1.55;color:#475569;">The server is not configured with <strong style="color:#0f172a;">APP_PUBLIC_URL</strong>, so this email cannot include a one-click button. Append the path below to your Portal360 web address.</p>
        <div style="margin:0 0 16px;padding:14px 16px;border-radius:14px;background:#eef2ff;border:1px solid #c7d2fe;">
          <p style="margin:0 0 8px;font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#4338ca;">Open in browser</p>
          <p style="margin:0;font-size:12px;font-family:ui-monospace,Menlo,monospace;color:#312e81;word-break:break-all;line-height:1.5;">${this.escapeHtml(pathAndQuery)}</p>
        </div>
        <p style="margin:0 0 10px;font-size:12px;color:#64748b;">Your invite token:</p>
        <p style="margin:0;font-size:12px;font-family:ui-monospace,Menlo,monospace;color:#1e293b;word-break:break-all;">${this.escapeHtml(token)}</p>
      `;
      await this.sendEmail(
        params.to,
        params.subject || `Portal360 — Complete entity details (${orgName})`,
        this.wrapCrmTransactionalHtml('Complete your entity details', inner, {
          organizationName: orgName,
          organizationLogoUrl: logoUrl,
        }),
      );
      return;
    }
    if (params.template === 'subscription_expiring_soon') {
      await this.sendEmail(
        params.to,
        params.subject,
        this.wrapBrandHtml(
          'Subscription reminder',
          `<p style="color:#334155;font-size:15px;line-height:1.6;">Your subscription for <b style="color:#0f172a;">${this.escapeHtml(String(params.payload.planName ?? 'Portal360'))}</b> expires on ${this.escapeHtml(String(params.payload.endDate ?? 'soon'))}.</p>`,
        ),
      );
      return;
    }
    if (params.template === 'subscription_expired') {
      await this.sendEmail(
        params.to,
        params.subject,
        this.wrapBrandHtml(
          'Subscription ended',
          `<p style="color:#334155;font-size:15px;">Your subscription has expired. Plan: <b style="color:#0f172a;">${this.escapeHtml(String(params.payload.planName ?? 'Portal360'))}</b>.</p>`,
        ),
      );
      return;
    }
    if (params.template === 'plan_upgrade_confirmation') {
      await this.sendEmail(
        params.to,
        params.subject,
        this.wrapBrandHtml(
          'Plan updated',
          `<p style="color:#334155;font-size:15px;">Your plan is updated to <b style="color:#0f172a;">${this.escapeHtml(String(params.payload.planName ?? ''))}</b> (${this.escapeHtml(String(params.payload.billingCycle ?? 'MONTHLY'))}).</p>`,
        ),
      );
      return;
    }
    await this.sendEmail(
      params.to,
      params.subject,
      this.wrapBrandHtml(
        'Portal360',
        `<p style="color:#334155;font-size:14px;">${this.escapeHtml(JSON.stringify(params.payload))}</p>`,
      ),
    );
  }

  private safeEmailImageUrl(url: string | null | undefined): string | null {
    const t = url?.trim() ?? '';
    if (!t) return null;
    if (!t.startsWith('https://') && !t.startsWith('http://')) return null;
    if (/[<>"']/.test(t)) return null;
    return t;
  }

  /**
   * Solid indigo CTA — many clients strip CSS gradients; light-mode views need explicit fg/bg.
   */
  private emailCtaButton(href: string, label: string): string {
    const h = this.escapeHtml(href);
    const l = this.escapeHtml(label);
    return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 24px;">
<tr>
<td align="left" bgcolor="#4f46e5" style="background-color:#4f46e5;border-radius:12px;">
<a href="${h}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 28px;border-radius:12px;background-color:#4f46e5;color:#ffffff;font-family:system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:15px;font-weight:700;line-height:1.25;text-decoration:none;border:1px solid #4338ca;">${l}</a>
</td>
</tr>
</table>`;
  }

  /**
   * Centered version of the indigo CTA — used for transactional confirmations
   * (password reset, etc.) where the action should sit in the visual middle.
   */
  private emailCtaButtonCentered(href: string, label: string): string {
    const h = this.escapeHtml(href);
    const l = this.escapeHtml(label);
    return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" align="center" style="margin:8px auto 22px;">
<tr>
<td align="center" bgcolor="#4f46e5" style="background-color:#4f46e5;border-radius:12px;">
<a href="${h}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 32px;border-radius:12px;background-color:#4f46e5;color:#ffffff;font-family:system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:15px;font-weight:700;line-height:1.25;text-decoration:none;border:1px solid #4338ca;">${l}</a>
</td>
</tr>
</table>`;
  }

  private wrapBrandHtml(
    title: string,
    innerHtml: string,
    brand?: { organizationName: string; organizationLogoUrl?: string | null },
  ): string {
    const org = brand?.organizationName?.trim();
    const practiceLogo = this.safeEmailImageUrl(brand?.organizationLogoUrl);
    const portalLogo = this.safeEmailImageUrl(this.portalEmailLogoUrl);
    const brandLabel = org || 'Portal360';
    const headerBrandHtml = practiceLogo
      ? `<img src="${this.escapeHtml(practiceLogo)}" alt="" width="160" style="max-width:180px;width:160px;height:auto;display:block;margin:0 auto 10px;border:0;object-fit:contain;" />`
      : portalLogo
        ? `<img src="${this.escapeHtml(portalLogo)}" alt="Portal360" width="200" style="max-width:220px;width:200px;height:auto;display:block;margin:0 auto 10px;border:0;" />`
        : `<p style="margin:0;font-size:11px;font-weight:700;letter-spacing:0.18em;text-transform:uppercase;color:#4f46e5;">${this.escapeHtml(brandLabel)}</p>`;
    const footerLine = org
      ? `Sent by ${this.escapeHtml(org)} · Secure forms powered by Portal360 · do not reply to automated messages`
      : `Sent by Portal360 · do not reply to automated messages`;
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="light only" />
  <meta name="supported-color-schemes" content="light" />
  <title>${this.escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:#e2e8f0;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#e2e8f0;padding:28px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" style="max-width:520px;border-radius:16px;overflow:hidden;border:1px solid #cbd5e1;background:#ffffff;box-shadow:0 1px 3px rgba(15,23,42,0.06);">
          <tr>
            <td style="padding:24px 28px 16px;background:#ffffff;text-align:center;border-bottom:1px solid #f1f5f9;">
              ${headerBrandHtml}
              <h1 style="margin:8px 0 0;font-size:20px;font-weight:700;color:#0f172a;line-height:1.3;font-family:system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">${this.escapeHtml(title)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:22px 28px 28px;color:#334155;font-family:system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
              ${innerHtml}
            </td>
          </tr>
        </table>
        <p style="margin:18px 0 0;max-width:520px;font-size:11px;line-height:1.5;color:#64748b;font-family:system-ui,sans-serif;text-align:center;">${footerLine}</p>
      </td>
    </tr>
  </table>
</body>
</html>`;
  }

  /**
   * Light-mode CRM invite emails: Portal360 mark first, practice branding secondary,
   * readable body copy (no dark-theme greys).
   */
  private wrapCrmTransactionalHtml(
    title: string,
    innerHtml: string,
    practice?: { organizationName: string; organizationLogoUrl?: string | null },
  ): string {
    const logo = this.safeEmailImageUrl(this.portalEmailLogoUrl);
    const portalMark = logo
      ? `<img src="${this.escapeHtml(logo)}" alt="Portal360" width="200" style="max-width:220px;width:200px;height:auto;display:block;margin:0 auto 6px;border:0;outline:none;" />`
      : `<p style="margin:0 auto 12px;text-align:center;font-size:22px;font-weight:800;letter-spacing:-0.03em;color:#4f46e5;">Portal360</p>`;

    const org = practice?.organizationName?.trim();
    const safePracticeLogo = this.safeEmailImageUrl(practice?.organizationLogoUrl);

    const practiceStrip =
      org || safePracticeLogo
        ? `<div style="margin:14px 0 0;padding:12px 14px;background:#f8fafc;border-radius:12px;border:1px solid #e2e8f0;text-align:center;">
          ${safePracticeLogo ? `<img src="${this.escapeHtml(safePracticeLogo)}" alt="" style="max-height:40px;max-width:180px;margin:0 auto 8px;display:block;object-fit:contain;" />` : ''}
          ${
            org
              ? `<p style="margin:0;font-size:13px;line-height:1.5;color:#64748b;">Invitation from <strong style="color:#0f172a;">${this.escapeHtml(org)}</strong></p>`
              : ''
          }
        </div>`
        : '';

    const footerLine = `© Portal360 · Secure forms · Automated message — do not reply`;

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="light only" />
  <meta name="supported-color-schemes" content="light" />
  <title>${this.escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:#e2e8f0;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#e2e8f0;padding:28px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" style="max-width:560px;border-radius:16px;overflow:hidden;border:1px solid #cbd5e1;background:#ffffff;box-shadow:0 1px 3px rgba(15,23,42,0.06);">
          <tr>
            <td style="padding:26px 28px 10px;background:#ffffff;text-align:center;border-bottom:1px solid #f1f5f9;">
              ${portalMark}
              ${practiceStrip}
              <h1 style="margin:18px 0 0;font-size:20px;font-weight:700;color:#0f172a;line-height:1.3;font-family:system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">${this.escapeHtml(title)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:22px 28px 28px;color:#334155;font-family:system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
              ${innerHtml}
            </td>
          </tr>
        </table>
        <p style="margin:18px 0 0;max-width:560px;font-size:11px;line-height:1.55;color:#64748b;font-family:system-ui,sans-serif;text-align:center;">${footerLine}</p>
      </td>
    </tr>
  </table>
</body>
</html>`;
  }

  /** Resolve tenant logo / asset path to an absolute URL for email clients. */
  private toAbsolutePublicUrl(pathOrUrl: string | null | undefined): string | null {
    if (!pathOrUrl?.trim()) return null;
    const t = pathOrUrl.trim();
    if (t.startsWith('https://') || t.startsWith('http://')) return t;
    const base = this.appPublicUrl.replace(/\/+$/, '');
    if (!base) return null;
    return t.startsWith('/') ? `${base}${t}` : `${base}/${t}`;
  }

  async sendNotificationEmail(to: string, subject: string, body: string): Promise<void> {
    const inner = `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#334155;">${this.escapeHtml(body)}</p>`;
    await this.sendEmail(to, subject, this.wrapBrandHtml(subject, inner));
  }

  private async sendEmail(
    to: string,
    subject: string,
    html: string,
  ): Promise<void> {
    if (!this.isConfigured) {
      this.logger.log({
        msg: 'email_skipped_sendgrid_not_configured',
        to,
        subject,
      });
      return;
    }
    try {
      await sgMail.send({
        to,
        from: this.from,
        subject,
        html,
      });
    } catch (error) {
      this.logger.error('SendGrid email send failed', error);
    }
  }

  private escapeHtml(input: string): string {
    return input
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }
}
