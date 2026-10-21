ALTER TABLE "phone_calls"
  ADD COLUMN "duration_seconds" INTEGER,
  ADD COLUMN "consumed_credits" DECIMAL(30,6);

ALTER TABLE "phone_call_events"
  ADD COLUMN "duration_seconds" INTEGER;

ALTER TABLE "phone_call_transfers"
  ADD COLUMN "duration_seconds" INTEGER,
  ADD COLUMN "consumed_credits" DECIMAL(30,6);

ALTER TABLE "phone_calls"
  ADD CONSTRAINT "phone_calls_duration_seconds_nonnegative" CHECK ("duration_seconds" IS NULL OR "duration_seconds" >= 0),
  ADD CONSTRAINT "phone_calls_consumed_credits_nonnegative" CHECK ("consumed_credits" IS NULL OR "consumed_credits" >= 0);

ALTER TABLE "phone_call_events"
  ADD CONSTRAINT "phone_call_events_duration_seconds_nonnegative" CHECK ("duration_seconds" IS NULL OR "duration_seconds" >= 0);

ALTER TABLE "phone_call_transfers"
  ADD CONSTRAINT "phone_call_transfers_duration_seconds_nonnegative" CHECK ("duration_seconds" IS NULL OR "duration_seconds" >= 0),
  ADD CONSTRAINT "phone_call_transfers_consumed_credits_nonnegative" CHECK ("consumed_credits" IS NULL OR "consumed_credits" >= 0);
