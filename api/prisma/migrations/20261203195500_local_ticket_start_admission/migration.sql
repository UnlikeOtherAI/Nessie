ALTER TABLE "executor_commands"
  ADD COLUMN "ticket_start_delivered" BOOLEAN,
  ADD COLUMN "ticket_review_key" UUID,
  ADD COLUMN "ticket_review_generation" TEXT;
