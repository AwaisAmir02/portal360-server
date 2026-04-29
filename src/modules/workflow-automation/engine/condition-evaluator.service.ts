import { Injectable } from '@nestjs/common';
import { WorkflowTriggerType } from '@prisma/client';

export type ConditionEvalResult = { pass: true } | { pass: false; reason: string };

/**
 * Evaluates `triggerConfig.conditions` for event-driven automations (n8n-style IF branch).
 */
@Injectable()
export class ConditionEvaluatorService {
  evaluateAll(
    triggerConfig: unknown,
    _triggerType: WorkflowTriggerType,
    payload: Record<string, unknown>,
  ): ConditionEvalResult {
    const cfg =
      triggerConfig && typeof triggerConfig === 'object'
        ? (triggerConfig as Record<string, unknown>)
        : {};
    const raw = cfg.conditions;
    if (!Array.isArray(raw) || raw.length === 0) {
      return { pass: true };
    }

    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const c = item as Record<string, unknown>;
      const type = typeof c.type === 'string' ? c.type : '';
      const condCfg =
        c.config && typeof c.config === 'object'
          ? (c.config as Record<string, unknown>)
          : {};
      const label = typeof c.label === 'string' ? c.label : 'Condition';

      if (!this.evaluateOne(type, condCfg, payload)) {
        return { pass: false, reason: label };
      }
    }
    return { pass: true };
  }

  private evaluateOne(
    type: string,
    condCfg: Record<string, unknown>,
    payload: Record<string, unknown>,
  ): boolean {
    switch (type) {
      case 'email_contains_keywords':
        return this.emailContainsKeywords(condCfg, payload);
      case 'task_status_is': {
        const want = this.asUpper(condCfg.status);
        const task = payload.task as Record<string, unknown> | undefined;
        const got = task ? this.asUpper(task.status) : '';
        return Boolean(want && got === want);
      }
      case 'task_priority_is': {
        const want = this.asUpper(condCfg.priority);
        const task = payload.task as Record<string, unknown> | undefined;
        const got = task ? this.asUpper(task.priority) : '';
        return Boolean(want && got === want);
      }
      case 'client_entity_name_contains': {
        const q = this.asTrim(condCfg.contains ?? condCfg.q);
        const client = payload.client as Record<string, unknown> | undefined;
        const name = client
          ? this.asTrim(client.entityName ?? client.name)
          : '';
        return Boolean(q && name.toLowerCase().includes(q.toLowerCase()));
      }
      case 'message_contains_keywords':
        return this.messageContainsKeywords(condCfg, payload);
      case 'email_from_contains': {
        const q = this.asTrim(condCfg.q ?? condCfg.contains);
        const email = (payload.email ?? payload) as Record<string, unknown>;
        const from = this.asTrim(email.fromAddress);
        return Boolean(
          q && from.toLowerCase().includes(q.toLowerCase()),
        );
      }
      case 'email_from_equals': {
        const q = this.asTrim(condCfg.q);
        const email = (payload.email ?? payload) as Record<string, unknown>;
        const from = this.asTrim(email.fromAddress).toLowerCase();
        return Boolean(q && from === q.toLowerCase());
      }
      case 'client_status_is': {
        const want = this.asUpper(condCfg.status);
        const client = payload.client as Record<string, unknown> | undefined;
        const got = client ? this.asUpper(client.status) : '';
        return Boolean(want && got === want);
      }
      case 'worksheet_name_contains': {
        const q = this.asTrim(condCfg.contains ?? condCfg.q);
        const task = payload.task as Record<string, unknown> | undefined;
        const name = task ? this.asTrim(task.worksheetName) : '';
        return Boolean(
          q && name.toLowerCase().includes(q.toLowerCase()),
        );
      }
      case 'email_linked_to_crm': {
        const want = this.asTrim(condCfg.wantLinked);
        const email = (payload.email ?? {}) as Record<string, unknown>;
        const linked = Boolean(email.crmEntityId);
        if (want === 'yes') return linked;
        if (want === 'no') return !linked;
        return true;
      }
      default:
        return true;
    }
  }

  private messageContainsKeywords(
    condCfg: Record<string, unknown>,
    payload: Record<string, unknown>,
  ): boolean {
    const keywords = Array.isArray(condCfg.keywords)
      ? condCfg.keywords.filter(
          (k): k is string => typeof k === 'string' && k.trim().length > 0,
        )
      : [];
    if (!keywords.length) return true;
    const message = (payload.message ?? {}) as Record<string, unknown>;
    const body = this.asTrim(message.body);
    const roomKey = this.asTrim(message.roomKey);
    const hay = `${body} ${roomKey}`.toLowerCase();
    return keywords.some((k) => hay.includes(k.trim().toLowerCase()));
  }

  private emailContainsKeywords(
    condCfg: Record<string, unknown>,
    payload: Record<string, unknown>,
  ): boolean {
    const keywords = Array.isArray(condCfg.keywords)
      ? condCfg.keywords.filter(
          (k): k is string => typeof k === 'string' && k.trim().length > 0,
        )
      : [];
    if (!keywords.length) return true;

    const email = (payload.email ?? payload) as Record<string, unknown>;
    const subject = this.asTrim(email.subject);
    const snippet = this.asTrim(email.snippet);
    const bodyText = this.asTrim(email.bodyText);
    const fromAddress = this.asTrim(email.fromAddress);
    const hay = `${subject} ${snippet} ${bodyText} ${fromAddress}`.toLowerCase();

    return keywords.some((k) => hay.includes(k.trim().toLowerCase()));
  }

  private asTrim(v: unknown): string {
    return typeof v === 'string' ? v.trim() : '';
  }

  private asUpper(v: unknown): string {
    return typeof v === 'string' ? v.trim().toUpperCase() : '';
  }
}
