import {
  BadRequestException,
  Injectable,
  Logger,
} from '@nestjs/common';
import {
  VerifimeFrequency,
  VerifimeOrderStatus,
  VerifimeScheduleStatus,
  VerifimeStripePaymentStatus,
  VerifimeTriggerSource,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { VerifimeService } from './verifime.service';
import { VerifimeSettingsService } from './verifime-settings.service';
import { VerifimeNotificationService } from './verifime-notification.service';
import type { AuthenticatedUser } from '../../../common/interfaces/authenticated-user.interface';
import type { UpsertScheduleDto, ListSchedulesQueryDto } from '../dto/schedule.dto';
import type { RunCheckDto, ListResultsQueryDto } from '../dto/run-check.dto';
import type { RunBulkDto } from '../dto/run-bulk.dto';

const FREQ_MAP: Record<string, VerifimeFrequency> = {
  one_time: VerifimeFrequency.ONE_TIME,
  yearly: VerifimeFrequency.YEARLY,
  every_2_years: VerifimeFrequency.EVERY_2_YEARS,
};

@Injectable()
export class VerifimeScheduleService {
  private readonly logger = new Logger(VerifimeScheduleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly core: VerifimeService,
    private readonly settings: VerifimeSettingsService,
    private readonly notifications: VerifimeNotificationService,
  ) {}

  // ─── Schedule CRUD ───────────────────────────────────────────────────────

  async listSchedules(actor: AuthenticatedUser, query: ListSchedulesQueryDto) {
    const clientId = this.core.requireClientId(actor);
    await this.core.requireActiveConnection(clientId);

    const page = Math.max(1, Number(query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Number(query.limit ?? 20)));
    const skip = (page - 1) * limit;

    const where: Record<string, unknown> = { clientId };
    if (query.status) where.status = query.status.toUpperCase();

    const [items, total] = await Promise.all([
      this.prisma.verifimeClientSchedule.findMany({ where, skip, take: limit, orderBy: { nextDueDate: 'asc' } }),
      this.prisma.verifimeClientSchedule.count({ where }),
    ]);

    return { items, total, page, limit, pages: Math.ceil(total / limit) };
  }

  async getSchedule(actor: AuthenticatedUser, crmEntityId: string) {
    const clientId = this.core.requireClientId(actor);
    await this.core.requireActiveConnection(clientId);
    return this.prisma.verifimeClientSchedule.findUnique({ where: { clientId_crmEntityId: { clientId, crmEntityId } } });
  }

  async upsertSchedule(actor: AuthenticatedUser, crmEntityId: string, dto: UpsertScheduleDto) {
    const clientId = this.core.requireClientId(actor);
    await this.core.requireActiveConnection(clientId);

    const orgSettings = await this.prisma.verifimeSettings.findUnique({ where: { clientId } });
    const selectedChecks = dto.selectedChecks ?? orgSettings?.defaultChecks ?? [];
    const favoriteChecks = dto.favoriteChecks ?? orgSettings?.favoriteChecks ?? [];

    const schedule = await this.prisma.verifimeClientSchedule.upsert({
      where: { clientId_crmEntityId: { clientId, crmEntityId } },
      create: {
        clientId,
        crmEntityId,
        createdByUserId: actor.userId,
        clientEmail: dto.clientEmail,
        clientName: dto.clientName,
        clientPhone: dto.clientPhone,
        selectedChecks,
        favoriteChecks,
        status: VerifimeScheduleStatus.ACTIVE,
      },
      update: {
        clientEmail: dto.clientEmail,
        clientName: dto.clientName,
        clientPhone: dto.clientPhone,
        ...(dto.selectedChecks !== undefined ? { selectedChecks } : {}),
        ...(dto.favoriteChecks !== undefined ? { favoriteChecks } : {}),
      },
    });

    return schedule;
  }

  // ─── Org checks (grouped) ─────────────────────────────────────────────────

  async getOrgChecks(actor: AuthenticatedUser, crmEntityId: string) {
    const clientId = this.core.requireClientId(actor);
    await this.core.requireActiveConnection(clientId);

    const [pricing, riskMapping, orgSettings, schedule] = await Promise.all([
      this.core.getPricing(),
      this.prisma.verifimeRiskMapping.findUnique({ where: { clientId } }),
      this.prisma.verifimeSettings.findUnique({ where: { clientId } }),
      this.prisma.verifimeClientSchedule.findUnique({ where: { clientId_crmEntityId: { clientId, crmEntityId } } }),
    ]);

    const favoriteSet = new Set(orgSettings?.favoriteChecks ?? []);
    const recommendedSet = new Set(riskMapping?.recommendedChecks ?? []);

    const favorites: object[] = [];
    const recommended: object[] = [];
    const others: object[] = [];

    for (const p of pricing) {
      const item = {
        type: p.type,
        label: p.label,
        price: p.price,
        isPOA: p.isPOA,
        category: p.category,
      };
      if (favoriteSet.has(p.type)) {
        favorites.push(item);
      } else if (recommendedSet.has(p.type)) {
        recommended.push(item);
      } else {
        others.push(item);
      }
    }

    return {
      favorites,
      recommended,
      others,
      currentSelection: schedule?.selectedChecks ?? [],
      settings: orgSettings
        ? { verificationFrequency: orgSettings.verificationFrequency, autoRunChecks: orgSettings.autoRunChecks }
        : null,
    };
  }

  // ─── Run Check ────────────────────────────────────────────────────────────

  async runCheck(
    actor: AuthenticatedUser,
    crmEntityId: string,
    dto: RunCheckDto,
    triggeredBy: VerifimeTriggerSource = VerifimeTriggerSource.MANUAL,
  ) {
    // Route multi-level scopes to dedicated handlers
    if (dto.scope === 'all_contacts') {
      return this.runForAllContacts(actor, crmEntityId, dto, triggeredBy);
    }
    if (dto.scope === 'single_contact') {
      if (!dto.contactId) throw new BadRequestException('contactId is required when scope is "single_contact"');
      return this.runForSingleContact(actor, crmEntityId, dto.contactId, dto, triggeredBy);
    }

    // Default path: entity-level (existing behaviour)
    const clientId = this.core.requireClientId(actor);
    const conn = await this.core.requireActiveConnection(clientId);

    const schedule = await this.prisma.verifimeClientSchedule.findUnique({
      where: { clientId_crmEntityId: { clientId, crmEntityId } },
    });
    if (!schedule) throw new BadRequestException('No schedule found for this client. Create a schedule first.');

    // Resolve check types
    const checkTypes = dto.checkTypes?.length
      ? dto.checkTypes
      : schedule.selectedChecks.length
        ? schedule.selectedChecks
        : (await this.prisma.verifimeSettings.findUnique({ where: { clientId } }))?.defaultChecks ?? [];

    if (!checkTypes.length) throw new BadRequestException('No verification checks selected');

    // Calculate cost
    const pricing = await this.core.getPricing();
    const priceMap = new Map(pricing.map((p) => [p.type, p]));
    const verificationItems: object[] = [];
    const poaItems: string[] = [];
    let totalAmount = 0;

    for (const type of checkTypes) {
      const p = priceMap.get(type);
      if (!p) throw new BadRequestException(`Unknown check type: ${type}`);
      if (p.isPOA || p.price === null) { poaItems.push(type); continue; }
      const price = Number(p.price);
      totalAmount += price;
      verificationItems.push({ type: p.type, label: p.label, price, quantity: 1 });
    }

    // ── PAYMENT BYPASS ─────────────────────────────────────────────────────────
    // Stripe per-check charging is currently disabled. Skip payment and proceed
    // directly to order creation and VerifiMe invite dispatch.
    // To re-enable: set VERIFIME_PAYMENT_ENABLED=true in the environment.
    if (!this.core.isPaymentEnabled()) {
      const referenceId = this.core.buildReferenceId(clientId);
      return this.createOrderAfterPayment({
        clientId,
        crmEntityId,
        actor,
        conn,
        schedule,
        verificationItems,
        totalAmount: 0, // no charge when payment is bypassed
        poaItems,
        referenceId,
        paymentIntentId: 'payment_bypassed',
        triggeredBy,
      });
    }
    // ── END PAYMENT BYPASS ─────────────────────────────────────────────────────

    if (totalAmount === 0) {
      throw new BadRequestException('Total amount is zero (all selected checks are POA). Cannot charge Stripe.');
    }

    // Stripe charge — always mandatory
    const referenceId = this.core.buildReferenceId(clientId);
    const org = await this.prisma.client.findUnique({ where: { id: clientId } });
    const idempotencyKey = `charge_${referenceId}`;

    let pi: Awaited<ReturnType<VerifimeService['createPaymentIntent']>>;
    try {
      pi = await this.core.createPaymentIntent({
        amountCents: Math.round(totalAmount * 100),
        currency: 'aud',
        customerId: org?.stripeCustomerId ?? null,
        description: `VerifiMe Check — ${schedule.clientName ?? schedule.clientEmail} (${referenceId})`,
        metadata: {
          portalReference: referenceId,
          crmEntityId,
          organisationId: clientId,
          type: 'verifime_order',
        },
        idempotencyKey,
      });
    } catch (err) {
      throw new BadRequestException(`Payment failed: ${err instanceof Error ? err.message : String(err)}`);
    }

    if (pi.status !== 'succeeded') {
      // Return clientSecret so frontend can confirm payment
      return {
        requiresAction: true,
        clientSecret: pi.client_secret,
        paymentIntentId: pi.id,
        referenceId,
        totalAmount,
        poaItems,
      };
    }

    return this.createOrderAfterPayment({
      clientId,
      crmEntityId,
      actor,
      conn,
      schedule,
      verificationItems,
      totalAmount,
      poaItems,
      referenceId,
      paymentIntentId: pi.id,
      triggeredBy,
    });
  }

  async finalizeRunCheckAfterPayment(
    actor: AuthenticatedUser,
    crmEntityId: string,
    paymentIntentId: string,
    triggeredBy: VerifimeTriggerSource = VerifimeTriggerSource.MANUAL,
  ) {
    // ── PAYMENT BYPASS ─────────────────────────────────────────────────────────
    // Payment is disabled — 3D Secure confirmation flow is not applicable.
    // This endpoint is a no-op while VERIFIME_PAYMENT_ENABLED != 'true'.
    if (!this.core.isPaymentEnabled()) {
      return { message: 'Payment is currently disabled. No confirmation required.', paymentBypassed: true };
    }
    // ── END PAYMENT BYPASS ─────────────────────────────────────────────────────

    const clientId = this.core.requireClientId(actor);
    const conn = await this.core.requireActiveConnection(clientId);

    const pi = await this.core.retrievePaymentIntent(paymentIntentId);
    if (pi.status !== 'succeeded') throw new BadRequestException('Payment not yet confirmed');

    const schedule = await this.prisma.verifimeClientSchedule.findUnique({
      where: { clientId_crmEntityId: { clientId, crmEntityId } },
    });
    if (!schedule) throw new BadRequestException('Schedule not found');

    const referenceId = (pi.metadata?.portalReference as string) ?? this.core.buildReferenceId(clientId);

    const pricing = await this.core.getPricing();
    const priceMap = new Map(pricing.map((p) => [p.type, p]));
    const verificationItems: object[] = [];
    const poaItems: string[] = [];
    let totalAmount = 0;

    for (const type of schedule.selectedChecks) {
      const p = priceMap.get(type);
      if (!p) continue;
      if (p.isPOA || p.price === null) { poaItems.push(type); continue; }
      const price = Number(p.price);
      totalAmount += price;
      verificationItems.push({ type: p.type, label: p.label, price, quantity: 1 });
    }

    return this.createOrderAfterPayment({
      clientId,
      crmEntityId,
      actor,
      conn,
      schedule,
      verificationItems,
      totalAmount,
      poaItems,
      referenceId,
      paymentIntentId,
      triggeredBy,
    });
  }

  private async createOrderAfterPayment(params: {
    clientId: string;
    crmEntityId: string;
    actor: AuthenticatedUser;
    conn: { id: string; verifimeOrgCode: string | null; totalOrders: number; totalSpent: number };
    schedule: { id: string; clientEmail: string; clientName: string | null; clientPhone: string | null; verificationHistory: unknown; selectedChecks: string[]; favoriteChecks: string[] };
    verificationItems: object[];
    totalAmount: number;
    poaItems: string[];
    referenceId: string;
    paymentIntentId: string;
    triggeredBy: VerifimeTriggerSource;
  }) {
    const { clientId, crmEntityId, actor, conn, schedule, verificationItems, totalAmount, referenceId, paymentIntentId, triggeredBy } = params;
    const orgCode = conn.verifimeOrgCode ?? this.core.getDefaultOrgCode();

    // Create order
    const order = await this.prisma.verifimeOrder.create({
      data: {
        clientId,
        crmEntityId,
        createdByUserId: actor.userId,
        endClientEmail: schedule.clientEmail,
        endClientName: schedule.clientName,
        endClientPhone: schedule.clientPhone,
        verificationItems: verificationItems as object,
        totalAmount,
        stripePaymentIntentId: paymentIntentId,
        stripePaymentStatus: VerifimeStripePaymentStatus.SUCCEEDED,
        verifimeReferenceId: referenceId,
        verifimeStatus: VerifimeOrderStatus.PENDING_INVITE,
        triggeredBy,
      },
    });

    // Create check result record
    const checkResult = await this.prisma.verifimeCheckResult.create({
      data: {
        orderId: order.id,
        clientId,
        crmEntityId,
        scheduleId: schedule.id,
        triggeredBy,
        overallStatus: 'PROCESSING',
      },
    });

    // Send VerifiMe invite
    let inviteId: string | null = null;
    try {
      inviteId = await this.core.sendVerificationInvite({
        orgCode,
        email: schedule.clientEmail,
        referenceId,
      });
      await this.prisma.verifimeOrder.update({
        where: { id: order.id },
        data: {
          verifimeInviteId: inviteId,
          verifimeStatus: VerifimeOrderStatus.INVITE_SENT,
          inviteSentAt: new Date(),
        },
      });
    } catch (err) {
      this.logger.warn(
        `VerifiMe invite failed for order ${order.id} (Stripe charge SUCCEEDED — requires manual review): ${err instanceof Error ? err.message : String(err)}`,
      );
      await this.prisma.verifimeOrder.update({
        where: { id: order.id },
        data: { verifimeStatus: VerifimeOrderStatus.FAILED },
      });
    }

    // Update schedule
    const now = new Date();
    const orgSettings = await this.prisma.verifimeSettings.findUnique({ where: { clientId } });
    const frequency = orgSettings?.verificationFrequency ?? VerifimeFrequency.YEARLY;
    const nextDueDate = frequency === VerifimeFrequency.ONE_TIME ? null : this.calcNextDue(now, frequency);

    const history = (schedule.verificationHistory as Array<object>) ?? [];
    history.push({
      orderId: order.id,
      runDate: now.toISOString(),
      overallStatus: 'processing',
      totalAmount,
      triggeredBy: triggeredBy.toLowerCase(),
    });

    await this.prisma.verifimeClientSchedule.update({
      where: { id: schedule.id },
      data: {
        lastVerificationDate: now,
        nextDueDate,
        firstVerificationDate: schedule.clientName ? undefined : now,
        status: frequency === VerifimeFrequency.ONE_TIME ? VerifimeScheduleStatus.ONE_TIME_DONE : VerifimeScheduleStatus.ACTIVE,
        verificationHistory: history as object,
      },
    });

    // Increment connection totals
    await this.prisma.verifimeConnection.update({
      where: { clientId },
      data: {
        totalOrders: { increment: 1 },
        totalSpent: { increment: totalAmount },
      },
    });

    return {
      orderId: order.id,
      checkResultId: checkResult.id,
      referenceId,
      inviteId,
      inviteSent: !!inviteId,
      totalAmount,
      nextDueDate,
    };
  }

  // ─── Confirm pending check ────────────────────────────────────────────────

  async confirmCheck(actor: AuthenticatedUser, crmEntityId: string, dto: RunCheckDto) {
    const clientId = this.core.requireClientId(actor);
    const schedule = await this.prisma.verifimeClientSchedule.findUnique({
      where: { clientId_crmEntityId: { clientId, crmEntityId } },
    });
    if (!schedule) throw new BadRequestException('No schedule found');
    if (schedule.status !== VerifimeScheduleStatus.PENDING_CONFIRMATION) {
      throw new BadRequestException('Schedule is not pending confirmation');
    }
    await this.prisma.verifimeClientSchedule.update({
      where: { id: schedule.id },
      data: { status: VerifimeScheduleStatus.ACTIVE, pendingConfirmationSince: null },
    });
    return this.runCheck(actor, crmEntityId, dto, VerifimeTriggerSource.CONFIRMED);
  }

  // ─── Results ─────────────────────────────────────────────────────────────

  async listResults(actor: AuthenticatedUser, crmEntityId: string, query: ListResultsQueryDto) {
    const clientId = this.core.requireClientId(actor);
    await this.core.requireActiveConnection(clientId);

    const page = Math.max(1, Number(query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Number(query.limit ?? 20)));
    const skip = (page - 1) * limit;

    const where: Record<string, unknown> = { clientId, crmEntityId };
    if (query.status) where.overallStatus = query.status.toUpperCase();

    const [items, total] = await Promise.all([
      this.prisma.verifimeCheckResult.findMany({ where, skip, take: limit, orderBy: { createdAt: 'desc' } }),
      this.prisma.verifimeCheckResult.count({ where }),
    ]);

    return { items, total, page, limit, pages: Math.ceil(total / limit) };
  }

  async getResult(actor: AuthenticatedUser, crmEntityId: string, resultId: string) {
    const clientId = this.core.requireClientId(actor);
    await this.core.requireActiveConnection(clientId);
    return this.prisma.verifimeCheckResult.findFirst({
      where: { id: resultId, clientId, crmEntityId },
    });
  }

  async listOrders(actor: AuthenticatedUser, crmEntityId: string) {
    const clientId = this.core.requireClientId(actor);
    await this.core.requireActiveConnection(clientId);
    return this.prisma.verifimeOrder.findMany({
      where: { clientId, crmEntityId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getOrderStatus(actor: AuthenticatedUser, orderId: string) {
    const clientId = this.core.requireClientId(actor);
    await this.core.requireActiveConnection(clientId);
    const order = await this.prisma.verifimeOrder.findFirst({ where: { id: orderId, clientId } });
    if (!order) throw new BadRequestException('Order not found');
    const result = await this.prisma.verifimeCheckResult.findUnique({ where: { orderId } });
    return { order, result };
  }

  async listOrdersByClientRecord(actor: AuthenticatedUser, clientRecordId: string) {
    const clientId = this.core.requireClientId(actor);
    await this.core.requireActiveConnection(clientId);
    return this.prisma.verifimeOrder.findMany({
      where: { clientId, clientRecordId },
      orderBy: { createdAt: 'desc' },
    });
  }

  // ─── Multi-level run: contact scope ──────────────────────────────────────

  async runForSingleContact(
    actor: AuthenticatedUser,
    crmEntityId: string,
    contactId: string,
    dto: RunCheckDto,
    triggeredBy: VerifimeTriggerSource = VerifimeTriggerSource.MANUAL,
    clientRecordId?: string,
  ) {
    const clientId = this.core.requireClientId(actor);
    const conn = await this.core.requireActiveConnection(clientId);

    const contact = await this.prisma.crmContactV2.findFirst({ where: { id: contactId, clientId } });
    if (!contact) throw new BadRequestException('Contact not found');
    if (!contact.email) throw new BadRequestException('Contact has no email address');

    const checkTypes = await this.resolveCheckTypes(clientId, dto.checkTypes);
    const { verificationItems } = await this.buildVerificationItems(clientId, checkTypes);

    const result = await this.dispatchContactOrder({
      clientId,
      crmEntityId,
      crmContactId: contact.id,
      clientRecordId: clientRecordId ?? null,
      actor,
      conn,
      email: contact.email,
      name: `${contact.firstName} ${contact.lastName}`.trim(),
      phone: contact.phone ?? null,
      verificationItems,
      triggeredBy,
    });

    return result;
  }

  async runForAllContacts(
    actor: AuthenticatedUser,
    crmEntityId: string,
    dto: RunCheckDto,
    triggeredBy: VerifimeTriggerSource = VerifimeTriggerSource.MANUAL,
    clientRecordId?: string,
  ) {
    const clientId = this.core.requireClientId(actor);
    const conn = await this.core.requireActiveConnection(clientId);

    const contacts = await this.prisma.crmContactV2.findMany({
      where: { entityId: crmEntityId, clientId },
    });
    if (!contacts.length) throw new BadRequestException('No contacts found under this entity');

    const checkTypes = await this.resolveCheckTypes(clientId, dto.checkTypes);
    const { verificationItems } = await this.buildVerificationItems(clientId, checkTypes);

    const results: object[] = [];
    for (const contact of contacts) {
      if (!contact.email) {
        results.push({ contactId: contact.id, skipped: true, reason: 'no_email' });
        continue;
      }
      try {
        const r = await this.dispatchContactOrder({
          clientId,
          crmEntityId,
          crmContactId: contact.id,
          clientRecordId: clientRecordId ?? null,
          actor,
          conn,
          email: contact.email,
          name: `${contact.firstName} ${contact.lastName}`.trim(),
          phone: contact.phone ?? null,
          verificationItems: [...verificationItems] as object[],
          triggeredBy,
        });
        results.push({ contactId: contact.id, ...r });
      } catch (err) {
        results.push({ contactId: contact.id, error: err instanceof Error ? err.message : String(err) });
      }
    }

    return { crmEntityId, totalContacts: contacts.length, results };
  }

  // ─── Bulk run: client record level ───────────────────────────────────────

  async runBulk(actor: AuthenticatedUser, dto: RunBulkDto) {
    const clientId = this.core.requireClientId(actor);
    const conn = await this.core.requireActiveConnection(clientId);

    const entityLinks = await this.prisma.crmClientRecordEntityLinkV2.findMany({
      where: { clientId, recordId: dto.clientRecordId },
      include: { entity: { select: { id: true, entityName: true, email: true } } },
    });
    if (!entityLinks.length) throw new BadRequestException('No entities found under this client record');

    const checkTypes = await this.resolveCheckTypes(clientId, dto.checkTypes);
    const { verificationItems } = await this.buildVerificationItems(clientId, checkTypes);

    const allResults: object[] = [];

    for (const link of entityLinks) {
      const entity = link.entity;
      const contacts = await this.prisma.crmContactV2.findMany({
        where: { entityId: entity.id, clientId },
      });

      if (!contacts.length) {
        // No contacts → fall back to entity-level if entity has an email
        if (!entity.email) {
          allResults.push({ entityId: entity.id, skipped: true, reason: 'no_email_and_no_contacts' });
          continue;
        }
        try {
          const r = await this.dispatchContactOrder({
            clientId,
            crmEntityId: entity.id,
            crmContactId: null,
            clientRecordId: dto.clientRecordId,
            actor,
            conn,
            email: entity.email,
            name: entity.entityName,
            phone: null,
            verificationItems: [...verificationItems] as object[],
            triggeredBy: VerifimeTriggerSource.MANUAL,
          });
          allResults.push({ entityId: entity.id, contactId: null, ...r });
        } catch (err) {
          allResults.push({ entityId: entity.id, error: err instanceof Error ? err.message : String(err) });
        }
        continue;
      }

      for (const contact of contacts) {
        if (!contact.email) {
          allResults.push({ entityId: entity.id, contactId: contact.id, skipped: true, reason: 'no_email' });
          continue;
        }
        try {
          const r = await this.dispatchContactOrder({
            clientId,
            crmEntityId: entity.id,
            crmContactId: contact.id,
            clientRecordId: dto.clientRecordId,
            actor,
            conn,
            email: contact.email,
            name: `${contact.firstName} ${contact.lastName}`.trim(),
            phone: contact.phone ?? null,
            verificationItems: [...verificationItems] as object[],
            triggeredBy: VerifimeTriggerSource.MANUAL,
          });
          allResults.push({ entityId: entity.id, contactId: contact.id, ...r });
        } catch (err) {
          allResults.push({ entityId: entity.id, contactId: contact.id, error: err instanceof Error ? err.message : String(err) });
        }
      }
    }

    return {
      clientRecordId: dto.clientRecordId,
      totalEntities: entityLinks.length,
      results: allResults,
    };
  }

  // ─── Private helpers ──────────────────────────────────────────────────────

  private async resolveCheckTypes(clientId: string, dtoCheckTypes?: string[]): Promise<string[]> {
    if (dtoCheckTypes?.length) return dtoCheckTypes;
    const settings = await this.prisma.verifimeSettings.findUnique({ where: { clientId } });
    return settings?.defaultChecks ?? [];
  }

  private async buildVerificationItems(
    clientId: string,
    checkTypes: string[],
  ): Promise<{ verificationItems: object[]; poaItems: string[] }> {
    if (!checkTypes.length) throw new BadRequestException('No verification checks selected');
    const pricing = await this.core.getPricing();
    const priceMap = new Map(pricing.map((p) => [p.type, p]));
    const verificationItems: object[] = [];
    const poaItems: string[] = [];
    for (const type of checkTypes) {
      const p = priceMap.get(type);
      if (!p) throw new BadRequestException(`Unknown check type: ${type}`);
      if (p.isPOA || p.price === null) { poaItems.push(type); continue; }
      verificationItems.push({ type: p.type, label: p.label, price: Number(p.price), quantity: 1 });
    }
    return { verificationItems, poaItems };
  }

  private async dispatchContactOrder(params: {
    clientId: string;
    crmEntityId: string;
    crmContactId: string | null;
    clientRecordId: string | null;
    actor: AuthenticatedUser;
    conn: { verifimeOrgCode: string | null };
    email: string;
    name: string | null;
    phone: string | null;
    verificationItems: object[];
    triggeredBy: VerifimeTriggerSource;
  }) {
    const { clientId, crmEntityId, crmContactId, clientRecordId, actor, conn, email, name, phone, verificationItems, triggeredBy } = params;
    const orgCode = conn.verifimeOrgCode ?? this.core.getDefaultOrgCode();
    const referenceId = this.core.buildReferenceId(clientId);

    // ── PAYMENT BYPASS ───────────────────────────────────────────────────────
    // Multi-level contact runs always bypass Stripe (payment disabled).
    // To re-enable payment here: set VERIFIME_PAYMENT_ENABLED=true and add
    // Stripe charge logic before order creation.
    // ── END PAYMENT BYPASS ───────────────────────────────────────────────────

    const order = await this.prisma.verifimeOrder.create({
      data: {
        clientId,
        crmEntityId,
        crmContactId: crmContactId ?? undefined,
        clientRecordId: clientRecordId ?? undefined,
        createdByUserId: actor.userId,
        endClientEmail: email,
        endClientName: name,
        endClientPhone: phone,
        verificationItems: verificationItems as object,
        totalAmount: 0,
        stripePaymentIntentId: 'payment_bypassed',
        stripePaymentStatus: VerifimeStripePaymentStatus.SUCCEEDED,
        verifimeReferenceId: referenceId,
        verifimeStatus: VerifimeOrderStatus.PENDING_INVITE,
        triggeredBy,
      },
    });

    const checkResult = await this.prisma.verifimeCheckResult.create({
      data: {
        orderId: order.id,
        clientId,
        crmEntityId,
        triggeredBy,
        overallStatus: 'PROCESSING',
      },
    });

    let inviteId: string | null = null;
    try {
      inviteId = await this.core.sendVerificationInvite({ orgCode, email, referenceId });
      await this.prisma.verifimeOrder.update({
        where: { id: order.id },
        data: { verifimeInviteId: inviteId, verifimeStatus: VerifimeOrderStatus.INVITE_SENT, inviteSentAt: new Date() },
      });
    } catch (err) {
      this.logger.warn(`Contact invite failed for order ${order.id}: ${err instanceof Error ? err.message : String(err)}`);
      await this.prisma.verifimeOrder.update({
        where: { id: order.id },
        data: { verifimeStatus: VerifimeOrderStatus.FAILED },
      });
    }

    await this.prisma.verifimeConnection.update({
      where: { clientId },
      data: { totalOrders: { increment: 1 } },
    });

    return { orderId: order.id, checkResultId: checkResult.id, referenceId, inviteId, inviteSent: !!inviteId };
  }

  // ─── Next due date ────────────────────────────────────────────────────────

  calcNextDue(from: Date, frequency: VerifimeFrequency): Date | null {
    const d = new Date(from);
    if (frequency === VerifimeFrequency.ONE_TIME) return null;
    if (frequency === VerifimeFrequency.YEARLY) d.setFullYear(d.getFullYear() + 1);
    if (frequency === VerifimeFrequency.EVERY_2_YEARS) d.setFullYear(d.getFullYear() + 2);
    return d;
  }

  // ─── Webhook result processing ────────────────────────────────────────────

  async processWebhookResult(params: {
    orderId: string;
    assessmentStatus: string;
    riskRating?: string;
    customerName?: string;
    reportUrl?: string;
    rawPayload: Record<string, unknown>;
  }) {
    const { orderId, assessmentStatus, riskRating, customerName, reportUrl, rawPayload } = params;

    const order = await this.prisma.verifimeOrder.findUnique({ where: { id: orderId } });
    if (!order) return;

    await this.prisma.verifimeOrder.update({
      where: { id: orderId },
      data: {
        assessmentStatus,
        riskRating: riskRating ? (riskRating.toUpperCase() as any) : undefined,
        customerName,
        verificationReportUrl: reportUrl,
        verifimeResultData: rawPayload as object,
        completedAt: new Date(),
        verifimeStatus: VerifimeOrderStatus.COMPLETED,
      },
    });

    // Parse check results
    const checkLines = this.parseCheckResults(rawPayload);
    const passedChecks = checkLines.filter((c: any) => c.status === 'pass').map((c: any) => c.checkName as string);
    const failedChecks = checkLines.filter((c: any) => c.status === 'fail').map((c: any) => c.checkName as string);
    const overallStatus = this.deriveOverallStatus(checkLines, riskRating);

    await this.prisma.verifimeCheckResult.update({
      where: { orderId },
      data: {
        overallStatus: overallStatus as any,
        riskRating: riskRating ? (riskRating.toUpperCase() as any) : undefined,
        assessmentStatus,
        reportUrl,
        checkResults: checkLines as object,
        passedChecks,
        failedChecks,
        rawResultData: rawPayload as object,
        completedAt: new Date(),
      },
    });

    // Update schedule history
    const result = await this.prisma.verifimeCheckResult.findUnique({ where: { orderId } });
    if (result?.scheduleId) {
      const schedule = await this.prisma.verifimeClientSchedule.findUnique({ where: { id: result.scheduleId } });
      if (schedule) {
        const history = (schedule.verificationHistory as Array<Record<string, unknown>>) ?? [];
        const idx = history.findIndex((h) => h.orderId === orderId);
        if (idx >= 0) {
          history[idx] = { ...history[idx], overallStatus: overallStatus.toLowerCase(), completedAt: new Date().toISOString() };
        }
        const orgSettings = await this.prisma.verifimeSettings.findUnique({ where: { clientId: order.clientId } });
        const freq = orgSettings?.verificationFrequency ?? VerifimeFrequency.YEARLY;
        const nextDue = freq !== VerifimeFrequency.ONE_TIME ? this.calcNextDue(new Date(), freq) : null;

        await this.prisma.verifimeClientSchedule.update({
          where: { id: schedule.id },
          data: { verificationHistory: history as object, nextDueDate: nextDue },
        });
      }
    }

    // Notify org owner
    try {
      const owner = await this.core.getOrganisationOwner(order.clientId);
      if (owner) {
        await this.notifications.notifyCheckCompleted({
          userId: owner.id,
          userEmail: owner.email,
          clientId: order.clientId,
          clientName: customerName ?? order.endClientName ?? order.endClientEmail,
          crmEntityId: order.crmEntityId,
          overallStatus,
          riskRating,
          reportUrl,
        });
      }
    } catch (err) {
      this.logger.warn(`Completion notification failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  parseCheckResults(payload: Record<string, unknown>): object[] {
    // Shape A: checks[] array
    const checks = (payload.checks ?? (payload.assessmentResult as any)?.checks) as Array<Record<string, unknown>> | undefined;
    if (Array.isArray(checks) && checks.length > 0) {
      return checks.map((c) => ({
        checkName: c.checkType ?? c.name ?? c.type ?? 'unknown',
        status: this.normalizeStatus(c.status),
        rawStatus: c.status,
        message: c.message ?? c.reason ?? null,
        category: c.category ?? null,
      }));
    }

    // Shape B: flat boolean flags
    const flagMap: Record<string, string> = {
      identityVerified: 'identity_verification',
      isIdentityVerified: 'identity_verification',
      addressVerified: 'address_verification',
      isAddressVerified: 'address_verification',
      documentVerified: 'document_verification',
      isDocumentVerified: 'document_verification',
      pepSanctionsCleared: 'pep_sanctions',
      isPEPClear: 'pep_sanctions',
      isSanctionClear: 'sanctions',
      adverseMediaCleared: 'adverse_media',
      isAdverseMediaClear: 'adverse_media',
      biometricVerified: 'biometric_verification',
      isBiometricVerified: 'biometric_verification',
    };

    const result: object[] = [];
    for (const [flag, name] of Object.entries(flagMap)) {
      if (flag in payload) {
        result.push({
          checkName: name,
          status: this.normalizeStatus(payload[flag] as unknown),
          rawStatus: payload[flag],
          message: null,
          category: null,
        });
      }
    }

    return result;
  }

  normalizeStatus(raw: unknown): string {
    if (raw === true) return 'pass';
    if (raw === false) return 'fail';
    if (raw === null || raw === undefined) return 'not_applicable';
    const s = String(raw).toUpperCase();
    if (['PASS', 'VERIFIED', 'CLEAR', 'PASSED'].includes(s)) return 'pass';
    if (['FAIL', 'FAILED', 'FLAGGED', 'REJECTED'].includes(s)) return 'fail';
    if (['PENDING', 'IN_PROGRESS', 'PROCESSING'].includes(s)) return 'pending';
    if (['NOT_APPLICABLE', 'SKIPPED', 'N/A'].includes(s)) return 'not_applicable';
    return 'pending';
  }

  deriveOverallStatus(checks: object[], riskRating?: string): string {
    const statuses = (checks as Array<{ status: string }>).map((c) => c.status);
    if (statuses.length === 0) return 'processing';
    const hasFail = statuses.includes('fail');
    const allPass = statuses.every((s) => s === 'pass');

    if (riskRating?.toLowerCase() === 'high' && hasFail) return 'fail';
    if (allPass) return 'pass';
    if (hasFail) return 'fail';
    if (statuses.every((s) => s === 'fail')) return 'fail';
    return 'partial';
  }
}
