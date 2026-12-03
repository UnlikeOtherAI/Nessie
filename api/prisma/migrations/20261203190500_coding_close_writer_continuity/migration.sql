-- A pre-upgrade API replica can acknowledge an inventory page without counting it, or
-- offer another close while an upgraded replica is waiting for its confirmation scan.
-- Every signed daemon transaction updates last_seen_at under the executor connection lock.
CREATE FUNCTION interrupt_legacy_coding_close_observation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM executor_coding_close_inventories WHERE executor_id = NEW.id;
    UPDATE executor_coding_session_close_requests SET confirming_at = NULL
      WHERE executor_id = NEW.id AND resolved_at IS NULL AND confirming_at IS NOT NULL;
    PERFORM set_config('nessie.legacy_coding_close_writer', NEW.id::text, true);
    RETURN NEW;
END;
$$;

CREATE TRIGGER interrupt_legacy_coding_close_observation
  BEFORE UPDATE OF last_seen_at ON executors FOR EACH ROW
  WHEN (current_setting('nessie.coding_close_writer', true) IS DISTINCT FROM NEW.id::text)
  EXECUTE FUNCTION interrupt_legacy_coding_close_observation();

-- The older heartbeat can still deliver requests. Its one-sample settlement cannot lift
-- an access fence while the pool is upgrading. A current writer confirms it normally.
CREATE FUNCTION hold_legacy_coding_close_settlement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RETURN NULL;
END;
$$;

CREATE TRIGGER hold_legacy_coding_close_settlement
  BEFORE UPDATE OF resolved_at ON executor_coding_session_close_requests FOR EACH ROW
  WHEN (OLD.reason = 'access_revoked' AND OLD.resolved_at IS NULL AND NEW.resolved_at IS NOT NULL
    AND current_setting('nessie.legacy_coding_close_writer', true) = OLD.executor_id::text)
  EXECUTE FUNCTION hold_legacy_coding_close_settlement();
