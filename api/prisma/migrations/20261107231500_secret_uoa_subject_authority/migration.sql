-- Stable references only. UUID anchors, uniqueness and Infisical namespace paths
-- remain unchanged. Unresolved bound identities stay NULL and must fail closed.
ALTER TABLE "secrets" ADD COLUMN "owner_uoa_subject" TEXT;
ALTER TABLE "secret_grants" ADD COLUMN "principal_uoa_subject" TEXT;

UPDATE "secrets" s SET "owner_uoa_subject" = u."uoa_sub"
FROM "organizations" o, "users" u
WHERE s."organization_id" = o."id"
  AND o."external_org_id" IS NOT NULL AND btrim(o."external_org_id") <> ''
  AND s."scope_type" = 'personal' AND s."scope_id" = u."id"
  AND u."uoa_sub" IS NOT NULL AND btrim(u."uoa_sub") <> '';

UPDATE "secret_grants" g SET "principal_uoa_subject" = u."uoa_sub"
FROM "secrets" s, "organizations" o, "users" u
WHERE g."secret_id" = s."id" AND s."organization_id" = o."id"
  AND o."external_org_id" IS NOT NULL AND btrim(o."external_org_id") <> ''
  AND g."principal_type" = 'user' AND g."principal_id" = u."id"
  AND u."uoa_sub" IS NOT NULL AND btrim(u."uoa_sub") <> '';

ALTER TABLE "secrets" ADD CONSTRAINT "secret_owner_uoa_subject_scope"
  CHECK ("owner_uoa_subject" IS NULL OR
    ("scope_type" = 'personal' AND btrim("owner_uoa_subject") <> ''));
ALTER TABLE "secret_grants" ADD CONSTRAINT "secret_grant_uoa_subject_principal"
  CHECK ("principal_uoa_subject" IS NULL OR
    ("principal_type" = 'user' AND btrim("principal_uoa_subject") <> ''));

CREATE INDEX "secrets_organization_id_owner_uoa_subject_idx" ON "secrets"("organization_id", "owner_uoa_subject");
CREATE INDEX "secret_grants_principal_uoa_subject_idx" ON "secret_grants"("principal_uoa_subject");
