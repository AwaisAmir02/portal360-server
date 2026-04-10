# Xero Phase 1 QA Matrix

## OAuth
- Happy path: `/integrations/xero/authorize` -> consent -> callback success redirect.
- Denied consent: verify `error_code=oauth_access_denied` redirect handling.
- Missing callback params: verify `error_code=missing_code_or_state`.
- Expired/invalid state: verify `error_code=oauth_state_invalid`.

## Connection Health
- `GET /integrations/xero/status` with no connection returns `connected=false`.
- Valid connection returns tenant identifiers + readiness flags.
- Near-expiry token returns warning/degraded health.
- Refresh-token failure surfaces reconnect-required health.

## Sync Resilience
- Simulate transient API errors and verify bounded retries.
- Simulate 429 + `Retry-After` and verify backoff behavior.
- Ensure concurrent sync jobs for same client/provider skip duplicate in-flight run.

## Queue Behavior
- Enqueue `full` and `incremental` sync jobs.
- Verify `resourceScope` and `cursorCheckpoint` pass through in job payload.
- Verify logs include sync duration and completion events.

## Frontend UX
- Marketplace cards: loading, connected, warning, degraded, error.
- Details drawer: tenant, token expiry, readiness and quick actions.
- Search/filter behavior across accounting, communication, planned sections.
- Feature flag off state via `NEXT_PUBLIC_XERO_MARKETPLACE_ENABLED=false`.
