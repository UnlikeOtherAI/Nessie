CREATE TYPE "CommsContactAssignmentKind" AS ENUM ('person', 'business');
ALTER TYPE "CommsActivityKind" ADD VALUE 'identity_assigned';

CREATE TABLE "comms_contact_identity_assignments" (
  "id" UUID NOT NULL,
  "identity_id" UUID NOT NULL,
  "authority_id" UUID,
  "kind" "CommsContactAssignmentKind",
  "object_id" TEXT,
  "provider_record_id" TEXT,
  "request_id" UUID NOT NULL,
  "source_contact_id" UUID NOT NULL,
  "result_contact_id" UUID NOT NULL,
  "result_revision" INTEGER NOT NULL,
  "actor_user_id" UUID NOT NULL,
  "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revoked_at" TIMESTAMP(3),
  CONSTRAINT "comms_contact_identity_assignments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "comms_contact_identity_assignments_target_check" CHECK (
    ("kind" IS NULL AND "authority_id" IS NULL AND "object_id" IS NULL AND "provider_record_id" IS NULL)
    OR ("kind" IS NOT NULL AND "authority_id" IS NOT NULL AND "object_id" IS NOT NULL AND "provider_record_id" IS NOT NULL)
  )
);

CREATE UNIQUE INDEX "comms_contact_identity_assignments_request_id_key"
  ON "comms_contact_identity_assignments" ("request_id");
CREATE UNIQUE INDEX "comms_contact_identity_assignments_active"
  ON "comms_contact_identity_assignments" ("identity_id") WHERE "revoked_at" IS NULL;
CREATE INDEX "comms_contact_identity_assignments_authority_target_idx"
  ON "comms_contact_identity_assignments" ("authority_id", "kind", "provider_record_id", "revoked_at");
CREATE INDEX "comms_contact_identity_assignments_identity_history_idx"
  ON "comms_contact_identity_assignments" ("identity_id", "assigned_at");

ALTER TABLE "comms_contact_identity_assignments" ADD CONSTRAINT "comms_contact_identity_assignments_identity_id_fkey"
  FOREIGN KEY ("identity_id") REFERENCES "comms_contact_identities"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "comms_contact_identity_assignments" ADD CONSTRAINT "comms_contact_identity_assignments_authority_id_fkey"
  FOREIGN KEY ("authority_id") REFERENCES "comms_crm_authorities"("id") ON DELETE NO ACTION ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
