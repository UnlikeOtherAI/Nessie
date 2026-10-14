-- Contact lists and the sign-ins an import reads through
-- (docs/standards/comms-contact-lists.md).

-- A team's named set of the people in its CRM.
CREATE TABLE "comms_contact_lists" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "created_by_user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comms_contact_lists_pkey" PRIMARY KEY ("id")
);

-- One CRM record in one list: the record id under the team's CRM authority.
CREATE TABLE "comms_contact_list_members" (
    "id" UUID NOT NULL,
    "list_id" UUID NOT NULL,
    "authority_id" UUID NOT NULL,
    "provider_record_id" TEXT NOT NULL,
    "added_by_user_id" UUID,
    "added_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comms_contact_list_members_pkey" PRIMARY KEY ("id")
);

-- One sign-in to another service, kept only while an import reads from it.
CREATE TABLE "comms_import_source_sessions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "state_token" TEXT NOT NULL,
    "redirect_uri" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "failure_code" TEXT,
    "credential_ref" TEXT,
    "account" JSONB,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comms_import_source_sessions_pkey" PRIMARY KEY ("id")
);

-- The list an import puts its people into.
ALTER TABLE "comms_customer_import_batches" ADD COLUMN "contact_list_id" UUID;

CREATE INDEX "comms_contact_lists_organization_id_team_id_created_at_idx" ON "comms_contact_lists"("organization_id", "team_id", "created_at");

-- One list of a name per team, letter case aside. Prisma cannot express an
-- expression index, so the model points here.
CREATE UNIQUE INDEX "comms_contact_lists_team_name_key" ON "comms_contact_lists"("team_id", lower("name"));

CREATE UNIQUE INDEX "comms_contact_list_members_list_id_authority_id_provider_re_key" ON "comms_contact_list_members"("list_id", "authority_id", "provider_record_id");

CREATE INDEX "comms_contact_list_members_list_id_added_at_id_idx" ON "comms_contact_list_members"("list_id", "added_at", "id");

CREATE INDEX "comms_contact_list_members_authority_id_provider_record_id_idx" ON "comms_contact_list_members"("authority_id", "provider_record_id");

CREATE UNIQUE INDEX "comms_import_source_sessions_state_token_key" ON "comms_import_source_sessions"("state_token");

CREATE INDEX "comms_import_source_sessions_organization_id_user_id_idx" ON "comms_import_source_sessions"("organization_id", "user_id");

CREATE INDEX "comms_import_source_sessions_expires_at_idx" ON "comms_import_source_sessions"("expires_at");

ALTER TABLE "comms_contact_lists" ADD CONSTRAINT "comms_contact_lists_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "comms_contact_lists" ADD CONSTRAINT "comms_contact_lists_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "comms_contact_list_members" ADD CONSTRAINT "comms_contact_list_members_list_id_fkey" FOREIGN KEY ("list_id") REFERENCES "comms_contact_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "comms_contact_list_members" ADD CONSTRAINT "comms_contact_list_members_authority_id_fkey" FOREIGN KEY ("authority_id") REFERENCES "comms_crm_authorities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "comms_import_source_sessions" ADD CONSTRAINT "comms_import_source_sessions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "comms_customer_import_batches" ADD CONSTRAINT "comms_customer_import_batches_contact_list_id_fkey" FOREIGN KEY ("contact_list_id") REFERENCES "comms_contact_lists"("id") ON DELETE SET NULL ON UPDATE CASCADE;
