import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as sgMail from '@sendgrid/mail';

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly from: string;
  private readonly isConfigured: boolean;
  private readonly resetBaseUrl: string;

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
      'https://yourdomain.com/reset-password';
    this.isConfigured = apiKey.length > 0;
    if (this.isConfigured) {
      sgMail.setApiKey(apiKey);
    } else {
      this.logger.warn('SendGrid API key missing; email sending is disabled.');
    }
  }

  async sendWelcomeEmail(email: string, name: string): Promise<void> {
    await this.sendEmail(
      email,
      'Welcome to Portal360',
      `<h1>Welcome to Portal360</h1><p>Hi ${this.escapeHtml(name)}, your workspace is ready.</p>`,
    );
  }

  async sendForgotPasswordEmail(
    email: string,
    resetToken: string,
  ): Promise<void> {
    const link = `${this.resetBaseUrl}?token=${encodeURIComponent(resetToken)}`;
    await this.sendEmail(
      email,
      'Reset Your Password',
      `<p>Click the link below to reset your password:</p><p><a href="${link}">${link}</a></p>`,
    );
  }

  async sendOTPEmail(email: string, otp: string): Promise<void> {
    await this.sendEmail(
      email,
      'Your OTP Code',
      `<h2>Your OTP is: ${this.escapeHtml(otp)}</h2><p>This code expires soon.</p>`,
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
    if (params.template === 'subscription_expiring_soon') {
      await this.sendEmail(
        params.to,
        params.subject,
        `<p>Your subscription for <b>${this.escapeHtml(String(params.payload.planName ?? 'Portal360'))}</b> expires on ${this.escapeHtml(String(params.payload.endDate ?? 'soon'))}.</p>`,
      );
      return;
    }
    if (params.template === 'subscription_expired') {
      await this.sendEmail(
        params.to,
        params.subject,
        `<p>Your subscription has expired. Plan: <b>${this.escapeHtml(String(params.payload.planName ?? 'Portal360'))}</b>.</p>`,
      );
      return;
    }
    if (params.template === 'plan_upgrade_confirmation') {
      await this.sendEmail(
        params.to,
        params.subject,
        `<p>Your plan is updated to <b>${this.escapeHtml(String(params.payload.planName ?? ''))}</b> (${this.escapeHtml(String(params.payload.billingCycle ?? 'MONTHLY'))}).</p>`,
      );
      return;
    }
    await this.sendEmail(
      params.to,
      params.subject,
      `<p>${this.escapeHtml(JSON.stringify(params.payload))}</p>`,
    );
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
