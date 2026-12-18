-- Ending a guest's access keeps their row and clears the standing it was set up for.
ALTER TABLE "guest_setups" ALTER COLUMN "standing_id" DROP NOT NULL;
