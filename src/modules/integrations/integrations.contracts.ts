/**
 * Shared API contracts for integrations (DTOs carry validation; this file is stable types).
 */
export type IntegrationOAuthAuthorizeResponse = {
  url: string;
  state: string;
};

export type IntegrationEnqueueSyncResponse = {
  queued: boolean;
  provider: string;
  jobType: string;
  jobId: string;
};
