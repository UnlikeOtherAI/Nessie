-- Preserve physical IDs, keys, controls and admissions. Existing linked hosts
-- acquire only the same organisation/custodian authority they already had.
ALTER TABLE "local_inference_hosts" ADD CONSTRAINT "local_inference_hosts_id_organization_id_custodian_user_id_key"
  UNIQUE ("id", "organization_id", "custodian_user_id");
ALTER TABLE "local_inference_resources" ADD CONSTRAINT "local_inference_resources_id_custodian_user_id_key"
  UNIQUE ("id", "custodian_user_id");
CREATE TABLE "local_inference_resource_enrollments" (
  "host_id" UUID PRIMARY KEY,
  "resource_id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "custodian_user_id" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "local_inference_resource_enrollments_host_authority_key"
    UNIQUE ("host_id", "organization_id", "custodian_user_id"),
  CONSTRAINT "local_inference_resource_enrollments_host_fkey"
    FOREIGN KEY ("host_id", "organization_id", "custodian_user_id")
    REFERENCES "local_inference_hosts"("id", "organization_id", "custodian_user_id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "local_inference_resource_enrollments_resource_fkey"
    FOREIGN KEY ("resource_id", "custodian_user_id")
    REFERENCES "local_inference_resources"("id", "custodian_user_id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "local_inference_resource_enrollments_resource_org_idx"
  ON "local_inference_resource_enrollments"("resource_id", "organization_id");
INSERT INTO "local_inference_resource_enrollments" ("host_id", "resource_id", "organization_id", "custodian_user_id")
SELECT h.id, r.id, h.organization_id, h.custodian_user_id
FROM local_inference_hosts h JOIN local_inference_resources r ON r.id = h.inference_resource_id
WHERE h.role = 'local_weights' AND h.organization_id = r.organization_id
  AND h.custodian_user_id = r.custodian_user_id AND r.inference_source IS NULL;
