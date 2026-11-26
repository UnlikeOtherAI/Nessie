BEGIN;

ALTER TABLE "finance_cash_schedules"
  ADD COLUMN "state" TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "short_month" TEXT NOT NULL DEFAULT 'lastDay',
  ADD COLUMN "time_zone" TEXT NOT NULL DEFAULT 'UTC';

-- Earlier rows recorded no reason when the next date was cleared.
UPDATE "finance_cash_schedules"
SET "state" = CASE WHEN "remaining" = 0 THEN 'completed' ELSE 'ended' END
WHERE "next_on" IS NULL;

ALTER TABLE "finance_cash_schedules"
  ADD CONSTRAINT "finance_cash_schedules_lifecycle_check" CHECK (
    "state" IN ('active', 'paused', 'completed', 'cancelled', 'ended')
    AND ("next_on" IS NOT NULL) = ("state" IN ('active', 'paused'))
    AND ("next_on" IS NULL OR "remaining" IS DISTINCT FROM 0)
    AND "revision" >= 0
    AND "short_month" IN ('lastDay', 'skip')
    AND length("time_zone") BETWEEN 1 AND 100
  );

CREATE TABLE "finance_cash_schedule_skips" (
  "schedule_id" UUID NOT NULL,
  "date" DATE NOT NULL,
  "description" TEXT NOT NULL,
  "amount" DECIMAL(21,3) NOT NULL CHECK ("amount" <> 0),
  CONSTRAINT "finance_cash_schedule_skips_pkey" PRIMARY KEY ("schedule_id", "date"),
  CONSTRAINT "finance_cash_schedule_skips_schedule_id_fkey"
    FOREIGN KEY ("schedule_id") REFERENCES "finance_cash_schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

COMMIT;
