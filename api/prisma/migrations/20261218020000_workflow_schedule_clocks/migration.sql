-- A clock belongs to a binding, not the editor or a worker process.
CREATE TABLE workflow_schedule_clocks (
  binding_id uuid NOT NULL REFERENCES workflow_bindings(id) ON DELETE CASCADE,
  cron text NOT NULL,
  next_at timestamp(3) NOT NULL,
  claim_until timestamp(3),
  PRIMARY KEY (binding_id, cron)
);
CREATE INDEX workflow_schedule_due ON workflow_schedule_clocks(next_at, binding_id);

CREATE TABLE workflow_writer_requests (
  work_unit_id uuid NOT NULL REFERENCES workflow_work_units(id) ON DELETE CASCADE,
  request_key uuid NOT NULL,
  choices jsonb NOT NULL,
  PRIMARY KEY(work_unit_id, request_key)
);

-- One request per role, participant, work unit and review epoch. The selected
-- configuration is frozen before contacting T3. Retrying only observes that key.
CREATE TABLE workflow_review_requests (
  request_key uuid PRIMARY KEY,
  work_unit_id uuid NOT NULL REFERENCES workflow_work_units(id) ON DELETE CASCADE,
  writer_id uuid NOT NULL REFERENCES dev_ticket_writers(id) ON DELETE CASCADE,
  head_sha text NOT NULL,
  policy jsonb NOT NULL,
  selection jsonb
);
