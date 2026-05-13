import { Injectable, Logger } from '@nestjs/common';
import { XMLParser } from 'fast-xml-parser';
import { Prisma } from '@prisma/client';
import { IntegrationTokenService } from '../integration-token.service';
import { IntegrationSyncLogService } from '../integration-sync-log.service';
import { XpmRepository } from './xpm.repository';

const PM_BASE = 'https://api.xero.com/practicemanager/3.1';

export interface XpmGroup {
  id: string;
  name: string;
  type: 'Client' | 'Staff' | 'Job';
}

export interface XpmGroupPayload {
  name: string;
  type: 'Client' | 'Staff' | 'Job';
}

function buildXmlTag(tag: string, value: string | undefined | null): string {
  if (!value) return '';
  return `<${tag}>${String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</${tag}>`;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function asArray<T>(v: T | T[] | undefined | null): T[] {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

@Injectable()
export class XpmGroupsService {
  private readonly logger = new Logger(XpmGroupsService.name);
  private readonly xmlParser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    isArray: (name) => ['Group', 'ClientGroup', 'StaffGroup', 'JobGroup'].includes(name),
  });

  constructor(
    private readonly tokens: IntegrationTokenService,
    private readonly repo: XpmRepository,
    private readonly syncLog: IntegrationSyncLogService,
  ) {}

  // ─── Fetch All Groups (XPM → Portal360) ──────────────────────────────────────

  async fetchAllGroups(clientId: string): Promise<{
    clientGroups: XpmGroup[];
    staffGroups: XpmGroup[];
    jobGroups: XpmGroup[];
  }> {
    const conn = await this.repo.findConnection(clientId);
    if (!conn?.externalOrgId) {
      return { clientGroups: [], staffGroups: [], jobGroups: [] };
    }

    const access = await this.tokens.ensureXpmAccessToken(conn);
    const tenantId = conn.externalOrgId;
    const start = Date.now();

    const specs = [
      { type: 'Client' as const, url: `${PM_BASE}/clientgroup.api/list`, paths: [['ClientGroups', 'Group'], ['Groups', 'ClientGroup']] as [string, string][] },
      { type: 'Staff' as const, url: `${PM_BASE}/staffgroup.api/list`, paths: [['StaffGroups', 'Group'], ['Groups', 'StaffGroup']] as [string, string][] },
      { type: 'Job' as const, url: `${PM_BASE}/jobgroup.api/list`, paths: [['JobGroups', 'Group'], ['Groups', 'JobGroup']] as [string, string][] },
    ];

    const result = { clientGroups: [] as XpmGroup[], staffGroups: [] as XpmGroup[], jobGroups: [] as XpmGroup[] };

    for (const spec of specs) {
      try {
        const xml = await this.fetchXml(access, tenantId, spec.url);
        const parsed = this.xmlParser.parse(xml);
        const root = isRecord(parsed) ? parsed : {};
        const response = isRecord(root.Response) ? root.Response : root;

        let rows: Record<string, unknown>[] = [];
        for (const [container, item] of spec.paths) {
          const c = isRecord(response) ? response[container] : undefined;
          if (!c) continue;
          const bag = isRecord(c) ? c : {};
          const raw = bag[item];
          rows = asArray(raw).filter(isRecord) as Record<string, unknown>[];
          if (rows.length) break;
        }

        const groups: XpmGroup[] = rows.map((row) => ({
          id: String(row['UUID'] ?? row['ID'] ?? row['Id'] ?? ''),
          name: String(row['Name'] ?? ''),
          type: spec.type,
        })).filter((g) => g.id && g.name);

        if (spec.type === 'Client') result.clientGroups = groups;
        else if (spec.type === 'Staff') result.staffGroups = groups;
        else result.jobGroups = groups;

        // Store groups in SyncedExternalRecord for reference
        const rows2 = groups.map((g) => ({
          externalId: g.id,
          payload: g as unknown as Prisma.InputJsonValue,
        }));
        if (rows2.length) {
          await this.repo.upsertSyncedRows(clientId, `${spec.type}Groups`, rows2);
        }

        await this.syncLog.log({
          clientId, provider: 'XPM', syncDirection: 'inbound',
          entityType: `${spec.type}Groups`, operation: 'SYNC',
          status: 'success', triggeredBy: 'cron',
          responsePayload: { count: groups.length },
          durationMs: Date.now() - start,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.warn({ msg: `xpm_groups_fetch_${spec.type.toLowerCase()}_failed`, clientId, error: msg });
        await this.syncLog.log({
          clientId, provider: 'XPM', syncDirection: 'inbound',
          entityType: `${spec.type}Groups`, operation: 'SYNC',
          status: 'error', errorMessage: msg, triggeredBy: 'cron',
          durationMs: Date.now() - start,
        });
      }
    }

    return result;
  }

  // ─── Get Cached Groups ────────────────────────────────────────────────────────

  async getCachedGroups(clientId: string, type: 'Client' | 'Staff' | 'Job') {
    return this.repo.findSyncedPage(clientId, `${type}Groups`, 1, 200);
  }

  // ─── Push Group (Portal360 → XPM) ────────────────────────────────────────────

  async pushGroup(
    clientId: string,
    payload: XpmGroupPayload,
  ): Promise<{ xpmId: string; name: string } | null> {
    const conn = await this.repo.findConnection(clientId);
    if (!conn?.externalOrgId) return null;

    const access = await this.tokens.ensureXpmAccessToken(conn);
    const tenantId = conn.externalOrgId;
    const start = Date.now();

    const endpointMap: Record<XpmGroupPayload['type'], string> = {
      Client: `${PM_BASE}/clientgroup.api/add`,
      Staff: `${PM_BASE}/staffgroup.api/add`,
      Job: `${PM_BASE}/jobgroup.api/add`,
    };

    const xml = [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<Request>',
      '  <Group>',
      buildXmlTag('Name', payload.name),
      '  </Group>',
      '</Request>',
    ].filter(Boolean).join('\n');

    try {
      const responseXml = await this.postXml(access, tenantId, endpointMap[payload.type], xml);
      const xpmId = this.extractId(responseXml);
      if (!xpmId) throw new Error('XPM did not return group ID');

      await this.syncLog.log({
        clientId, provider: 'XPM', syncDirection: 'outbound',
        entityType: `${payload.type}Group`, entityId: xpmId, operation: 'CREATE',
        status: 'success', requestPayload: payload,
        durationMs: Date.now() - start,
      });

      return { xpmId, name: payload.name };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.syncLog.log({
        clientId, provider: 'XPM', syncDirection: 'outbound',
        entityType: `${payload.type}Group`, operation: 'CREATE',
        status: 'error', errorMessage: msg, requestPayload: payload,
        durationMs: Date.now() - start,
      });
      this.logger.warn({ msg: 'xpm_push_group_failed', clientId, type: payload.type, error: msg });
      return null;
    }
  }

  // ─── Update Group ─────────────────────────────────────────────────────────────

  async updateGroup(
    clientId: string,
    xpmGroupId: string,
    payload: XpmGroupPayload,
  ): Promise<boolean> {
    const conn = await this.repo.findConnection(clientId);
    if (!conn?.externalOrgId) return false;

    const access = await this.tokens.ensureXpmAccessToken(conn);
    const tenantId = conn.externalOrgId;
    const start = Date.now();

    const endpointMap: Record<XpmGroupPayload['type'], string> = {
      Client: `${PM_BASE}/clientgroup.api/update`,
      Staff: `${PM_BASE}/staffgroup.api/update`,
      Job: `${PM_BASE}/jobgroup.api/update`,
    };

    const xml = [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<Request>',
      '  <Group>',
      buildXmlTag('UUID', xpmGroupId),
      buildXmlTag('Name', payload.name),
      '  </Group>',
      '</Request>',
    ].filter(Boolean).join('\n');

    try {
      await this.postXml(access, tenantId, endpointMap[payload.type], xml);

      await this.syncLog.log({
        clientId, provider: 'XPM', syncDirection: 'outbound',
        entityType: `${payload.type}Group`, entityId: xpmGroupId, operation: 'UPDATE',
        status: 'success', requestPayload: payload,
        durationMs: Date.now() - start,
      });

      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.syncLog.log({
        clientId, provider: 'XPM', syncDirection: 'outbound',
        entityType: `${payload.type}Group`, entityId: xpmGroupId, operation: 'UPDATE',
        status: 'error', errorMessage: msg, requestPayload: payload,
        durationMs: Date.now() - start,
      });
      this.logger.warn({ msg: 'xpm_update_group_failed', clientId, xpmGroupId, error: msg });
      return false;
    }
  }

  // ─── Delete Group ─────────────────────────────────────────────────────────────

  async deleteGroup(
    clientId: string,
    xpmGroupId: string,
    type: XpmGroupPayload['type'],
  ): Promise<boolean> {
    const conn = await this.repo.findConnection(clientId);
    if (!conn?.externalOrgId) return false;

    const access = await this.tokens.ensureXpmAccessToken(conn);
    const tenantId = conn.externalOrgId;
    const start = Date.now();

    const endpointMap: Record<XpmGroupPayload['type'], string> = {
      Client: `${PM_BASE}/clientgroup.api/delete`,
      Staff: `${PM_BASE}/staffgroup.api/delete`,
      Job: `${PM_BASE}/jobgroup.api/delete`,
    };

    const xml = [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<Request>',
      `  <GroupID>${xpmGroupId}</GroupID>`,
      '</Request>',
    ].join('\n');

    try {
      await this.postXml(access, tenantId, endpointMap[type], xml);

      await this.syncLog.log({
        clientId, provider: 'XPM', syncDirection: 'outbound',
        entityType: `${type}Group`, entityId: xpmGroupId, operation: 'DELETE',
        status: 'success', durationMs: Date.now() - start,
      });

      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.syncLog.log({
        clientId, provider: 'XPM', syncDirection: 'outbound',
        entityType: `${type}Group`, entityId: xpmGroupId, operation: 'DELETE',
        status: 'error', errorMessage: msg, durationMs: Date.now() - start,
      });
      this.logger.warn({ msg: 'xpm_delete_group_failed', clientId, xpmGroupId, error: msg });
      return false;
    }
  }

  // ─── HTTP Helpers ─────────────────────────────────────────────────────────────

  private async fetchXml(
    accessToken: string,
    tenantId: string,
    url: string,
  ): Promise<string> {
    let attempt = 0;
    let delayMs = 600;
    for (;;) {
      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/xml',
          'Xero-tenant-id': tenantId,
        },
      });
      const text = await res.text();
      if (res.status === 429 || res.status >= 500) {
        if (attempt >= 3) throw new Error(`XPM HTTP ${res.status}: ${text.slice(0, 200)}`);
        attempt++;
        const retryAfter = Number(res.headers.get('retry-after') ?? 0);
        await new Promise((r) =>
          setTimeout(r, Math.min(15_000, (retryAfter > 0 ? retryAfter * 1000 : delayMs))),
        );
        delayMs = Math.min(12_000, delayMs * 2);
        continue;
      }
      if (!res.ok) throw new Error(`XPM HTTP ${res.status}: ${text.slice(0, 200)}`);
      return text;
    }
  }

  private async postXml(
    accessToken: string,
    tenantId: string,
    url: string,
    body: string,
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
        body,
      });
      const text = await res.text();
      if (res.status === 429 || res.status >= 500) {
        if (attempt >= 3) throw new Error(`XPM HTTP ${res.status}: ${text.slice(0, 200)}`);
        attempt++;
        await new Promise((r) => setTimeout(r, Math.min(15_000, delayMs)));
        delayMs = Math.min(12_000, delayMs * 2);
        continue;
      }
      if (!res.ok) throw new Error(`XPM HTTP ${res.status}: ${text.slice(0, 200)}`);
      return text;
    }
  }

  private extractId(xml: string): string {
    for (const tag of ['UUID', 'ID', 'Id', 'GroupID']) {
      const m = new RegExp(`<${tag}>([^<]+)<\/${tag}>`, 'i').exec(xml);
      if (m?.[1]?.trim()) return m[1].trim();
    }
    return '';
  }
}
