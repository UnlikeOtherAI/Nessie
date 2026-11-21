-- Classifier bookkeeping contains references only. Message contents stay in communications.
CREATE TABLE sales_classification_sources (
  relationship_id uuid PRIMARY KEY REFERENCES sales_relationships ON DELETE CASCADE,
  generation integer NOT NULL,
  message_id uuid NOT NULL REFERENCES comms_messages ON DELETE CASCADE
);

-- The intake trigger runs after sales_message_arrived (PostgreSQL orders triggers
-- by name). Its generation already includes the transport's admission decision.
CREATE FUNCTION sales_classification_note_inbound() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO sales_classification_sources (relationship_id, generation, message_id)
  SELECT r.id, r.generation, NEW.id FROM comms_streams s
    JOIN sales_relationships r ON r.id = s.sales_relationship_id
    JOIN comms_endpoints e ON e.id = s.endpoint_id AND e.team_id = r.team_id
    WHERE s.id = NEW.stream_id AND e.id = r.endpoint_id AND NOT s.mail_automation_excluded
      AND lower(trim(s.customer_address)) = r.address
      AND NEW.sales_participant = r.address
  ON CONFLICT (relationship_id) DO UPDATE SET
    generation = excluded.generation,
    message_id = CASE WHEN EXISTS (SELECT 1 FROM comms_messages previous
      WHERE previous.id = sales_classification_sources.message_id AND
        coalesce(previous.sales_transport_at, previous.occurred_at) > coalesce(NEW.sales_transport_at, NEW.occurred_at))
      THEN sales_classification_sources.message_id ELSE excluded.message_id END
  WHERE sales_classification_sources.generation < excluded.generation
    AND (sales_classification_sources.generation = excluded.generation - 1 OR NOT EXISTS (
      SELECT 1 FROM comms_messages previous WHERE previous.id = sales_classification_sources.message_id AND
        coalesce(previous.sales_transport_at, previous.occurred_at) > coalesce(NEW.sales_transport_at, NEW.occurred_at)));
  RETURN NULL;
END $$;
CREATE TRIGGER zz_sales_classification_source AFTER INSERT ON comms_messages FOR EACH ROW
  WHEN (NEW.kind = 'inbound' AND NEW.sales_inbound_kind = 'customer'
    AND NEW.provider_message_id IS NOT NULL AND NEW.imported_at IS NULL
    AND NEW.no_reply_needed_at IS NULL AND NEW.provider_deleted_at IS NULL)
  EXECUTE FUNCTION sales_classification_note_inbound();

-- Settings advances the generation of every assignment in its transaction.
-- Carry the exact pending receipt through that revision fence only. Manual
-- corrections clear evaluate_after; identity and transport transactions have
-- no rules-change marker and cannot inherit old evidence.
CREATE FUNCTION sales_classification_rules_changing() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('nessie.sales_rules_changing', NEW.id::text, true);
  RETURN NULL;
END $$;
CREATE TRIGGER sales_classification_rules_changing AFTER UPDATE OF sales_rules_version ON teams
  FOR EACH ROW WHEN (OLD.sales_rules_version IS DISTINCT FROM NEW.sales_rules_version)
  EXECUTE FUNCTION sales_classification_rules_changing();
CREATE FUNCTION sales_classification_carry_pending() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE sales_classification_sources SET generation = NEW.generation
    WHERE relationship_id = NEW.id AND generation = OLD.generation;
  RETURN NULL;
END $$;
CREATE TRIGGER sales_classification_carry_pending AFTER UPDATE OF generation ON sales_relationships
  FOR EACH ROW WHEN (current_setting('nessie.sales_rules_changing', true) = NEW.team_id::text
    AND OLD.evaluate_after IS NOT NULL AND NEW.evaluate_after IS NOT NULL
    AND NEW.generation = OLD.generation + 1 AND OLD.endpoint_id = NEW.endpoint_id
    AND OLD.address = NEW.address AND OLD.contact_id IS NOT DISTINCT FROM NEW.contact_id)
  EXECUTE FUNCTION sales_classification_carry_pending();

CREATE TABLE sales_classification_attempts (
  id uuid PRIMARY KEY,
  team_id uuid NOT NULL REFERENCES teams ON DELETE CASCADE,
  relationship_id uuid NOT NULL REFERENCES sales_relationships ON DELETE CASCADE,
  generation integer NOT NULL,
  rules_version integer NOT NULL,
  queued_at timestamptz NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  dispatched_at timestamptz,
  completed_at timestamptz,
  outcome text NOT NULL DEFAULT 'claimed',
  model text,
  evidence_message_id uuid REFERENCES comms_messages ON DELETE SET NULL
);
CREATE INDEX sales_classification_dispatch_idx ON sales_classification_attempts(team_id, dispatched_at)
  WHERE dispatched_at IS NOT NULL;
CREATE INDEX sales_classification_retry_idx ON sales_classification_attempts(relationship_id, generation, rules_version);
