ALTER TABLE "sms_allocations" ADD COLUMN "personal_owner_sub" TEXT;

CREATE INDEX "sms_allocations_personal_owner_sub_idx"
  ON "sms_allocations"("personal_owner_sub") WHERE "personal_owner_sub" IS NOT NULL;
