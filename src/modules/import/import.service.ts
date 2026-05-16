import { Injectable, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AzureOpenAiService } from '../../common/services/azure-openai.service';
import { PlanLimitsService } from '../billing/plan-limits.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { ImportResourceType } from './dto/import-csv.dto';
import { parse } from 'csv-parse/sync';
import * as bcrypt from 'bcrypt';

type Mapping = { csvColumn: string; systemField: string };
type Row = Record<string, string>;

const n = (v: string | undefined): string | undefined => v?.trim() || undefined;
// Truncate to safe DB length
const s = (v: string | undefined, max = 255): string | undefined => { const t = v?.trim(); return t ? t.slice(0, max) : undefined; };

// ─── Field definitions for each resource ───────────────────────────────────

const FIELD_DEFS: Record<ImportResourceType, { field: string; label: string; required?: boolean }[]> = {
  [ImportResourceType.CrmEntities]: [
    { field: 'entityName', label: 'Entity / Company Name', required: true },
    { field: 'tradingName', label: 'Trading Name' },
    { field: 'entityType', label: 'Entity Type (COMPANY, INDIVIDUAL, TRUST…)' },
    { field: 'email', label: 'Email' },
    { field: 'phone', label: 'Phone' },
    { field: 'abn', label: 'ABN' },
    { field: 'acn', label: 'ACN' },
    { field: 'tfn', label: 'TFN' },
    { field: 'ausKey', label: 'AUSkey' },
    { field: 'street', label: 'Street Address' },
    { field: 'suburb', label: 'Suburb' },
    { field: 'state', label: 'State' },
    { field: 'postcode', label: 'Postcode' },
    { field: 'country', label: 'Country' },
    { field: 'status', label: 'Status (ACTIVE / INACTIVE)' },
    { field: 'notes', label: 'Notes' },
    { field: 'hourlyRate', label: 'Hourly Rate' },
    { field: 'clientAlert', label: 'Client Alert' },
  ],
  [ImportResourceType.CrmContacts]: [
    { field: 'firstName', label: 'First Name', required: true },
    { field: 'lastName', label: 'Last Name' },
    { field: 'email', label: 'Email' },
    { field: 'phone', label: 'Phone' },
    { field: 'role', label: 'Role (Director, Shareholder…)' },
    { field: 'tfn', label: 'TFN' },
    { field: 'din', label: 'DIN' },
    { field: 'gender', label: 'Gender' },
    { field: 'dateOfBirth', label: 'Date of Birth' },
    { field: 'occupation', label: 'Occupation' },
    { field: 'employerName', label: 'Employer Name' },
    { field: 'residentialStreet', label: 'Residential Street' },
    { field: 'residentialSuburb', label: 'Suburb' },
    { field: 'residentialState', label: 'State' },
    { field: 'residentialPostcode', label: 'Postcode' },
    { field: 'residentialCountry', label: 'Country' },
    { field: 'notes', label: 'Notes' },
    { field: 'entityName', label: 'Entity / Company Name (to link)' },
  ],
  [ImportResourceType.CrmLeads]: [
    { field: 'name', label: 'Lead Name', required: true },
    { field: 'email', label: 'Email' },
    { field: 'phone', label: 'Phone' },
    { field: 'company', label: 'Company' },
    { field: 'status', label: 'Status' },
    { field: 'source', label: 'Source' },
    { field: 'notes', label: 'Notes' },
    { field: 'assignedTo', label: 'Assigned To (email)' },
    { field: 'estimatedValue', label: 'Estimated Value' },
  ],
  [ImportResourceType.Tasks]: [
    { field: 'title', label: 'Task Title', required: true },
    { field: 'description', label: 'Description' },
    { field: 'status', label: 'Status (TODO, IN_PROGRESS, DONE…)' },
    { field: 'priority', label: 'Priority (LOW, MEDIUM, HIGH, URGENT)' },
    { field: 'dueDate', label: 'Due Date' },
    { field: 'assignedTo', label: 'Assigned To (email)' },
    { field: 'estimatedHours', label: 'Estimated Hours' },
    { field: 'clientName', label: 'Client / Entity Name' },
    { field: 'tags', label: 'Tags (comma-separated)' },
  ],
  [ImportResourceType.Team]: [
    { field: 'email', label: 'Email', required: true },
    { field: 'firstName', label: 'First Name' },
    { field: 'lastName', label: 'Last Name' },
    { field: 'role', label: 'Role (USER / CLIENT)' },
    { field: 'phone', label: 'Phone' },
  ],
};

@Injectable()
export class ImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly openai: AzureOpenAiService,
    private readonly planLimits: PlanLimitsService,
  ) {}

  private requireClientId(user: AuthenticatedUser): string {
    if (!user.clientId) {
      throw new BadRequestException('Client scope is required');
    }
    return user.clientId;
  }

  // ─── Field definitions ───────────────────────────────────────────────────

  getFieldDefs(resourceType: ImportResourceType) {
    return FIELD_DEFS[resourceType] ?? [];
  }

  // ─── Parse CSV ────────────────────────────────────────────────────────────

  private detectDelimiter(firstLine: string): string {
    const counts: Record<string, number> = { ',': 0, '\t': 0, ';': 0, '|': 0 };
    for (const ch of firstLine) if (ch in counts) counts[ch]++;
    return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
  }

  parseCsv(csvContent: string): { headers: string[]; rows: Row[] } {
    let text = csvContent;
    if (/^[A-Za-z0-9+/]+=*$/.test(csvContent.trim().replace(/\n/g, ''))) {
      try { text = Buffer.from(csvContent, 'base64').toString('utf-8'); } catch { /* not base64 */ }
    }
    // Remove BOM if present
    text = text.replace(/^﻿/, '');
    const firstLine = text.split('\n')[0] ?? '';
    const delimiter = this.detectDelimiter(firstLine);
    try {
      const records = parse(text, {
        columns: true,
        skip_empty_lines: true,
        trim: true,
        relax_column_count: true,
        delimiter,
      }) as Row[];
      if (!records.length) return { headers: [], rows: [] };
      return { headers: Object.keys(records[0]), rows: records };
    } catch (e: unknown) {
      throw new BadRequestException(`CSV parse error: ${(e as Error).message}`);
    }
  }

  // ─── AI column mapping suggestion ────────────────────────────────────────

  async suggestMappings(
    csvHeaders: string[],
    resourceType: ImportResourceType,
  ): Promise<{ csvColumn: string; systemField: string; confidence: 'high' | 'medium' | 'low' }[]> {
    const fields = FIELD_DEFS[resourceType].map(f => `${f.field} (${f.label})`).join(', ');
    const prompt = `You are a data-mapping assistant for an accounting practice management platform.

CSV columns: ${JSON.stringify(csvHeaders)}
System fields available: ${fields}

Return a JSON array (and ONLY the array, no markdown) where each element is:
{"csvColumn":"<exact csv header>","systemField":"<system field name or empty string if no match>","confidence":"high|medium|low"}

Rules:
- Match by semantic meaning, not just name. E.g. "Full Name" maps to firstName.
- If a CSV column clearly matches, set confidence "high". Partial match = "medium". No match = empty string + "low".
- Every CSV column must appear in the output.`;

    try {
      const raw = await this.openai.chat({
        messages: [{ role: 'user', content: prompt }],
        temperature: 0,
        maxTokens: 600,
      });
      const cleaned = raw.replace(/```json|```/g, '').trim();
      return JSON.parse(cleaned);
    } catch {
      return csvHeaders.map(col => {
        const norm = col.toLowerCase().replace(/[_\s-]/g, '');
        const match = FIELD_DEFS[resourceType].find(f => {
          const fn = f.field.toLowerCase();
          const ln = f.label.toLowerCase().replace(/[^a-z]/g, '');
          return fn === norm || ln.includes(norm) || norm.includes(fn);
        });
        return { csvColumn: col, systemField: match?.field ?? '', confidence: (match ? 'medium' : 'low') as 'medium' | 'low' };
      });
    }
  }

  // ─── Preview ─────────────────────────────────────────────────────────────

  async preview(resourceType: ImportResourceType, csvContent: string) {
    const { headers, rows } = this.parseCsv(csvContent);
    const preview = rows.slice(0, 5);
    const suggestions = await this.suggestMappings(headers, resourceType);
    const fields = FIELD_DEFS[resourceType];
    return { headers, preview, suggestions, fields, totalRows: rows.length };
  }

  // ─── Execute import ───────────────────────────────────────────────────────

  async execute(
    user: AuthenticatedUser,
    resourceType: ImportResourceType,
    csvContent: string,
    mappings: Mapping[],
    entityId?: string,
  ) {
    if (!user.clientId) {
      throw new BadRequestException('No workspace found. Please ensure your account is linked to a workspace.');
    }
    const { rows } = this.parseCsv(csvContent);
    if (!rows.length) throw new BadRequestException('CSV file is empty or has no data rows.');
    const map = Object.fromEntries(mappings.filter(m => m.systemField).map(m => [m.csvColumn, m.systemField]));
    const remap = (row: Row): Record<string, string> => {
      const out: Record<string, string> = {};
      for (const [col, val] of Object.entries(row)) {
        const field = map[col];
        if (field) out[field] = val?.trim() ?? '';
      }
      return out;
    };

    switch (resourceType) {
      case ImportResourceType.CrmEntities:
        return this.importCrmEntities(user, rows.map(remap));
      case ImportResourceType.CrmContacts:
        return this.importCrmContacts(user, rows.map(remap), entityId);
      case ImportResourceType.CrmLeads:
        return this.importCrmLeads(user, rows.map(remap));
      case ImportResourceType.Tasks:
        return this.importTasks(user, rows.map(remap));
      case ImportResourceType.Team:
        return this.importTeam(user, rows.map(remap));
      default:
        throw new BadRequestException('Unsupported resource type');
    }
  }

  // ─── CRM Entities ─────────────────────────────────────────────────────────

  private async importCrmEntities(user: AuthenticatedUser, rows: Record<string, string>[]) {
    const results = { success: 0, skipped: 0, errors: [] as string[] };
    const VALID_TYPES = ['COMPANY','INDIVIDUAL','TRUST','SOLE_TRADER','PARTNERSHIP','SUPERANNUATION_FUND','ASSOCIATION','GOVERNMENT_ENTITY','JOINT_VENTURE'];

    for (const [i, row] of rows.entries()) {
      const entityName = row.entityName?.trim();
      if (!entityName) { results.skipped++; continue; }
      // Guard: if entityName is suspiciously long, the CSV delimiter was wrong
      if (entityName.length > 200) {
        results.errors.push(`Row ${i + 2}: Entity name is too long (${entityName.length} chars) — check your CSV delimiter.`);
        continue;
      }
      try {
        const entityType = VALID_TYPES.includes(row.entityType?.toUpperCase()) ? row.entityType.toUpperCase() : 'COMPANY';
        const data: Record<string, unknown> = {
          clientId: user.clientId!,
          createdById: user.userId,
          entityName: s(entityName, 200),
          entityType,
          tradingName: s(row.tradingName),
          email: s(row.email, 320),
          phone: s(row.phone, 50),
          abn: s(row.abn, 20),
          acn: s(row.acn, 20),
          tfn: s(row.tfn, 20),
          street: s(row.street),
          suburb: s(row.suburb, 100),
          state: s(row.state, 50),
          postcode: s(row.postcode, 20),
          country: s(row.country, 100) ?? 'Australia',
          status: row.status?.toUpperCase() === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
        };
        // Only include migration-added fields when they have a value (avoids column-not-found if migration not yet applied)
        if (n(row.ausKey)) data['ausKey'] = n(row.ausKey);
        if (n(row.notes)) data['notes'] = n(row.notes);
        if (n(row.clientAlert)) data['clientAlert'] = n(row.clientAlert);
        if (n(row.hourlyRate)) data['hourlyRate'] = parseFloat(row.hourlyRate);
        await this.planLimits.assertCanCreateEntity(this.requireClientId(user));
        await this.prisma.crmEntityV2.create({ data: data as any });
        results.success++;
      } catch (e: unknown) {
        results.errors.push(`Row ${i + 2}: ${(e as Error).message?.slice(0, 120)}`);
      }
    }
    return results;
  }

  // ─── CRM Contacts ─────────────────────────────────────────────────────────

  private async importCrmContacts(user: AuthenticatedUser, rows: Record<string, string>[], entityId?: string) {
    const results = { success: 0, skipped: 0, errors: [] as string[] };

    for (const [i, row] of rows.entries()) {
      const firstName = row.firstName?.trim();
      if (!firstName) { results.skipped++; continue; }
      try {
        let resolvedEntityId: string | undefined = entityId;
        if (!resolvedEntityId && row.entityName?.trim()) {
          const found = await this.prisma.crmEntityV2.findFirst({
            where: { clientId: user.clientId!, entityName: { contains: row.entityName.trim(), mode: 'insensitive' } },
            select: { id: true },
          });
          resolvedEntityId = found?.id;
        }
        const contactData: Record<string, unknown> = {
          clientId: user.clientId!,
          createdById: user.userId,
          ...(resolvedEntityId ? { entityId: resolvedEntityId } : {}),
          firstName,
          lastName: row.lastName?.trim() ?? '',
          email: row.email?.trim() ?? '',
          phone: row.phone?.trim() ?? '',
          role: n(row.role),
          tfn: n(row.tfn),
          din: n(row.din),
          gender: n(row.gender),
          dateOfBirth: row.dateOfBirth?.trim() ? new Date(row.dateOfBirth) : undefined,
          occupation: n(row.occupation),
          employerName: n(row.employerName),
          residentialStreet: n(row.residentialStreet),
          residentialSuburb: n(row.residentialSuburb),
          residentialState: n(row.residentialState),
          residentialPostcode: n(row.residentialPostcode),
          residentialCountry: n(row.residentialCountry),
        };
        if (n(row.notes)) contactData['notes'] = n(row.notes);
        await this.planLimits.assertCanCreateContact(this.requireClientId(user));
        await this.prisma.crmContactV2.create({ data: contactData as any });
        results.success++;
      } catch (e: unknown) {
        results.errors.push(`Row ${i + 2}: ${(e as Error).message?.slice(0, 120)}`);
      }
    }
    return results;
  }

  // ─── CRM Leads ────────────────────────────────────────────────────────────

  private async importCrmLeads(user: AuthenticatedUser, rows: Record<string, string>[]) {
    const results = { success: 0, skipped: 0, errors: [] as string[] };

    for (const [i, row] of rows.entries()) {
      const name = row.name?.trim();
      if (!name) { results.skipped++; continue; }
      try {
        let assignedUserId: string | undefined;
        if (row.assignedTo?.trim()) {
          const u = await this.prisma.user.findFirst({
            where: { clientId: user.clientId!, email: { equals: row.assignedTo.trim(), mode: 'insensitive' } },
            select: { id: true },
          });
          assignedUserId = u?.id;
        }
        await this.planLimits.assertCanCreateLead(this.requireClientId(user));
        await this.prisma.crmLead.create({
          data: {
            clientId: user.clientId!,
            title: name,
            email: n(row.email),
            phone: n(row.phone),
            companyName: n(row.company),
            status: (row.status?.toUpperCase() as any) || 'NEW',
            source: n(row.source),
            notes: n(row.notes),
            assignedToUserId: assignedUserId,
            estimatedFee: row.estimatedValue?.trim() ? parseFloat(row.estimatedValue) : undefined,
          },
        });
        results.success++;
      } catch (e: unknown) {
        results.errors.push(`Row ${i + 2}: ${(e as Error).message?.slice(0, 120)}`);
      }
    }
    return results;
  }

  // ─── Tasks ────────────────────────────────────────────────────────────────

  private async importTasks(user: AuthenticatedUser, rows: Record<string, string>[]) {
    const results = { success: 0, skipped: 0, errors: [] as string[] };
    const VALID_STATUS = ['TODO','IN_PROGRESS','IN_REVIEW','BLOCKED','DONE','CANCELLED'];
    const VALID_PRIORITY = ['LOW','MEDIUM','HIGH','URGENT'];

    // Tasks are worksheet-scoped; use the user's first non-deleted worksheet as the import target.
    const worksheet = await this.prisma.worksheet.findFirst({
      where: { clientId: user.clientId!, createdBy: user.userId, isDeleted: false },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    if (!worksheet) {
      return { success: 0, skipped: rows.length, errors: ['No worksheet found. Create a worksheet in the Productivity Centre first.'] };
    }

    for (const [i, row] of rows.entries()) {
      const title = row.title?.trim();
      if (!title) { results.skipped++; continue; }
      try {
        let assigneeId: string | undefined;
        if (row.assignedTo?.trim()) {
          const u = await this.prisma.user.findFirst({
            where: { clientId: user.clientId!, email: { equals: row.assignedTo.trim(), mode: 'insensitive' } },
            select: { id: true },
          });
          assigneeId = u?.id;
        }
        const status = VALID_STATUS.includes(row.status?.toUpperCase()) ? (row.status.toUpperCase() as any) : 'TODO';
        const priority = VALID_PRIORITY.includes(row.priority?.toUpperCase()) ? (row.priority.toUpperCase() as any) : 'MEDIUM';
        await this.planLimits.assertCanCreateTask(this.requireClientId(user));
        const task = await this.prisma.task.create({
          data: {
            clientId: user.clientId!,
            createdBy: user.userId,
            worksheetId: worksheet.id,
            title,
            description: n(row.description),
            status,
            priority,
            dueDate: row.dueDate?.trim() ? new Date(row.dueDate) : undefined,
          },
        });
        if (assigneeId) {
          await this.prisma.taskAssignee.create({ data: { taskId: task.id, userId: assigneeId } });
        }
        results.success++;
      } catch (e: unknown) {
        results.errors.push(`Row ${i + 2}: ${(e as Error).message?.slice(0, 120)}`);
      }
    }
    return results;
  }

  // ─── Team ─────────────────────────────────────────────────────────────────

  private async importTeam(user: AuthenticatedUser, rows: Record<string, string>[]) {
    const results = { success: 0, skipped: 0, errors: [] as string[] };

    for (const [i, row] of rows.entries()) {
      const email = row.email?.trim().toLowerCase();
      if (!email) { results.skipped++; continue; }
      try {
        const existing = await this.prisma.user.findFirst({ where: { clientId: user.clientId!, email } });
        if (existing) { results.skipped++; continue; }
        await this.planLimits.assertCanCreateUser(this.requireClientId(user));
        const tempPw = Math.random().toString(36).slice(-10);
        const passwordHash = await bcrypt.hash(tempPw, 10);
        await this.prisma.user.create({
          data: {
            clientId: user.clientId!,
            email,
            firstName: n(row.firstName),
            lastName: n(row.lastName),
            phone: n(row.phone),
            role: row.role?.toUpperCase() === 'CLIENT' ? 'CLIENT' : 'USER',
            passwordHash,
          },
        });
        results.success++;
      } catch (e: unknown) {
        results.errors.push(`Row ${i + 2}: ${(e as Error).message?.slice(0, 120)}`);
      }
    }
    return results;
  }
}
