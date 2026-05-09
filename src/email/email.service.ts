import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import sgMail from '@sendgrid/mail';

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly from: string;
  private readonly isConfigured: boolean;
  private readonly resetBaseUrl: string;
  private readonly appPublicUrl: string;

  constructor(private readonly config: ConfigService) {
    const apiKey =
      this.config.get<string>('sendgrid.apiKey') ??
      process.env.SENDGRID_API_KEY ??
      '';
    this.from =
      this.config.get<string>('sendgrid.fromEmail') ??
      process.env.SENDGRID_FROM_EMAIL ??
      'no-reply@portal360.local';
    this.resetBaseUrl =
      this.config.get<string>('auth.resetPasswordBaseUrl') ??
      process.env.RESET_PASSWORD_BASE_URL ??
      '';
    const appUrlFromConfig = (
      this.config.get<string>('auth.appPublicUrl') ??
      process.env.APP_PUBLIC_URL ??
      process.env.NEXT_PUBLIC_APP_URL ??
      ''
    ).replace(/\/+$/, '');
    /** Non-production default so local/sandbox invite emails get real hrefs without env drift (production must set APP_PUBLIC_URL). */
    this.appPublicUrl =
      appUrlFromConfig ||
      (process.env.NODE_ENV !== 'production'
        ? 'http://localhost:3000'
        : '');
    this.isConfigured = apiKey.length > 0;
    if (this.isConfigured) {
      sgMail.setApiKey(apiKey);
    } else {
      this.logger.warn('SendGrid API key missing; email sending is disabled.');
    }
    if (this.isConfigured && !appUrlFromConfig.trim()) {
      if (process.env.NODE_ENV === 'production') {
        this.logger.warn(
          'APP_PUBLIC_URL / NEXT_PUBLIC_APP_URL is empty — CRM invite emails cannot build correct links. Set APP_PUBLIC_URL to your Next.js URL (no trailing slash), e.g. https://app.portal360.app',
        );
      } else {
        this.logger.log(
          `APP_PUBLIC_URL not set; using ${this.appPublicUrl} for email links (development only).`,
        );
      }
    }
  }

  async sendWelcomeEmail(email: string, name: string): Promise<void> {
    const inner = `
      <p style="margin:0 0 16px;font-size:16px;line-height:1.5;color:#e8e8ef;">Hi ${this.escapeHtml(name)},</p>
      <p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#a8adbd;">Your Portal360 workspace is ready. Open the app to invite your team, connect tools, and run workflows in one place.</p>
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
  ): Promise<void> {
    const link = `${this.resetBaseUrl}?token=${encodeURIComponent(resetToken)}`;
    const inner = `
      <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#a8adbd;">We received a request to reset your password.</p>
      <p style="margin:0 0 24px;">
        <a href="${link}" style="display:inline-block;padding:12px 24px;border-radius:12px;background:linear-gradient(135deg,#6366f1,#4f46e5);color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;">Reset password</a>
      </p>
      <p style="margin:0;font-size:12px;color:#6b7280;">If you did not request this, you can ignore this email.</p>
    `;
    await this.sendEmail(
      email,
      'Reset your Portal360 password',
      this.wrapBrandHtml('Password reset', inner),
    );
  }

  async sendOTPEmail(email: string, otp: string): Promise<void> {
    const inner = `
      <p style="margin:0 0 12px;font-size:15px;color:#a8adbd;">Use this code to continue:</p>
      <div style="margin:0 0 24px;padding:16px 20px;border-radius:16px;background:rgba(99,102,241,0.12);border:1px solid rgba(99,102,241,0.35);text-align:center;">
        <span style="font-size:28px;font-weight:700;letter-spacing:0.25em;color:#e8e8ef;font-family:ui-monospace,Menlo,monospace;">${this.escapeHtml(otp)}</span>
      </div>
      <p style="margin:0;font-size:12px;color:#6b7280;">This code expires soon. Do not share it with anyone.</p>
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
      await this.sendForgotPasswordEmail(
        params.to,
        String(params.payload.token ?? ''),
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
        <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#a8adbd;">You’ve been invited to join a team on Portal360.</p>
        <p style="margin:0 0 24px;">
          <a href="${link}" style="display:inline-block;padding:12px 24px;border-radius:12px;background:linear-gradient(135deg,#6366f1,#4f46e5);color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;">Accept invitation</a>
        </p>
        <p style="margin:0;font-size:12px;color:#6b7280;">This link expires in 7 days. If the button doesn’t work, paste this URL into your browser:<br/><span style="word-break:break-all;color:#9ca3af;">${this.escapeHtml(link)}</span></p>
      `
        : `
        <p style="margin:0 0 12px;font-size:15px;color:#a8adbd;">Use this invite token when signing up:</p>
        <p style="margin:0;font-size:13px;font-family:ui-monospace,Menlo,monospace;color:#e8e8ef;word-break:break-all;">${this.escapeHtml(token)}</p>
      `;
      await this.sendEmail(
        params.to,
        params.subject || 'You are invited to Portal360',
        this.wrapBrandHtml('Team invitation', inner),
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
        <p style="margin:0 0 24px;">
          <a href="${link}" style="display:inline-block;padding:14px 28px;border-radius:14px;background:linear-gradient(135deg,#6366f1,#7c3aed);color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;box-shadow:0 8px 24px -6px rgba(99,102,241,0.45);">Complete your profile</a>
        </p>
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
        <p style="margin:0 0 24px;">
          <a href="${link}" style="display:inline-block;padding:14px 28px;border-radius:14px;background:linear-gradient(135deg,#6366f1,#7c3aed);color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;box-shadow:0 8px 24px -6px rgba(99,102,241,0.45);">Complete entity details</a>
        </p>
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
          `<p style="color:#a8adbd;font-size:15px;line-height:1.6;">Your subscription for <b style="color:#e8e8ef;">${this.escapeHtml(String(params.payload.planName ?? 'Portal360'))}</b> expires on ${this.escapeHtml(String(params.payload.endDate ?? 'soon'))}.</p>`,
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
          `<p style="color:#a8adbd;font-size:15px;">Your subscription has expired. Plan: <b style="color:#e8e8ef;">${this.escapeHtml(String(params.payload.planName ?? 'Portal360'))}</b>.</p>`,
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
          `<p style="color:#a8adbd;font-size:15px;">Your plan is updated to <b style="color:#e8e8ef;">${this.escapeHtml(String(params.payload.planName ?? ''))}</b> (${this.escapeHtml(String(params.payload.billingCycle ?? 'MONTHLY'))}).</p>`,
        ),
      );
      return;
    }
    await this.sendEmail(
      params.to,
      params.subject,
      this.wrapBrandHtml(
        'Portal360',
        `<p style="color:#a8adbd;font-size:14px;">${this.escapeHtml(JSON.stringify(params.payload))}</p>`,
      ),
    );
  }

  private wrapBrandHtml(
    title: string,
    innerHtml: string,
    brand?: { organizationName: string; organizationLogoUrl?: string | null },
  ): string {
    const org = brand?.organizationName?.trim();
    const logo = brand?.organizationLogoUrl?.trim();
    const safeLogo =
      logo &&
      (logo.startsWith('https://') || logo.startsWith('http://')) &&
      !/[<>"']/.test(logo)
        ? logo
        : null;
    const brandLabel = org || 'Portal360';
    const headerBrandHtml = safeLogo
      ? `<img src="${this.escapeHtml(safeLogo)}" alt="" width="140" style="max-height:52px;width:auto;display:block;margin:0 auto 14px;object-fit:contain;" />`
      : `<p style="margin:0;font-size:11px;font-weight:700;letter-spacing:0.18em;text-transform:uppercase;color:#a5b4fc;">${this.escapeHtml(brandLabel)}</p>`;
    const footerLine = org
      ? `Sent by ${this.escapeHtml(org)} · Secure forms powered by Portal360 · do not reply to automated messages`
      : `Sent by Portal360 · do not reply to automated messages`;
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${this.escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:#0c0c0f;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#0c0c0f;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" style="max-width:520px;border-radius:20px;overflow:hidden;border:1px solid rgba(255,255,255,0.08);background:linear-gradient(180deg,#15151c 0%,#101014 100%);">
          <tr>
            <td style="padding:28px 28px 12px;background:linear-gradient(135deg,rgba(99,102,241,0.38),rgba(124,58,237,0.18));text-align:center;">
              ${headerBrandHtml}
              <h1 style="margin:4px 0 0;font-size:22px;font-weight:700;color:#f9fafb;line-height:1.25;">${this.escapeHtml(title)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:24px 28px 32px;color:#e5e7eb;font-family:system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
              ${innerHtml}
            </td>
          </tr>
        </table>
        <p style="margin:20px 0 0;max-width:520px;font-size:11px;line-height:1.5;color:#6b7280;font-family:system-ui,sans-serif;">${footerLine}</p>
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
    const base = this.appPublicUrl.replace(/\/+$/, '');
    const portalMark = base
      ? `<img src="${this.escapeHtml(`${base}/branding/p360.svg`)}" alt="Portal360" width="168" height="44" style="height:44px;width:auto;max-width:200px;display:block;margin:0 auto 4px;" />`
      : `<p style="margin:0 auto 12px;text-align:center;font-size:22px;font-weight:800;letter-spacing:-0.03em;color:#4f46e5;">Portal360</p>`;

    const org = practice?.organizationName?.trim();
    const logo = practice?.organizationLogoUrl?.trim();
    const safePracticeLogo =
      logo &&
      (logo.startsWith('https://') || logo.startsWith('http://')) &&
      !/[<>"']/.test(logo)
        ? logo
        : null;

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
    const inner = `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#a8adbd;">${this.escapeHtml(body)}</p>`;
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
