ALTER TABLE "phone_calls"
  ADD COLUMN "dispatch_state" TEXT NOT NULL DEFAULT 'pending';
