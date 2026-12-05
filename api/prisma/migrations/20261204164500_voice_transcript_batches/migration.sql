ALTER TABLE "voice_sessions"
  ADD COLUMN IF NOT EXISTS "last_transcript_batch" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "transcript_complete" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "voice_transcript_batches" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "voice_session_id" UUID NOT NULL,
  "batch_number" INTEGER NOT NULL,
  "lines" JSONB NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "voice_transcript_batches_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "voice_transcript_batches_voice_session_id_batch_number_key"
  ON "voice_transcript_batches"("voice_session_id", "batch_number");

CREATE INDEX IF NOT EXISTS "voice_transcript_batches_voice_session_id_batch_number_idx"
  ON "voice_transcript_batches"("voice_session_id", "batch_number");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'voice_transcript_batches_voice_session_id_fkey'
  ) THEN
    ALTER TABLE "voice_transcript_batches"
      ADD CONSTRAINT "voice_transcript_batches_voice_session_id_fkey"
      FOREIGN KEY ("voice_session_id") REFERENCES "voice_sessions"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
