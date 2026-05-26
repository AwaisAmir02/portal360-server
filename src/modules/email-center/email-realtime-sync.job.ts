import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { EmailAccountProvider } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';
import { EmailSyncService } from './email-sync.service';
import { EmailWebhookService } from './email-webhook.service';

/**
 * Two responsibilities:
 * 1. EVERY_HOUR   — renew expiring Gmail/Outlook webhook subscriptions
 * 2. EVERY_5_MIN  — fallback polling for accounts that have no active webhook
 *                   (e.g. webhook setup failed, never registered, or just expired)
 */
@Injectable()
export class EmailRealtimeSyncCronJob {
  private readonly logger = new Logger(EmailRealtimeSyncCronJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly webhookService: EmailWebhookService,
    private readonly syncService: EmailSyncService,
  ) {}

  // ── Renewal (every hour) ───────────────────────────────────────────────────

  @Cron(CronExpression.EVERY_HOUR)
  async renewWebhookSubscriptions(): Promise<void> {
    const lockKey = 'email_webhook_renewal_lock';
    const acquired = await this.redis.setNxEx(lockKey, 3500, '1');
    if (!acquired) return; // another node is running

    try {
      this.logger.log({ msg: 'webhook_renewal_start' });
      await this.webhookService.renewExpiringSubscriptions();
      this.logger.log({ msg: 'webhook_renewal_done' });
    } catch (err) {
      this.logger.error({
        msg: 'webhook_renewal_error',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // ── Fallback polling (every 5 minutes) ────────────────────────────────────

  @Cron('*/5 * * * *')
  async fallbackPollAccounts(): Promise<void> {
    const lockKey = 'email_fallback_poll_lock';
    const acquired = await this.redis.setNxEx(lockKey, 270, '1'); // 270s = 4.5min
    if (!acquired) return;

    try {
      // Only poll accounts that have NO active webhook subscription
      // (webhookSubscriptionId is null or webhookExpiresAt has passed)
      const now = new Date();
      const accounts = await this.prisma.emailAccount.findMany({
        where: {
          status: 'ACTIVE',
          OR: [
            { webhookSubscriptionId: null },
            { webhookExpiresAt: { lt: now } },
          ],
        },
        select: {
          id: true,
          provider: true,
          clientId: true,
        },
        take: 50, // cap to avoid long-running job
      });

      if (accounts.length === 0) return;

      this.logger.log({
        msg: 'fallback_poll_start',
        count: accounts.length,
      });

      for (const acct of accounts) {
        try {
          const result = await this.syncService.syncAccount(acct.id);
          if (result.inserted > 0) {
            await this.webhookService.pushEmailNewEvent(acct.clientId, result.inserted);
            await this.webhookService.pushUnreadCountUpdate(acct.clientId);
          }

          // Try to register webhook for this account so future emails are real-time
          if (acct.provider === EmailAccountProvider.GMAIL) {
            void this.webhookService.setupGmailWatch(acct.id).catch((e) => {
              this.logger.warn({
                msg: 'fallback_gmail_watch_setup_failed',
                accountId: acct.id,
                error: e instanceof Error ? e.message : String(e),
              });
            });
          } else if (acct.provider === EmailAccountProvider.OUTLOOK) {
            void this.webhookService.setupOutlookWebhook(acct.id).catch((e) => {
              this.logger.warn({
                msg: 'fallback_outlook_webhook_setup_failed',
                accountId: acct.id,
                error: e instanceof Error ? e.message : String(e),
              });
            });
          }
        } catch (err) {
          this.logger.warn({
            msg: 'fallback_poll_account_failed',
            accountId: acct.id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      this.logger.log({ msg: 'fallback_poll_done', processed: accounts.length });
    } catch (err) {
      this.logger.error({
        msg: 'fallback_poll_error',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // ── Setup webhooks for newly connected accounts ───────────────────────────

  async registerWebhookForAccount(accountId: string, provider: EmailAccountProvider): Promise<void> {
    try {
      if (provider === EmailAccountProvider.GMAIL) {
        await this.webhookService.setupGmailWatch(accountId);
      } else if (provider === EmailAccountProvider.OUTLOOK) {
        await this.webhookService.setupOutlookWebhook(accountId);
      }
    } catch (err) {
      this.logger.warn({
        msg: 'webhook_register_failed',
        accountId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
