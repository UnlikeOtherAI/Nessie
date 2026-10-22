ALTER TABLE executor_coding_session_sources ADD COLUMN withdrawn_at TIMESTAMP(3);
CREATE INDEX executor_coding_session_sources_executor_id_withdrawn_at_idx
  ON executor_coding_session_sources(executor_id, withdrawn_at);
CREATE OR REPLACE FUNCTION preserve_persistent_coding_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - 'withdrawn_at') IS DISTINCT FROM (to_jsonb(OLD) - 'withdrawn_at')
    OR (OLD.withdrawn_at IS NOT NULL AND NEW.withdrawn_at IS DISTINCT FROM OLD.withdrawn_at) THEN
    RAISE EXCEPTION 'Persistent coding source is immutable except its terminal withdrawal';
  END IF;
  RETURN NEW;
END;
$$;
CREATE FUNCTION preserve_coding_executor_pairing_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.organization_id, NEW.pairing_owner_user_id, NEW.pairing_team_id)
    IS DISTINCT FROM (OLD.organization_id, OLD.pairing_owner_user_id, OLD.pairing_team_id)
    AND EXISTS (SELECT 1 FROM executor_coding_session_sources WHERE executor_id = OLD.id) THEN
    RAISE EXCEPTION 'Persistent coding scope requires a new executor pairing';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER coding_executor_pairing_scope_immutable BEFORE UPDATE ON executors
FOR EACH ROW EXECUTE FUNCTION preserve_coding_executor_pairing_scope();
