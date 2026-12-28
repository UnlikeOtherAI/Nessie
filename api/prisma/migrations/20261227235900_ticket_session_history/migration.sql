-- Scoped identifiers for the episode before ticket supervision. No transcript,
-- current status, usage owner, grant, dispatch token or settlement authority.
CREATE TABLE dev_ticket_session_history (
  task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  session_key text NOT NULL CHECK (session_key ~ '^[0-9a-f]{64}$'),
  parent_key text CHECK (parent_key ~ '^[0-9a-f]{64}$' AND parent_key <> session_key),
  writer_id uuid REFERENCES dev_ticket_writers(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('writer', 'import', 'historical', 'child')),
  pr_number integer CHECK (pr_number > 0),
  was_bound boolean NOT NULL DEFAULT false CHECK (NOT was_bound OR role IN ('writer', 'import')),
  recorded_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (task_id, session_key),
  CHECK ((parent_key IS NOT NULL) = (role IN ('child', 'import'))),
  CHECK (role = 'child' OR (writer_id IS NULL) = (role = 'historical'))
);
CREATE INDEX dev_ticket_session_history_writer_idx ON dev_ticket_session_history(writer_id);
