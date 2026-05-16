import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { IntegrationTokenService } from '../integration-token.service';
import { IntegrationSyncLogService } from '../integration-sync-log.service';
import { IntegrationEntityMappingService } from '../integration-entity-mapping.service';
import { XpmRepository } from './xpm.repository';

const PM_BASE = 'https://api.xero.com/practicemanager/3.1';

export interface XpmClientPayload {
  portalId: string;
  name: string;
  email?: string;
  phone?: string;
  address?: string;
  city?: string;
  country?: string;
  taxNumber?: string;
  groupId?: string;
}

export interface XpmJobPayload {
  portalId: string;
  name: string;
  description?: string;
  clientXpmId?: string;
  managerXpmId?: string;
  partnerXpmId?: string;
  startDate?: string;
  dueDate?: string;
  status?: string;
  budget?: number;
}

export interface XpmStaffPayload {
  portalId: string;
  firstName: string;
  lastName: string;
  email?: string;
  phone?: string;
  isPartner?: boolean;
  isManager?: boolean;
}

export interface XpmTaskPayload {
  portalId: string;
  name: string;
  description?: string;
  chargeableRate?: number;
}

export interface XpmTimesheetPayload {
  portalId: string;
  jobXpmId: string;
  staffXpmId: string;
  taskXpmId?: string;
  date: string;
  units: number;
  description?: string;
}

function buildXmlTag(tag: string, value: string | number | boolean | undefined | null): string {
  if (value == null || value === '') return '';
  return `<${tag}>${String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</${tag}>`;
}

@Injectable()
export class XpmPushService {
  private readonly logger = new Logger(XpmPushService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: IntegrationTokenService,
    private readonly repo: XpmRepository,
    private readonly syncLog: IntegrationSyncLogService,
    private readonly entityMapping: IntegrationEntityMappingService,
  ) {}

  // ─── Client Push ─────────────────────────────────────────────────────────────

  async pushClient(clientId: string, payload: XpmClientPayload): Promise<{ xpmId: string }> {
    const conn = await this.repo.findConnection(clientId);
    if (!conn?.externalOrgId) throw new InternalServerErrorException('XPM is not connected');

    const access = await this.tokens.ensureXpmAccessToken(conn);
    const tenantId = conn.externalOrgId;
    const start = Date.now();

    const existingMapping = await this.entityMapping.findByPortalId(
      clientId, 'XPM', 'Client', payload.portalId,
    );

    try {
      let xpmId: string;
      let operation: 'CREATE' | 'UPDATE';

      if (existingMapping?.externalId) {
        xpmId = existingMapping.externalId;
        operation = 'UPDATE';
        const xml = this.buildClientXml(payload, xpmId);
        await this.postXml(access, tenantId, `${PM_BASE}/client.api/update`, xml);
      } else {
        operation = 'CREATE';
        const xml = this.buildClientXml(payload);
        const responseXml = await this.postXml(access, tenantId, `${PM_BASE}/client.api/add`, xml);
        xpmId = this.extractIdFromResponse(responseXml, ['Client', 'UUID', 'ID', 'Id']);
        if (!xpmId) throw new Error('XPM did not return a client ID');
      }

      await this.entityMapping.upsertMapping({
        clientId, provider: 'XPM',
        portalEntityType: 'Client', portalEntityId: payload.portalId,
        externalEntityType: 'Client', externalId: xpmId,
        syncDirection: 'outbound', syncStatus: 'synced',
      });

      await this.syncLog.log({
        clientId, provider: 'XPM', syncDirection: 'outbound',
        entityType: 'Client', entityId: xpmId, operation,
        status: 'success', triggeredBy: 'manual',
        requestPayload: payload, durationMs: Date.now() - start,
      });

      return { xpmId };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.syncLog.log({
        clientId, provider: 'XPM', syncDirection: 'outbound',
        entityType: 'Client', entityId: payload.portalId, operation: 'CREATE',
        status: 'error', errorMessage: msg, triggeredBy: 'manual',
        requestPayload: payload, durationMs: Date.now() - start,
      });
      await this.entityMapping.markError(clientId, 'XPM', 'Client', payload.portalId, { error: msg });
      this.logger.warn({ msg: 'xpm_push_client_failed', clientId, portalId: payload.portalId, error: msg });
      throw new InternalServerErrorException(`XPM client push failed: ${msg}`);
    }
  }

  // ─── Job Push ─────────────────────────────────────────────────────────────────

  async pushJob(clientId: string, payload: XpmJobPayload): Promise<{ xpmId: string }> {
    const conn = await this.repo.findConnection(clientId);
    if (!conn?.externalOrgId) throw new InternalServerErrorException('XPM is not connected');

    const access = await this.tokens.ensureXpmAccessToken(conn);
    const tenantId = conn.externalOrgId;
    const start = Date.now();

    const existingMapping = await this.entityMapping.findByPortalId(
      clientId, 'XPM', 'Task', payload.portalId,
    );

    try {
      let xpmId: string;
      let operation: 'CREATE' | 'UPDATE';

      if (existingMapping?.externalId) {
        xpmId = existingMapping.externalId;
        operation = 'UPDATE';
        const xml = this.buildJobXml(payload, xpmId);
        await this.postXml(access, tenantId, `${PM_BASE}/job.api/update`, xml);
      } else {
        operation = 'CREATE';
        const xml = this.buildJobXml(payload);
        const responseXml = await this.postXml(access, tenantId, `${PM_BASE}/job.api/add`, xml);
        xpmId = this.extractIdFromResponse(responseXml, ['Job', 'UUID', 'ID', 'Id']);
        if (!xpmId) throw new Error('XPM did not return a job ID');
      }

      await this.entityMapping.upsertMapping({
        clientId, provider: 'XPM',
        portalEntityType: 'Task', portalEntityId: payload.portalId,
        externalEntityType: 'Job', externalId: xpmId,
        syncDirection: 'outbound', syncStatus: 'synced',
      });

      await this.syncLog.log({
        clientId, provider: 'XPM', syncDirection: 'outbound',
        entityType: 'Job', entityId: xpmId, operation,
        status: 'success', triggeredBy: 'manual',
        requestPayload: payload, durationMs: Date.now() - start,
      });

      return { xpmId };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.syncLog.log({
        clientId, provider: 'XPM', syncDirection: 'outbound',
        entityType: 'Job', entityId: payload.portalId, operation: 'CREATE',
        status: 'error', errorMessage: msg, triggeredBy: 'manual',
        requestPayload: payload, durationMs: Date.now() - start,
      });
      await this.entityMapping.markError(clientId, 'XPM', 'Task', payload.portalId, { error: msg });
      this.logger.warn({ msg: 'xpm_push_job_failed', clientId, portalId: payload.portalId, error: msg });
      throw new InternalServerErrorException(`XPM job push failed: ${msg}`);
    }
  }

  // ─── Staff Push ───────────────────────────────────────────────────────────────

  async pushStaff(clientId: string, payload: XpmStaffPayload): Promise<{ xpmId: string }> {
    const conn = await this.repo.findConnection(clientId);
    if (!conn?.externalOrgId) throw new InternalServerErrorException('XPM is not connected');

    const access = await this.tokens.ensureXpmAccessToken(conn);
    const tenantId = conn.externalOrgId;
    const start = Date.now();

    const existingMapping = await this.entityMapping.findByPortalId(
      clientId, 'XPM', 'Staff', payload.portalId,
    );

    try {
      let xpmId: string;
      let operation: 'CREATE' | 'UPDATE';

      if (existingMapping?.externalId) {
        xpmId = existingMapping.externalId;
        operation = 'UPDATE';
        const xml = this.buildStaffXml(payload, xpmId);
        await this.postXml(access, tenantId, `${PM_BASE}/staff.api/update`, xml);
      } else {
        operation = 'CREATE';
        const xml = this.buildStaffXml(payload);
        const responseXml = await this.postXml(access, tenantId, `${PM_BASE}/staff.api/add`, xml);
        xpmId = this.extractIdFromResponse(responseXml, ['Staff', 'UUID', 'ID', 'Id']);
        if (!xpmId) throw new Error('XPM did not return a staff ID');
      }

      await this.entityMapping.upsertMapping({
        clientId, provider: 'XPM',
        portalEntityType: 'Staff', portalEntityId: payload.portalId,
        externalEntityType: 'Staff', externalId: xpmId,
        syncDirection: 'outbound', syncStatus: 'synced',
      });

      await this.syncLog.log({
        clientId, provider: 'XPM', syncDirection: 'outbound',
        entityType: 'Staff', entityId: xpmId, operation,
        status: 'success', triggeredBy: 'manual',
        requestPayload: payload, durationMs: Date.now() - start,
      });

      return { xpmId };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.syncLog.log({
        clientId, provider: 'XPM', syncDirection: 'outbound',
        entityType: 'Staff', entityId: payload.portalId, operation: 'CREATE',
        status: 'error', errorMessage: msg, triggeredBy: 'manual',
        requestPayload: payload, durationMs: Date.now() - start,
      });
      await this.entityMapping.markError(clientId, 'XPM', 'Staff', payload.portalId, { error: msg });
      this.logger.warn({ msg: 'xpm_push_staff_failed', clientId, portalId: payload.portalId, error: msg });
      throw new InternalServerErrorException(`XPM staff push failed: ${msg}`);
    }
  }

  // ─── Task Push ────────────────────────────────────────────────────────────────

  async pushTask(clientId: string, payload: XpmTaskPayload): Promise<{ xpmId: string }> {
    const conn = await this.repo.findConnection(clientId);
    if (!conn?.externalOrgId) throw new InternalServerErrorException('XPM is not connected');

    const access = await this.tokens.ensureXpmAccessToken(conn);
    const tenantId = conn.externalOrgId;
    const start = Date.now();

    const existingMapping = await this.entityMapping.findByPortalId(
      clientId, 'XPM', 'TaskType', payload.portalId,
    );

    try {
      let xpmId: string;
      let operation: 'CREATE' | 'UPDATE';

      if (existingMapping?.externalId) {
        xpmId = existingMapping.externalId;
        operation = 'UPDATE';
        const xml = this.buildTaskXml(payload, xpmId);
        await this.postXml(access, tenantId, `${PM_BASE}/task.api/update`, xml);
      } else {
        operation = 'CREATE';
        const xml = this.buildTaskXml(payload);
        const responseXml = await this.postXml(access, tenantId, `${PM_BASE}/task.api/add`, xml);
        xpmId = this.extractIdFromResponse(responseXml, ['Task', 'UUID', 'ID', 'Id']);
        if (!xpmId) throw new Error('XPM did not return a task ID');
      }

      await this.entityMapping.upsertMapping({
        clientId, provider: 'XPM',
        portalEntityType: 'TaskType', portalEntityId: payload.portalId,
        externalEntityType: 'Task', externalId: xpmId,
        syncDirection: 'outbound', syncStatus: 'synced',
      });

      await this.syncLog.log({
        clientId, provider: 'XPM', syncDirection: 'outbound',
        entityType: 'Task', entityId: xpmId, operation,
        status: 'success', triggeredBy: 'manual',
        requestPayload: payload, durationMs: Date.now() - start,
      });

      return { xpmId };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.syncLog.log({
        clientId, provider: 'XPM', syncDirection: 'outbound',
        entityType: 'Task', entityId: payload.portalId, operation: 'CREATE',
        status: 'error', errorMessage: msg, triggeredBy: 'manual',
        requestPayload: payload, durationMs: Date.now() - start,
      });
      await this.entityMapping.markError(clientId, 'XPM', 'TaskType', payload.portalId, { error: msg });
      this.logger.warn({ msg: 'xpm_push_task_failed', clientId, portalId: payload.portalId, error: msg });
      throw new InternalServerErrorException(`XPM task push failed: ${msg}`);
    }
  }

  // ─── Timesheet Push ──────────────────────────────────────────────────────────

  async pushTimesheet(clientId: string, payload: XpmTimesheetPayload): Promise<{ xpmId: string }> {
    const conn = await this.repo.findConnection(clientId);
    if (!conn?.externalOrgId) throw new InternalServerErrorException('XPM is not connected');

    const access = await this.tokens.ensureXpmAccessToken(conn);
    const tenantId = conn.externalOrgId;
    const start = Date.now();

    try {
      const xml = this.buildTimesheetXml(payload);
      const responseXml = await this.postXml(access, tenantId, `${PM_BASE}/time.api/add`, xml);
      const xpmId = this.extractIdFromResponse(responseXml, ['Time', 'UUID', 'ID', 'Id']);

      if (!xpmId) throw new Error('XPM did not return a timesheet ID');

      await this.entityMapping.upsertMapping({
        clientId, provider: 'XPM',
        portalEntityType: 'Timesheet', portalEntityId: payload.portalId,
        externalEntityType: 'Time', externalId: xpmId,
        syncDirection: 'outbound', syncStatus: 'synced',
      });

      await this.syncLog.log({
        clientId, provider: 'XPM', syncDirection: 'outbound',
        entityType: 'Time', entityId: xpmId, operation: 'CREATE',
        status: 'success', triggeredBy: 'manual',
        requestPayload: payload, durationMs: Date.now() - start,
      });

      return { xpmId };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.syncLog.log({
        clientId, provider: 'XPM', syncDirection: 'outbound',
        entityType: 'Time', entityId: payload.portalId, operation: 'CREATE',
        status: 'error', errorMessage: msg, triggeredBy: 'manual',
        requestPayload: payload, durationMs: Date.now() - start,
      });
      await this.entityMapping.markError(clientId, 'XPM', 'Timesheet', payload.portalId, { error: msg });
      this.logger.warn({ msg: 'xpm_push_timesheet_failed', clientId, portalId: payload.portalId, error: msg });
      throw new InternalServerErrorException(`XPM timesheet push failed: ${msg}`);
    }
  }

  // ─── XML Builders ─────────────────────────────────────────────────────────────

  private buildClientXml(payload: XpmClientPayload, existingId?: string): string {
    return [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<Request>',
      '  <Client>',
      existingId ? buildXmlTag('UUID', existingId) : '',
      buildXmlTag('Name', payload.name),
      buildXmlTag('Email', payload.email),
      buildXmlTag('Phone', payload.phone),
      buildXmlTag('Address', payload.address),
      buildXmlTag('City', payload.city),
      buildXmlTag('Country', payload.country),
      buildXmlTag('TaxNumber', payload.taxNumber),
      payload.groupId ? buildXmlTag('GroupID', payload.groupId) : '',
      '  </Client>',
      '</Request>',
    ].filter(Boolean).join('\n');
  }

  private buildJobXml(payload: XpmJobPayload, existingId?: string): string {
    return [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<Request>',
      '  <Job>',
      existingId ? buildXmlTag('UUID', existingId) : '',
      buildXmlTag('Name', payload.name),
      buildXmlTag('Description', payload.description),
      payload.clientXpmId ? buildXmlTag('ClientID', payload.clientXpmId) : '',
      payload.managerXpmId ? buildXmlTag('ManagerID', payload.managerXpmId) : '',
      payload.partnerXpmId ? buildXmlTag('PartnerID', payload.partnerXpmId) : '',
      buildXmlTag('StartDate', payload.startDate),
      buildXmlTag('DueDate', payload.dueDate),
      buildXmlTag('Status', payload.status ?? 'In Progress'),
      payload.budget != null ? buildXmlTag('Budget', payload.budget) : '',
      '  </Job>',
      '</Request>',
    ].filter(Boolean).join('\n');
  }

  private buildStaffXml(payload: XpmStaffPayload, existingId?: string): string {
    return [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<Request>',
      '  <Staff>',
      existingId ? buildXmlTag('UUID', existingId) : '',
      buildXmlTag('FirstName', payload.firstName),
      buildXmlTag('LastName', payload.lastName),
      buildXmlTag('Email', payload.email),
      buildXmlTag('Phone', payload.phone),
      buildXmlTag('IsPartner', payload.isPartner ? 'true' : 'false'),
      buildXmlTag('IsManager', payload.isManager ? 'true' : 'false'),
      '  </Staff>',
      '</Request>',
    ].filter(Boolean).join('\n');
  }

  private buildTaskXml(payload: XpmTaskPayload, existingId?: string): string {
    return [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<Request>',
      '  <Task>',
      existingId ? buildXmlTag('UUID', existingId) : '',
      buildXmlTag('Name', payload.name),
      buildXmlTag('Description', payload.description),
      payload.chargeableRate != null ? buildXmlTag('ChargeableRate', payload.chargeableRate) : '',
      '  </Task>',
      '</Request>',
    ].filter(Boolean).join('\n');
  }

  private buildTimesheetXml(payload: XpmTimesheetPayload): string {
    return [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<Request>',
      '  <Time>',
      buildXmlTag('JobID', payload.jobXpmId),
      buildXmlTag('StaffID', payload.staffXpmId),
      payload.taskXpmId ? buildXmlTag('TaskID', payload.taskXpmId) : '',
      buildXmlTag('Date', payload.date),
      buildXmlTag('Units', payload.units),
      buildXmlTag('Description', payload.description),
      '  </Time>',
      '</Request>',
    ].filter(Boolean).join('\n');
  }

  // ─── Bulk Push ────────────────────────────────────────────────────────────────

  async bulkPushClients(clientId: string): Promise<{ pushed: number; failed: number; errors: string[] }> {
    const leads = await this.prisma.crmLead.findMany({
      where: { clientId },
      select: { id: true, title: true, firstName: true, lastName: true, email: true, phone: true, companyName: true },
    });
    let pushed = 0;
    let failed = 0;
    const errors: string[] = [];
    for (const lead of leads) {
      const name =
        lead.companyName?.trim() ||
        `${lead.firstName ?? ''} ${lead.lastName ?? ''}`.trim() ||
        lead.title;
      if (!name) { failed++; continue; }
      try {
        await this.pushClient(clientId, { portalId: lead.id, name, email: lead.email ?? undefined, phone: lead.phone ?? undefined });
        pushed++;
      } catch {
        failed++;
        errors.push(`lead:${lead.id}`);
      }
    }
    return { pushed, failed, errors };
  }

  async bulkPushStaff(clientId: string): Promise<{ pushed: number; failed: number; errors: string[] }> {
    const users = await this.prisma.user.findMany({
      where: { clientId, isActive: true },
      select: { id: true, firstName: true, lastName: true, email: true, phone: true },
    });
    let pushed = 0;
    let failed = 0;
    const errors: string[] = [];
    for (const user of users) {
      const firstName = user.firstName?.trim();
      const lastName = user.lastName?.trim();
      if (!firstName || !lastName) { failed++; continue; }
      try {
        await this.pushStaff(clientId, { portalId: user.id, firstName, lastName, email: user.email ?? undefined, phone: user.phone ?? undefined });
        pushed++;
      } catch {
        failed++;
        errors.push(`user:${user.id}`);
      }
    }
    return { pushed, failed, errors };
  }

  // ─── HTTP Helpers ─────────────────────────────────────────────────────────────

  private async postXml(
    accessToken: string,
    tenantId: string,
    url: string,
    xml: string,
  ): Promise<string> {
    let attempt = 0;
    let delayMs = 600;
    for (;;) {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/xml',
          Accept: 'application/xml',
          'Xero-tenant-id': tenantId,
        },
        body: xml,
      });
      const text = await res.text();

      if (res.status === 429 || res.status >= 500) {
        if (attempt >= 3) {
          throw new Error(`XPM HTTP ${res.status}: ${text.slice(0, 300)}`);
        }
        attempt++;
        const retryAfter = Number(res.headers.get('retry-after') ?? 0);
        const wait = retryAfter > 0 ? retryAfter * 1000 : delayMs;
        await new Promise((r) => setTimeout(r, Math.min(15_000, wait)));
        delayMs = Math.min(12_000, delayMs * 2);
        continue;
      }
      if (!res.ok) {
        throw new Error(`XPM HTTP ${res.status}: ${text.slice(0, 300)}`);
      }
      return text;
    }
  }

  /**
   * Extracts an ID from XPM XML response.
   * Tries each path key in order: first match wins.
   */
  private extractIdFromResponse(xml: string, paths: string[]): string {
    for (const path of paths) {
      const match = new RegExp(`<${path}>([^<]+)<\/${path}>`, 'i').exec(xml);
      if (match?.[1]?.trim()) return match[1].trim();
    }
    return '';
  }
}
