-- Optional JSON for CRM hub (lead column order/labels, task board prefs, etc.)
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "crmHubPreferences" JSONB;
