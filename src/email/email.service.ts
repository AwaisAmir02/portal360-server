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
    this.appPublicUrl = (
      this.config.get<string>('auth.appPublicUrl') ??
      process.env.APP_PUBLIC_URL ??
      process.env.NEXT_PUBLIC_APP_URL ??
      ''
    ).replace(/\/+$/, '');
    this.isConfigured = apiKey.length > 0;
    if (this.isConfigured) {
      sgMail.setApiKey(apiKey);
    } else {
      this.logger.warn('SendGrid API key missing; email sending is disabled.');
    }
    if (this.isConfigured && !this.appPublicUrl.trim()) {
      this.logger.warn(
        'SENDGRID_API_KEY is set but APP_PUBLIC_URL / NEXT_PUBLIC_APP_URL is empty — CRM invite emails will not include full links (only token fallback). Set APP_PUBLIC_URL to your Next.js URL (no trailing slash), e.g. https://app.portal360.app',
      );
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
      const base = this.appPublicUrl.replace(/\/+$/, '');
      const link = base
        ? `${base}/crm/client-invite?token=${encodeURIComponent(token)}`
        : '';
      const inner = link
        ? `
        <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#a8adbd;">You’ve been invited to complete client details in Portal360.</p>
        <p style="margin:0 0 24px;">
          <a href="${link}" style="display:inline-block;padding:12px 24px;border-radius:12px;background:linear-gradient(135deg,#6366f1,#4f46e5);color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;">Open client form</a>
        </p>
        <p style="margin:0;font-size:12px;color:#6b7280;">This link expires soon. If the button doesn’t work, paste this URL into your browser:<br/><span style="word-break:break-all;color:#9ca3af;">${this.escapeHtml(link)}</span></p>
      `
        : `
        <p style="margin:0 0 12px;font-size:15px;color:#a8adbd;">Use this token to open the client form:</p>
        <p style="margin:0;font-size:13px;font-family:ui-monospace,Menlo,monospace;color:#e8e8ef;word-break:break-all;">${this.escapeHtml(token)}</p>
      `;
      await this.sendEmail(
        params.to,
        params.subject || 'Complete client details',
        this.wrapBrandHtml('Client details', inner),
      );
      return;
    }
    if (params.template === 'crm_entity_invite') {
      const token = String(params.payload.token ?? '');
      const base = this.appPublicUrl.replace(/\/+$/, '');
      const link = base
        ? `${base}/crm/entity-invite?token=${encodeURIComponent(token)}`
        : '';
      const inner = link
        ? `
        <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#a8adbd;">You’ve been invited to complete entity details in Portal360.</p>
        <p style="margin:0 0 24px;">
          <a href="${link}" style="display:inline-block;padding:12px 24px;border-radius:12px;background:linear-gradient(135deg,#6366f1,#4f46e5);color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;">Open entity form</a>
        </p>
        <p style="margin:0;font-size:12px;color:#6b7280;">This link expires soon. If the button doesn’t work, paste this URL into your browser:<br/><span style="word-break:break-all;color:#9ca3af;">${this.escapeHtml(link)}</span></p>
      `
        : `
        <p style="margin:0 0 12px;font-size:15px;color:#a8adbd;">Use this token to open the entity form:</p>
        <p style="margin:0;font-size:13px;font-family:ui-monospace,Menlo,monospace;color:#e8e8ef;word-break:break-all;">${this.escapeHtml(token)}</p>
      `;
      await this.sendEmail(
        params.to,
        params.subject || 'Complete entity details',
        this.wrapBrandHtml('Entity details', inner),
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

  private wrapBrandHtml(title: string, innerHtml: string): string {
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
            <td style="padding:28px 28px 8px;background:linear-gradient(135deg,rgba(99,102,241,0.35),rgba(79,70,229,0.15));">
              <p style="margin:0;font-size:11px;font-weight:700;letter-spacing:0.2em;text-transform:uppercase;color:#a5b4fc;">Portal 360</p>
              <h1 style="margin:8px 0 0;font-size:22px;font-weight:700;color:#f9fafb;">${this.escapeHtml(title)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:24px 28px 32px;color:#e5e7eb;font-family:system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
              ${innerHtml}
            </td>
          </tr>
        </table>
        <p style="margin:20px 0 0;font-size:11px;color:#6b7280;font-family:system-ui,sans-serif;">Sent by Portal360 · do not reply to automated messages</p>
      </td>
    </tr>
  </table>
</body>
</html>`;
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
