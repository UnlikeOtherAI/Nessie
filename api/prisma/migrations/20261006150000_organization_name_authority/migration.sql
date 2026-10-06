-- Maintenance migration: deploy manifest drains the previous API and worker first.
ALTER TABLE "organizations" ALTER COLUMN "name" DROP NOT NULL;
UPDATE "organizations" SET "name" = NULL WHERE "external_org_id" IS NOT NULL;
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_name_authority_check"
CHECK (("external_org_id" IS NOT NULL AND "name" IS NULL)
  OR ("external_org_id" IS NULL AND "name" IS NOT NULL AND length(trim("name")) > 0));
