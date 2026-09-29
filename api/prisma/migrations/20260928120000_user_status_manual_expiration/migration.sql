ALTER TABLE "user_statuses"
  ADD COLUMN "clear_after_minutes" INTEGER,
  ADD COLUMN "manual_expires_at" TIMESTAMP(3);

ALTER TABLE "user_statuses"
  ADD CONSTRAINT "user_statuses_clear_after_minutes_positive"
  CHECK ("clear_after_minutes" IS NULL OR "clear_after_minutes" BETWEEN 1 AND 10080);
