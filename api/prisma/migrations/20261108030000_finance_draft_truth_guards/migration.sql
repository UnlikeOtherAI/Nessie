-- Forward-only: retain the binding fences, immutable history and supported service lock order.
-- The service owns the team lock before touching a draft row. A row trigger cannot
-- move ahead of an already-held row lock, so unsupported DML must not wait here.
CREATE OR REPLACE FUNCTION finance_draft_team_lock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtextextended(
    'finance-drafts:' || NEW.organization_id || ':' || NEW.team_id, 0)) THEN
    RAISE EXCEPTION 'Finance draft writer must acquire the team lock before the draft row'
      USING ERRCODE = '55P03';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM teams t JOIN projects p ON p.id = t.project_id
    WHERE t.id = NEW.team_id AND p.organization_id = NEW.organization_id) THEN
    RAISE EXCEPTION 'Finance draft team scope mismatch';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.revision <> 1 OR NEW.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'Finance draft creation requires live revision one' USING ERRCODE = '23514';
    END IF;
  ELSE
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

-- NEW/OLD are the captured transition, not the possibly newer row at commit.
-- In particular, creating and then saving a draft in one transaction is valid.
CREATE OR REPLACE FUNCTION finance_draft_committed_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE expected_action text; expected_content jsonb;
BEGIN
  expected_action := CASE WHEN TG_OP = 'INSERT' THEN 'create'
    WHEN NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'save' END;
  IF expected_action = 'delete' THEN
    IF ROW(NEW.authority_binding_id, NEW.native_object_id, NEW.native_record_id, NEW.content,
        NEW.preview, NEW.validation, NEW.reference_observations) IS DISTINCT FROM
      ROW(OLD.authority_binding_id, OLD.native_object_id, OLD.native_record_id, OLD.content,
        OLD.preview, OLD.validation, OLD.reference_observations) THEN
      RAISE EXCEPTION 'Finance draft tombstone must retain the accepted snapshot' USING ERRCODE = '23514';
    END IF;
    expected_content := jsonb_build_object('deleted', true);
  ELSE
    expected_content := jsonb_build_object('content', NEW.content, 'preview', NEW.preview,
      'validation', NEW.validation, 'referenceObservations', NEW.reference_observations);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM finance_draft_operations o JOIN finance_draft_events e ON e.operation_id = o.id
    WHERE o.id = NEW.last_receipt_id AND o.draft_id = NEW.id AND o.organization_id = NEW.organization_id
      AND o.team_id = NEW.team_id AND o.revision = NEW.revision AND o.outcome = 'committed'
      AND o.action = expected_action AND o.contract_version = 1
      AND e.draft_id = NEW.id AND e.organization_id = NEW.organization_id AND e.team_id = NEW.team_id
      AND e.revision = NEW.revision AND e.contract_version = o.contract_version
      AND e.kind = 'draft.' || expected_action AND e.content = expected_content) THEN
    RAISE EXCEPTION 'Finance draft transition requires its matching committed receipt and snapshot event'
      USING ERRCODE = '23514';
  END IF;
  -- content_hash/input_hash remain application-authored canonicalExecutorJson commitments.
  -- jsonb equality checks the snapshot; jsonb::text is not that canonical hash format.
  RETURN NEW;
END;
$$;

-- A standalone committed receipt cannot evade the draft-row constraint by omitting its event.
-- Do not compare to the latest parent revision/last receipt: later legitimate saves retain history.
CREATE FUNCTION finance_draft_committed_operation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.outcome = 'committed' THEN
    IF NEW.action NOT IN ('create', 'save', 'delete') OR (SELECT count(*) FROM finance_draft_events e
      WHERE e.operation_id = NEW.id AND e.draft_id = NEW.draft_id
        AND e.organization_id = NEW.organization_id AND e.team_id = NEW.team_id
        AND e.revision = NEW.revision AND e.contract_version = NEW.contract_version
        AND e.kind = 'draft.' || NEW.action) <> 1 THEN
      RAISE EXCEPTION 'Committed native Finance draft receipt requires exactly one matching event'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  -- Reserved unresolved/not_applied sentinels remain immutable; no recovery writer is admitted here.
  RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER finance_draft_committed_operation AFTER INSERT ON finance_draft_operations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_draft_committed_operation_guard();
