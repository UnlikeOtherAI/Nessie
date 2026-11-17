-- Reuse is a separate outcome. The original accepted executor and claim digest
-- remain immutable evidence; this reference never grants access to its target.
ALTER TABLE "executor_pairing_codes"
  ADD COLUMN "reused_at" TIMESTAMP(3),
  ADD COLUMN "retained_executor_id" UUID;

ALTER TABLE "executor_pairing_codes"
  ADD CONSTRAINT "executor_pairing_codes_retained_executor_id_fkey"
  FOREIGN KEY ("retained_executor_id") REFERENCES "executors"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

CREATE INDEX "executor_pairing_codes_retained_executor_id_idx"
  ON "executor_pairing_codes"("retained_executor_id");
