/**
 * HTTP route map for the integrations module (NestJS `@Controller` paths).
 * Runtime is Nest + Express under the hood; global prefix `api` applies (see `main.ts`).
 */
export const integrationsRoutes = {
  base: 'integrations',
  list: '',
  syncedData: 'synced-data',
  disconnect: ':provider',
  enqueueSync: ':provider/sync',
  xero: {
    base: 'integrations/xero',
    authorize: 'authorize',
    callback: 'callback',
  },
  myob: {
    base: 'integrations/myob',
    authorize: 'authorize',
    callback: 'callback',
  },
  quickbooks: {
    base: 'integrations/quickbooks',
    authorize: 'authorize',
  },
  verifymy: {
    base: 'integrations/verifymy',
    status: 'status',
  },
} as const;
