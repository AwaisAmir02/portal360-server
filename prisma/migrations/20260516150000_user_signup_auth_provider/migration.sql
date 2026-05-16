-- Track how the user first signed up (Google / Xero / email) for linked-account messaging.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "signupAuthProvider" TEXT;
