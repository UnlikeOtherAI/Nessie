-- A call whose audio runs through Nessie's server-owned Ledger session (xAI
-- Grok) rather than a Gemini Live credential the client holds. Existing rows
-- are Gemini calls. `media_attached_at` is the one-time claim of the call's
-- audio socket, so a second socket cannot open a second paid session.
ALTER TABLE "voice_sessions" ADD COLUMN "provider" TEXT NOT NULL DEFAULT 'gemini';
ALTER TABLE "voice_sessions" ADD COLUMN "voice" TEXT;
ALTER TABLE "voice_sessions" ADD COLUMN "media_attached_at" TIMESTAMP(3);
