ALTER TABLE kelpie_jobs DROP CONSTRAINT kelpie_jobs_operation_check;
ALTER TABLE kelpie_jobs ADD CONSTRAINT kelpie_jobs_operation_check
  CHECK (operation IN ('control','tabs','open','navigate','snapshot','click','type','scroll','back','forward','reload','extract'));
ALTER TABLE kelpie_jobs DROP CONSTRAINT kelpie_jobs_tab_pin;
ALTER TABLE kelpie_jobs ADD CONSTRAINT kelpie_jobs_tab_pin
  CHECK (operation IN ('control','tabs','open') OR (tab_id IS NOT NULL AND tab_version IS NOT NULL));
ALTER TABLE kelpie_jobs ADD CONSTRAINT kelpie_jobs_control_tab_pin_pair
  CHECK (operation <> 'control' OR ((tab_id IS NULL) = (tab_version IS NULL)));
CREATE TABLE kelpie_job_images (
  job_id uuid PRIMARY KEY REFERENCES kelpie_jobs(id) ON DELETE CASCADE,
  attachment_id uuid NOT NULL UNIQUE REFERENCES attachments(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  mime_type text NOT NULL,
  byte_length bigint
);
CREATE TABLE tool_image_attachments (
  attachment_id uuid PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  tool_call_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tool_image_attachment_runs (
  attachment_id uuid NOT NULL REFERENCES tool_image_attachments(attachment_id) ON DELETE CASCADE,
  run_id uuid NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  tool_call_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (attachment_id, run_id)
);
CREATE INDEX tool_image_attachment_runs_run_id_tool_call_id_idx
  ON tool_image_attachment_runs(run_id, tool_call_id);
