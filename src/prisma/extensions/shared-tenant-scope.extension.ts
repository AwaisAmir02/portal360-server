import { Prisma } from '@prisma/client';
import type { PrismaClient } from '@prisma/client';

/**
 * Models that carry a direct `clientId` column for tenant isolation on the **shared** database.
 * Child models (e.g. Comment → Task) are scoped via FK; omit here.
 * `TenantDeployment` is excluded — routing rows are read via {@link PrismaClientManager.sharedBase} only.
 */
export const TENANT_SCOPED_MODELS = new Set<string>([
  'User',
  'StoredAsset',
  'IntegrationConnection',
  'SyncedExternalRecord',
  'ExternalContactMapping',
  'TeamInvite',
  'Subscription',
  'Usage',
  'CrmLead',
  'CrmContact',
  'CrmCustomFieldDefinition',
  'CrmCustomFieldValue',
  'CommunicationFolder',
  'CommunicationFile',
  'CmsContent',
  'Worksheet',
  'Task',
  'Notification',
  'Feedback',
  'TenantChatMessage',
  'CrmEntityV2',
  'CrmContactV2',
  'CrmOwnershipV2',
  'CrmActivityV2',
  'CrmCustomFieldV2',
  'CrmCustomFieldValueV2',
  'CrmSavedFilterV2',
  'CrmFieldProtectionPolicyV2',
  'CrmFieldRevealAuditV2',
  'PortalCallLog',
  'Reminder',
  'Meeting',
  'WorkflowAutomation',
  'WorkflowAutomationRun',
  'ChecklistTemplate',
  'TaskTemplate',
  'EmailAccount',
  'EmailMessage',
  'EmailThread',
  'EmailTag',
  'SharedMailbox',
  'EmailDraft',
  'EmailTemplate',
  'EmailRule',
]);

function mergeWhere(
  args: Record<string, unknown>,
  clientId: string,
): Record<string, unknown> {
  const w = args.where;
  if (w === undefined || w === null) {
    return { ...args, where: { clientId } };
  }
  if (typeof w === 'object' && !Array.isArray(w) && 'clientId' in w) {
    return args;
  }
  return {
    ...args,
    where: { AND: [w, { clientId }] },
  };
}

function flattenCompoundUniqueWhere(where: unknown): unknown {
  if (where === undefined || where === null || typeof where !== 'object' || Array.isArray(where)) {
    return where;
  }

  const entries = Object.entries(where as Record<string, unknown>);
  if (entries.length !== 1) {
    return where;
  }

  const [key, value] = entries[0];
  if (
    !key.includes('_') ||
    value === undefined ||
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    return where;
  }

  return value;
}

function mergeCreateData(
  data: Record<string, unknown>,
  clientId: string,
): Record<string, unknown> {
  if ('clientId' in data && data.clientId !== undefined) {
    return data;
  }
  return { ...data, clientId };
}

function getModelDelegate(client: PrismaClient, model: string) {
  const key = model.charAt(0).toLowerCase() + model.slice(1);
  return (client as unknown as Record<string, unknown>)[key] as
    | {
        findFirst: (args: unknown) => Promise<unknown>;
        findFirstOrThrow: (args: unknown) => Promise<unknown>;
      }
    | undefined;
}

/**
 * `findUnique` / `findUniqueOrThrow` only accept a unique selector (e.g. `id`).
 * Merging tenant scope with `AND: [{ id }, { clientId }]` is invalid for `findUnique`
 * and throws PrismaClientValidationError (HTTP 400). Use `findFirst` / `findFirstOrThrow` instead.
 *
 * `delegateClient` must be the same base `PrismaClient` this extension is applied to (used for model delegates).
 */
export function createSharedTenantScopeExtension(
  ctx: { getClientId: () => string | undefined },
  delegateClient: PrismaClient,
) {
  return Prisma.defineExtension({
    name: 'shared-tenant-scope',
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const clientId = ctx.getClientId();
          if (!clientId || !TENANT_SCOPED_MODELS.has(model)) {
            return query(args);
          }

          const a = args as Record<string, unknown>;
          const q = query as (input: unknown) => ReturnType<typeof query>;

          switch (operation) {
            case 'findFirst':
            case 'findFirstOrThrow':
            case 'findMany':
            case 'count':
            case 'aggregate':
            case 'groupBy': {
              return q(mergeWhere(a, clientId));
            }
            case 'findUnique':
            case 'findUniqueOrThrow': {
              const normalizedWhere = flattenCompoundUniqueWhere(a.where);
              const merged = mergeWhere({ ...a, where: normalizedWhere }, clientId);
              const delegate = getModelDelegate(delegateClient, model);
              if (!delegate?.findFirst) {
                throw new Error(
                  `shared-tenant-scope: missing Prisma delegate for model "${model}"`,
                );
              }
              if (operation === 'findUnique') {
                return delegate.findFirst(merged);
              }
              return delegate.findFirstOrThrow(merged);
            }
            case 'create': {
              const data = a.data as Record<string, unknown> | undefined;
              if (!data) return query(args);
              return q({ ...a, data: mergeCreateData(data, clientId) });
            }
            case 'createMany': {
              const data = a.data;
              if (Array.isArray(data)) {
                return q({
                  ...a,
                  data: data.map((row) =>
                    mergeCreateData(row as Record<string, unknown>, clientId),
                  ),
                });
              }
              if (data && typeof data === 'object') {
                return q({
                  ...a,
                  data: mergeCreateData(data as Record<string, unknown>, clientId),
                });
              }
              return query(args);
            }
            case 'update': {
              const merged = mergeWhere(a, clientId);
              const data = a.data as Record<string, unknown> | undefined;
              const delegate = getModelDelegate(delegateClient, model);
              if (!delegate?.findFirst) {
                throw new Error(
                  `shared-tenant-scope: missing Prisma delegate for model "${model}"`,
                );
              }
              const existing = await delegate.findFirst({
                where: merged.where,
                select: { id: true },
              });
              if (!existing) {
                throw new Error(`${model} record not found in current tenant`);
              }
              return q({ ...a, data });
            }
            case 'updateMany': {
              const merged = mergeWhere(a, clientId);
              return q(merged);
            }
            case 'upsert': {
              const create = a.create as Record<string, unknown> | undefined;
              const update = a.update as Record<string, unknown> | undefined;
              return q({
                ...a,
                where: a.where,
                create: create
                  ? mergeCreateData(create, clientId)
                  : create,
                update: update ?? {},
              });
            }
            case 'delete': {
              const merged = mergeWhere(a, clientId);
              const delegate = getModelDelegate(delegateClient, model);
              if (!delegate?.findFirst) {
                throw new Error(
                  `shared-tenant-scope: missing Prisma delegate for model "${model}"`,
                );
              }
              const existing = await delegate.findFirst({
                where: merged.where,
                select: { id: true },
              });
              if (!existing) {
                throw new Error(`${model} record not found in current tenant`);
              }
              return q(a);
            }
            case 'deleteMany': {
              return q(mergeWhere(a, clientId));
            }
            default:
              return query(args);
          }
        },
      },
    },
  });
}
