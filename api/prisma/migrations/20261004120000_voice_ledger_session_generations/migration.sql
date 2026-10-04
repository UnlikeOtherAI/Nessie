ALTER TABLE "voice_sessions" ADD COLUMN "ledger_session_ids" TEXT[] NOT NULL DEFAULT '{}';
UPDATE "voice_sessions" SET "ledger_session_ids" = ARRAY["ledger_session_id"];
