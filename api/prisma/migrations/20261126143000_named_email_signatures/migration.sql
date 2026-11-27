CREATE TABLE "named_email_signatures" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "team_id" UUID,
    "name" TEXT NOT NULL,
    "body_markdown" TEXT NOT NULL,
    "design" JSONB,
    "attachment_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "named_email_signatures_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "named_email_signatures_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "named_email_signatures_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "email_signature_choices" (
    "team_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "signature_id" UUID NOT NULL,
    CONSTRAINT "email_signature_choices_pkey" PRIMARY KEY ("team_id", "user_id"),
    CONSTRAINT "email_signature_choices_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "email_signature_choices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "email_signature_choices_signature_id_fkey" FOREIGN KEY ("signature_id") REFERENCES "named_email_signatures"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "named_email_signatures_organization_id_team_id_idx" ON "named_email_signatures"("organization_id", "team_id");
CREATE INDEX "named_email_signatures_team_id_idx" ON "named_email_signatures"("team_id");
CREATE INDEX "email_signature_choices_signature_id_idx" ON "email_signature_choices"("signature_id");
CREATE INDEX "email_signature_choices_user_id_idx" ON "email_signature_choices"("user_id");
