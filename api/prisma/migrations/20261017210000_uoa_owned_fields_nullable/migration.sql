-- Additive preparation only: preserve all stable ids, product grants and history.
-- UOA-owned copies are cleared only by the reviewed, scoped authority cutover.
ALTER TABLE "users" ALTER COLUMN "email" DROP NOT NULL;
ALTER TABLE "users" ALTER COLUMN "display_name" DROP NOT NULL;
ALTER TABLE "organizations" ALTER COLUMN "name" DROP NOT NULL;
ALTER TABLE "teams" ALTER COLUMN "name" DROP NOT NULL;
ALTER TABLE "organization_members" ALTER COLUMN "role" DROP NOT NULL;
ALTER TABLE "team_members" ALTER COLUMN "role" DROP NOT NULL;
