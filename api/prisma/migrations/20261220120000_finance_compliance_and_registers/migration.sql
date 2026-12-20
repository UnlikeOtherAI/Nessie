-- Compliance obligations, adjustable reminders, and same-day national register monitoring per finance entity.

CREATE TABLE "finance_compliance_obligations" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "entity_id" UUID NOT NULL,
  "obligation_code" VARCHAR(80) NOT NULL,
  "period_key" VARCHAR(40) NOT NULL DEFAULT 'general',
  "title" VARCHAR(160) NOT NULL,
  "category" VARCHAR(32) NOT NULL DEFAULT 'other',
  "export_format" VARCHAR(24) NOT NULL DEFAULT 'portal',
  "export_dialect" VARCHAR(160),
  "authority" VARCHAR(120) NOT NULL,
  "cadence" VARCHAR(24) NOT NULL DEFAULT 'annual',
  "period_start" VARCHAR(10),
  "period_end" VARCHAR(10),
  "statutory_due_date" VARCHAR(10) NOT NULL,
  "due_date" VARCHAR(10) NOT NULL,
  "adjusted_by" VARCHAR(24),
  "adjustment_reason" VARCHAR(400),
  "reminder_days_before" JSONB NOT NULL DEFAULT '[30,14,7,3,1]'::jsonb,
  "next_reminder_at" TIMESTAMPTZ(3),
  "last_reminded_at" TIMESTAMPTZ(3),
  "status" VARCHAR(24) NOT NULL DEFAULT 'upcoming',
  "submitted_at" TIMESTAMPTZ(3),
  "submission_reference" VARCHAR(160),
  "notes" TEXT,
  "source" VARCHAR(24) NOT NULL DEFAULT 'statutory_seed',
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "finance_compliance_obligations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "finance_compliance_obligations_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "finance_compliance_obligations_team_id_fkey"
    FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "finance_compliance_obligations_entity_id_fkey"
    FOREIGN KEY ("entity_id") REFERENCES "finance_entities"("id") ON DELETE CASCADE ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX "finance_compliance_obligations_entity_id_obligation_code_pe_key"
  ON "finance_compliance_obligations"("entity_id", "obligation_code", "period_key");
CREATE INDEX "finance_compliance_obligations_organization_id_team_id_due__idx"
  ON "finance_compliance_obligations"("organization_id", "team_id", "due_date");
CREATE INDEX "finance_compliance_obligations_entity_id_status_due_date_idx"
  ON "finance_compliance_obligations"("entity_id", "status", "due_date");

CREATE TABLE "finance_register_monitors" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "entity_id" UUID NOT NULL,
  "register_code" VARCHAR(80) NOT NULL,
  "register_name" VARCHAR(160) NOT NULL,
  "country_code" VARCHAR(2) NOT NULL,
  "external_company_id" VARCHAR(80) NOT NULL,
  "monitor_mode" VARCHAR(24) NOT NULL DEFAULT 'manual_portal',
  "portal_url" VARCHAR(500) NOT NULL,
  "poll_interval_hours" INTEGER NOT NULL DEFAULT 6,
  "last_checked_at" TIMESTAMPTZ(3),
  "last_changed_at" TIMESTAMPTZ(3),
  "last_status" VARCHAR(24) NOT NULL DEFAULT 'pending',
  "last_error" VARCHAR(500),
  "last_snapshot_json" JSONB,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "finance_register_monitors_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "finance_register_monitors_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "finance_register_monitors_team_id_fkey"
    FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "finance_register_monitors_entity_id_fkey"
    FOREIGN KEY ("entity_id") REFERENCES "finance_entities"("id") ON DELETE CASCADE ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX "finance_register_monitors_entity_id_register_code_key"
  ON "finance_register_monitors"("entity_id", "register_code");
CREATE INDEX "finance_register_monitors_organization_id_team_id_enabled_idx"
  ON "finance_register_monitors"("organization_id", "team_id", "enabled");
CREATE INDEX "finance_register_monitors_enabled_monitor_mode_last_checked_idx"
  ON "finance_register_monitors"("enabled", "monitor_mode", "last_checked_at");

CREATE TABLE "finance_register_change_events" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "team_id" UUID NOT NULL,
  "entity_id" UUID NOT NULL,
  "monitor_id" UUID NOT NULL,
  "register_code" VARCHAR(80) NOT NULL,
  "detected_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "published_date" VARCHAR(10),
  "change_type" VARCHAR(32) NOT NULL,
  "summary" VARCHAR(400) NOT NULL,
  "diff_json" JSONB NOT NULL,
  "applied_to_entity" BOOLEAN NOT NULL DEFAULT false,
  "acknowledged_at" TIMESTAMPTZ(3),
  CONSTRAINT "finance_register_change_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "finance_register_change_events_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "finance_register_change_events_team_id_fkey"
    FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "finance_register_change_events_entity_id_fkey"
    FOREIGN KEY ("entity_id") REFERENCES "finance_entities"("id") ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT "finance_register_change_events_monitor_id_fkey"
    FOREIGN KEY ("monitor_id") REFERENCES "finance_register_monitors"("id") ON DELETE CASCADE ON UPDATE RESTRICT
);

CREATE INDEX "finance_register_change_events_organization_id_team_id_dete_idx"
  ON "finance_register_change_events"("organization_id", "team_id", "detected_at");
CREATE INDEX "finance_register_change_events_entity_id_acknowledged_at_idx"
  ON "finance_register_change_events"("entity_id", "acknowledged_at");
