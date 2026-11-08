-- Forward-only Finance-owned draft intent. The existing binding migration is unchanged.
ALTER TYPE "PolicyResourceType" ADD VALUE IF NOT EXISTS 'finance_draft';

CREATE TABLE finance_drafts (
  id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE RESTRICT,
  authority_binding_id uuid NOT NULL, native_object_id text NOT NULL, native_record_id text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0), content jsonb NOT NULL, preview jsonb,
  validation jsonb NOT NULL, reference_observations jsonb NOT NULL, last_receipt_id uuid NOT NULL UNIQUE,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  saved_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, deleted_at timestamp(3),
  CHECK (octet_length(content::text) <= 2097152),
  CHECK ((content->'billTo'->'reference'->>'organizationId' = organization_id::text) IS TRUE),
  CHECK ((content->'billTo'->'reference'->>'teamId' = team_id::text) IS TRUE),
  CHECK ((content->'billTo'->'reference'->>'authorityBindingId' = authority_binding_id::text) IS TRUE),
  CHECK ((content->'billTo'->'reference'->>'nativeObjectId' = native_object_id) IS TRUE),
  CHECK ((content->'billTo'->'reference'->>'nativeRecordId' = native_record_id) IS TRUE)
);
CREATE INDEX finance_drafts_organization_id_team_id_id_idx ON finance_drafts(organization_id, team_id, id);
CREATE INDEX finance_draft_client_idx ON finance_drafts
  (organization_id, team_id, authority_binding_id, native_object_id, native_record_id, id);
CREATE TABLE finance_draft_operations (
  id uuid PRIMARY KEY, organization_id uuid NOT NULL, team_id uuid NOT NULL, actor_id uuid NOT NULL,
  actor_subject text, key uuid NOT NULL, contract_version integer NOT NULL CHECK (contract_version = 1),
  input_hash text NOT NULL CHECK (input_hash ~ '^[a-f0-9]{64}$'),
  draft_id uuid NOT NULL REFERENCES finance_drafts(id) ON DELETE RESTRICT,
  action text NOT NULL, outcome text NOT NULL
    CHECK (outcome IN ('committed', 'not_applied', 'prepared', 'unknown', 'reconciliation_required')),
  revision integer NOT NULL CHECK (revision > 0), committed_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT finance_draft_operation_key UNIQUE (organization_id, team_id, actor_id, key)
);
CREATE INDEX finance_draft_operations_draft_id_outcome_idx ON finance_draft_operations(draft_id, outcome);
ALTER TABLE finance_drafts ADD CONSTRAINT finance_draft_last_receipt_fk FOREIGN KEY (last_receipt_id)
  REFERENCES finance_draft_operations(id) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE finance_draft_events (
  sequence bigserial PRIMARY KEY, id uuid NOT NULL UNIQUE,
  organization_id uuid NOT NULL, team_id uuid NOT NULL,
  draft_id uuid NOT NULL REFERENCES finance_drafts(id) ON DELETE RESTRICT,
  operation_id uuid NOT NULL UNIQUE REFERENCES finance_draft_operations(id) ON DELETE RESTRICT,
  contract_version integer NOT NULL CHECK (contract_version = 1), kind text NOT NULL,
  revision integer NOT NULL CHECK (revision > 0), content jsonb NOT NULL,
  content_hash text NOT NULL CHECK (content_hash ~ '^[a-f0-9]{64}$'),
  effective_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  known_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (draft_id, revision)
);
CREATE INDEX finance_draft_events_organization_id_team_id_sequence_idx
  ON finance_draft_events(organization_id, team_id, sequence);

-- Serialize draft writes and event sequence allocation per selected team until commit.
CREATE FUNCTION finance_draft_team_lock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('finance-drafts:' || NEW.organization_id || ':' || NEW.team_id, 0));
  IF NOT EXISTS (SELECT 1 FROM teams t JOIN projects p ON p.id = t.project_id
    WHERE t.id = NEW.team_id AND p.organization_id = NEW.organization_id) THEN
    RAISE EXCEPTION 'Finance draft team scope mismatch';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.deleted_at IS NOT NULL OR NEW.id <> OLD.id OR NEW.organization_id <> OLD.organization_id
      OR NEW.team_id <> OLD.team_id OR NEW.created_at <> OLD.created_at OR NEW.revision <> OLD.revision + 1 THEN
      RAISE EXCEPTION 'Finance draft gone or invalid revision';
    END IF;
    IF NEW.deleted_at IS NOT NULL AND EXISTS (SELECT 1 FROM finance_draft_operations
      WHERE draft_id = OLD.id AND outcome NOT IN ('committed', 'not_applied')) THEN
      RAISE EXCEPTION 'Finance draft has unresolved effects';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER finance_draft_write_guard BEFORE INSERT OR UPDATE ON finance_drafts
  FOR EACH ROW EXECUTE FUNCTION finance_draft_team_lock();

-- The same binding share lock used by canonical retirement fences each committed party reference.
CREATE FUNCTION finance_draft_reference_fence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE reference jsonb; binding finance_client_bindings%ROWTYPE;
BEGIN
  IF NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
  FOR reference IN SELECT value FROM jsonb_array_elements(jsonb_build_array(
    NEW.content->'billTo'->'reference', NEW.content->'deliveryContact'->'reference', NEW.content->'payer'->'reference'))
    WHERE value <> 'null'::jsonb LOOP
    SELECT * INTO binding FROM finance_client_bindings WHERE id = (reference->>'authorityBindingId')::uuid FOR SHARE;
    IF NOT FOUND OR binding.retired_at IS NOT NULL OR binding.organization_id <> NEW.organization_id
      OR binding.team_id <> NEW.team_id OR reference->>'organizationId' IS DISTINCT FROM NEW.organization_id::text
      OR reference->>'teamId' IS DISTINCT FROM NEW.team_id::text OR reference->>'provider' IS DISTINCT FROM 'deepcrm' THEN
      RAISE EXCEPTION 'Finance draft binding retired or scope mismatch';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;
CREATE TRIGGER finance_draft_binding_fence BEFORE INSERT OR UPDATE ON finance_drafts
  FOR EACH ROW EXECUTE FUNCTION finance_draft_reference_fence();

CREATE FUNCTION finance_draft_lineage_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent finance_drafts%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Finance draft lineage is immutable'; END IF;
  SELECT * INTO parent FROM finance_drafts WHERE id = NEW.draft_id;
  IF NOT FOUND OR parent.organization_id <> NEW.organization_id OR parent.team_id <> NEW.team_id THEN
    RAISE EXCEPTION 'Finance draft lineage scope mismatch';
  END IF;
  IF NEW.revision <> parent.revision THEN RAISE EXCEPTION 'Finance draft lineage revision mismatch'; END IF;
  IF TG_TABLE_NAME = 'finance_draft_events' THEN
    IF NEW.kind NOT IN ('draft.create', 'draft.save', 'draft.delete') OR NOT EXISTS (
      SELECT 1 FROM finance_draft_operations o WHERE o.id = NEW.operation_id AND o.draft_id = NEW.draft_id
        AND o.organization_id = NEW.organization_id AND o.team_id = NEW.team_id AND o.revision = NEW.revision
        AND o.outcome = 'committed' AND NEW.kind = 'draft.' || o.action) THEN
      RAISE EXCEPTION 'Finance draft event receipt mismatch';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER finance_draft_operation_immutable BEFORE INSERT OR UPDATE OR DELETE ON finance_draft_operations
  FOR EACH ROW EXECUTE FUNCTION finance_draft_lineage_guard();
CREATE TRIGGER finance_draft_event_immutable BEFORE INSERT OR UPDATE OR DELETE ON finance_draft_events
  FOR EACH ROW EXECUTE FUNCTION finance_draft_lineage_guard();
CREATE FUNCTION finance_draft_no_hard_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Finance draft history requires a supported retention policy'; END;
$$;
CREATE TRIGGER finance_draft_no_hard_delete BEFORE DELETE ON finance_drafts
  FOR EACH ROW EXECUTE FUNCTION finance_draft_no_hard_delete();

-- A native draft cannot commit without its matching final receipt and versioned event.
CREATE FUNCTION finance_draft_committed_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM finance_draft_operations o JOIN finance_draft_events e ON e.operation_id = o.id
    WHERE o.id = NEW.last_receipt_id AND o.draft_id = NEW.id AND o.organization_id = NEW.organization_id
      AND o.team_id = NEW.team_id AND o.revision = NEW.revision AND o.outcome = 'committed'
      AND e.draft_id = NEW.id AND e.revision = NEW.revision) THEN
    RAISE EXCEPTION 'Finance draft requires its committed receipt and event';
  END IF;
  RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER finance_draft_committed_receipt AFTER INSERT OR UPDATE ON finance_drafts
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_draft_committed_receipt_guard();
