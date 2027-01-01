-- Existing attempts keep their current start. Record the first pickup on new claims.
ALTER TABLE "runs" ADD COLUMN "first_claimed_at" TIMESTAMP(3);
