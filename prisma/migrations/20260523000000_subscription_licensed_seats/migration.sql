-- Per-user billing: plan unit price × licensed seats (e.g. $20 × 5 users).
ALTER TABLE "Subscription" ADD COLUMN IF NOT EXISTS "licensedSeats" INTEGER NOT NULL DEFAULT 1;
