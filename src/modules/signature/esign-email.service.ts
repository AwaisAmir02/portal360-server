import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as sgMail from '@sendgrid/mail';

@Injectable()
export class ESignEmailService implements OnModuleInit {
  private readonly logger = new Logger(ESignEmailService.name);

  onModuleInit() {
    const apiKey = process.env.SENDGRID_API_KEY;
    if (!apiKey) {
      this.logger.warn('SENDGRID_API_KEY is missing — emails will not be sent');
    } else {
      sgMail.setApiKey(apiKey);
    }
  }

  private get fromEmail() {
    return process.env.SENDGRID_FROM_EMAIL || 'noreply@portal360.app';
  }

  private get fromName() {
    return process.env.ESIGN_FROM_NAME || 'Portal360 eSign';
  }

  private async sendMail(opts: { to: string; subject: string; html: string }) {
    if (!process.env.SENDGRID_API_KEY) {
      this.logger.warn(`Email skipped (no API key): ${opts.subject} → ${opts.to}`);
      return;
    }
    await (sgMail as any).send({
      to: opts.to,
      from: { email: this.fromEmail, name: this.fromName },
      subject: opts.subject,
      html: opts.html,
    });
  }


  private wrap(body: string): string {
    return `<!DOCTYPE html>
            <html>
            <head>
              <meta charset="utf-8">
              <meta name="viewport" content="width=device-width,initial-scale=1">
              <style>
                body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f8fafc;margin:0;padding:0}
                .container{max-width:560px;margin:40px auto;background:#fff;border-radius:12px;border:1px solid #e2e8f0;overflow:hidden}
                .header{background:#2563eb;padding:28px 32px}
                .header h1{color:#fff;margin:0;font-size:20px;font-weight:600}
                .header p{color:#bfdbfe;margin:4px 0 0;font-size:13px}
                .body{padding:32px}
                .body p{color:#374151;font-size:14px;line-height:1.7;margin:0 0 16px}
                .btn{display:inline-block;background:#2563eb;color:#fff !important;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:600;font-size:14px;margin:8px 0}
                .info-box{background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:16px;margin:16px 0}
                .info-box p{margin:4px 0;font-size:13px;color:#475569}
                .info-box strong{color:#1e293b}
                .footer{padding:20px 32px;border-top:1px solid #e2e8f0;text-align:center}
                .footer p{font-size:12px;color:#94a3b8;margin:0}
                .badge{display:inline-block;padding:3px 10px;border-radius:20px;font-size:11px;font-weight:600}
                .badge-green{background:#dcfce7;color:#166534}
                .badge-red{background:#fee2e2;color:#b91c1c}
              </style>
            </head>
            <body>
              <div class="container">
                ${body}
                <div class="footer"><p>Portal360 eSign &nbsp;·&nbsp; Secure Document Signing</p></div>
              </div>
            </body>
            </html>`;
  }


  async sendSigningInvite(opts: {
    to: string; signerName: string; senderName: string;
    documentTitle: string; documentId: string; signingUrl: string;
    expiresAt?: Date | null; message?: string;
  }) {
    const expiry = opts.expiresAt
      ? `<p>⏳ This link expires on <strong>${new Date(opts.expiresAt).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' })}</strong>.</p>`
      : '';
    const personalMsg = opts.message
      ? `<div class="info-box"><p><em>"${opts.message}"</em></p><p>— ${opts.senderName}</p></div>`
      : '';

    await this.sendMail({
      to: opts.to,
      subject: `Action required: Please sign "${opts.documentTitle}"`,
      html: this.wrap(`
        <div class="header"><h1>Signature Requested</h1><p>You have a document waiting for your signature</p></div>
        <div class="body">
          <p>Hi ${opts.signerName},</p>
          <p><strong>${opts.senderName}</strong> has sent you a document to review and sign.</p>
          ${personalMsg}
          <div class="info-box">
            <p><strong>Document:</strong> ${opts.documentTitle}</p>
            <p><strong>Document ID:</strong> ${opts.documentId}</p>
            <p><strong>Sent by:</strong> ${opts.senderName}</p>
          </div>
          ${expiry}
          <p style="text-align:center;margin:24px 0"><a class="btn" href="${opts.signingUrl}">Review &amp; Sign Document</a></p>
          <p style="font-size:12px;color:#94a3b8;text-align:center">Or copy: <a href="${opts.signingUrl}" style="color:#2563eb;word-break:break-all">${opts.signingUrl}</a></p>
        </div>`),
    });
  }

  async sendSigningReminder(opts: {
    to: string; signerName: string; senderName: string;
    documentTitle: string; documentId: string; signingUrl: string;
    expiresAt?: Date | null;
  }) {
    const expiry = opts.expiresAt
      ? `Expires: <strong>${new Date(opts.expiresAt).toLocaleDateString('en-AU')}</strong>` : '';

    await this.sendMail({
      to: opts.to,
      subject: `Reminder: "${opts.documentTitle}" is still waiting for your signature`,
      html: this.wrap(`
        <div class="header"><h1>Friendly Reminder</h1><p>A document is still awaiting your signature</p></div>
        <div class="body">
          <p>Hi ${opts.signerName},</p>
          <p>This is a reminder that <strong>${opts.senderName}</strong> is waiting for your signature on:</p>
          <div class="info-box">
            <p><strong>${opts.documentTitle}</strong></p>
            <p>ID: ${opts.documentId} &nbsp;·&nbsp; ${expiry}</p>
          </div>
          <p style="text-align:center;margin:24px 0"><a class="btn" href="${opts.signingUrl}">Sign Now</a></p>
        </div>`),
    });
  }

  async sendSigningConfirmation(opts: {
    to: string; signerName: string; documentTitle: string;
    documentId: string; signedAt: Date;
  }) {
    await this.sendMail({
      to: opts.to,
      subject: `You have signed "${opts.documentTitle}"`,
      html: this.wrap(`
        <div class="header" style="background:#16a34a"><h1>Document Signed ✓</h1><p>Your signature has been recorded</p></div>
        <div class="body">
          <p>Hi ${opts.signerName},</p>
          <p>Thank you for signing <strong>${opts.documentTitle}</strong>.</p>
          <div class="info-box">
            <p><strong>Document ID:</strong> ${opts.documentId}</p>
            <p><strong>Signed at:</strong> ${new Date(opts.signedAt).toLocaleString('en-AU', { timeZoneName: 'short' })}</p>
            <p><span class="badge badge-green">SIGNED</span></p>
          </div>
          <p>You will receive a copy once all parties have signed.</p>
        </div>`),
    });
  }

  async sendDocumentCompleted(opts: {
    to: string; recipientName: string; documentTitle: string;
    documentId: string; completedAt: Date; downloadUrl?: string;
  }) {
    await this.sendMail({
      to: opts.to,
      subject: `All parties have signed "${opts.documentTitle}"`,
      html: this.wrap(`
        <div class="header" style="background:#16a34a"><h1>Document Completed ✓</h1><p>All required parties have signed</p></div>
        <div class="body">
          <p>Hi ${opts.recipientName},</p>
          <p>All parties have signed <strong>${opts.documentTitle}</strong>. The document is now complete.</p>
          <div class="info-box">
            <p><strong>Document ID:</strong> ${opts.documentId}</p>
            <p><strong>Completed at:</strong> ${new Date(opts.completedAt).toLocaleString('en-AU', { timeZoneName: 'short' })}</p>
            <p><span class="badge badge-green">COMPLETED</span></p>
          </div>
          ${opts.downloadUrl ? `<p style="text-align:center;margin:24px 0"><a class="btn" href="${opts.downloadUrl}">Download Signed PDF</a></p>` : ''}
        </div>`),
    });
  }

  async sendDocumentDeclined(opts: {
    to: string; recipientName: string; signerName: string;
    documentTitle: string; documentId: string; declineReason?: string;
  }) {
    await this.sendMail({
      to: opts.to,
      subject: `"${opts.documentTitle}" was declined by ${opts.signerName}`,
      html: this.wrap(`
        <div class="header" style="background:#dc2626"><h1>Document Declined</h1><p>A signer has declined to sign</p></div>
        <div class="body">
          <p>Hi ${opts.recipientName},</p>
          <p><strong>${opts.signerName}</strong> has declined to sign <strong>${opts.documentTitle}</strong>.</p>
          <div class="info-box">
            <p><strong>Document ID:</strong> ${opts.documentId}</p>
            ${opts.declineReason ? `<p><strong>Reason:</strong> ${opts.declineReason}</p>` : ''}
            <p><span class="badge badge-red">DECLINED</span></p>
          </div>
        </div>`),
    });
  }

  async sendDocumentVoided(opts: {
    to: string; recipientName: string; documentTitle: string;
    documentId: string; voidedByName: string; voidReason?: string;
  }) {
    await this.sendMail({
      to: opts.to,
      subject: `"${opts.documentTitle}" has been voided`,
      html: this.wrap(`
        <div class="header" style="background:#78716c"><h1>Document Voided</h1><p>This document has been cancelled</p></div>
        <div class="body">
          <p>Hi ${opts.recipientName},</p>
          <p><strong>${opts.documentTitle}</strong> has been voided by <strong>${opts.voidedByName}</strong>.</p>
          <div class="info-box">
            <p><strong>Document ID:</strong> ${opts.documentId}</p>
            ${opts.voidReason ? `<p><strong>Reason:</strong> ${opts.voidReason}</p>` : ''}
          </div>
          <p>No further action is required. Contact the sender if you have questions.</p>
        </div>`),
    });
  }
}
