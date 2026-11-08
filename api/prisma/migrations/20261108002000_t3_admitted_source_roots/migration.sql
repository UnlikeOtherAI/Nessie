-- Preserve every original app association. Canonical native identity is a
-- lookup, never an ownership election or permission to merge app histories.
ALTER TABLE executor_t3_native_aliases DROP CONSTRAINT executor_t3_native_aliases_pkey;
ALTER TABLE executor_t3_native_aliases ADD CONSTRAINT executor_t3_native_aliases_pkey
  PRIMARY KEY (executor_id, environment_id, thread_id, driver, native_id, continuation_home_key, history_home_key);
CREATE INDEX executor_t3_native_aliases_native_home_idx ON executor_t3_native_aliases
  (executor_id, environment_id, driver, native_id, continuation_home_key);

ALTER TABLE executor_t3_environments ADD COLUMN source_conflict BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE executor_t3_source_roots (
  executor_id UUID NOT NULL,
  environment_id TEXT NOT NULL,
  physical_root_key TEXT NOT NULL,
  availability TEXT NOT NULL DEFAULT 'unavailable',
  capture_generation TEXT,
  catalog_complete_generation TEXT,
  legacy_hydrated_generation TEXT,
  CONSTRAINT executor_t3_source_roots_pkey PRIMARY KEY (executor_id, physical_root_key),
  CONSTRAINT executor_t3_source_roots_environment_key UNIQUE (executor_id, environment_id, physical_root_key),
  CONSTRAINT executor_t3_source_roots_environment_fkey FOREIGN KEY (executor_id, environment_id)
    REFERENCES executor_t3_environments(executor_id, environment_id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT t3_root_evidence CHECK (
    length(physical_root_key) > 0 AND availability IN ('available', 'unavailable')
    AND (capture_generation IS NULL OR length(capture_generation) > 0)
    AND (legacy_hydrated_generation IS NULL OR
      (capture_generation IS NOT NULL AND legacy_hydrated_generation = capture_generation))
    AND (catalog_complete_generation IS NULL OR
      (capture_generation IS NOT NULL AND catalog_complete_generation = capture_generation
        AND legacy_hydrated_generation IS NOT NULL AND legacy_hydrated_generation = capture_generation))
  )
);
CREATE TABLE executor_t3_source_root_aliases (
  executor_id UUID NOT NULL,
  admitted_root_key TEXT NOT NULL CHECK (length(admitted_root_key) > 0),
  physical_root_key TEXT NOT NULL,
  CONSTRAINT executor_t3_source_root_aliases_pkey PRIMARY KEY (executor_id, admitted_root_key),
  CONSTRAINT executor_t3_source_root_aliases_root_fkey FOREIGN KEY (executor_id, physical_root_key)
    REFERENCES executor_t3_source_roots(executor_id, physical_root_key) ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE executor_t3_session_sources
  ADD COLUMN physical_root_key TEXT,
  ADD COLUMN legacy_hydrated_generation TEXT,
  ADD COLUMN source_state TEXT NOT NULL DEFAULT 'unknown',
  ADD CONSTRAINT executor_t3_session_sources_root_fkey FOREIGN KEY (executor_id, environment_id, physical_root_key)
    REFERENCES executor_t3_source_roots(executor_id, environment_id, physical_root_key) ON DELETE NO ACTION ON UPDATE NO ACTION,
  ADD CONSTRAINT t3_source_capture_evidence CHECK (
    source_state IN ('unknown', 'active', 'archived', 'deleted')
    AND (legacy_hydrated_generation IS NULL OR (capture_generation IS NOT NULL
      AND length(capture_generation) > 0 AND legacy_hydrated_generation = capture_generation))
  );

-- No backfill guesses a physical root or hydration from historical index rows.
CREATE FUNCTION guard_t3_root_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.executor_id, NEW.environment_id, NEW.physical_root_key)
    IS DISTINCT FROM ROW(OLD.executor_id, OLD.environment_id, OLD.physical_root_key) THEN
    RAISE EXCEPTION 'T3_PHYSICAL_ROOT_IMMUTABLE';
  END IF;
  IF NEW.capture_generation IS DISTINCT FROM OLD.capture_generation THEN
    NEW.catalog_complete_generation := NULL;
    NEW.legacy_hydrated_generation := NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER t3_root_update BEFORE UPDATE ON executor_t3_source_roots
  FOR EACH ROW EXECUTE FUNCTION guard_t3_root_update();

CREATE FUNCTION invalidate_t3_source_hydration() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.capture_generation IS DISTINCT FROM OLD.capture_generation THEN
    UPDATE executor_t3_session_sources SET legacy_hydrated_generation = NULL
      WHERE executor_id = NEW.executor_id AND environment_id = NEW.environment_id
        AND physical_root_key = NEW.physical_root_key;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER t3_root_capture AFTER UPDATE ON executor_t3_source_roots
  FOR EACH ROW EXECUTE FUNCTION invalidate_t3_source_hydration();

-- Serialize root registration on the existing environment row. A second
-- physical root retains both candidates and sticky conflict evidence.
CREATE FUNCTION record_t3_root_conflict() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM executor_t3_environments
    WHERE executor_id = NEW.executor_id AND environment_id = NEW.environment_id FOR UPDATE;
  UPDATE executor_t3_environments SET source_conflict = true
    WHERE executor_id = NEW.executor_id AND environment_id = NEW.environment_id AND EXISTS (
      SELECT 1 FROM executor_t3_source_roots WHERE executor_id = NEW.executor_id
        AND environment_id = NEW.environment_id AND physical_root_key <> NEW.physical_root_key
    );
  RETURN NEW;
END $$;
CREATE TRIGGER t3_root_conflict BEFORE INSERT ON executor_t3_source_roots
  FOR EACH ROW EXECUTE FUNCTION record_t3_root_conflict();

CREATE FUNCTION guard_t3_root_conflict() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.source_conflict AND NOT NEW.source_conflict THEN RAISE EXCEPTION 'T3_SOURCE_CONFLICT_REQUIRES_RECONCILIATION'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER t3_root_conflict_guard BEFORE UPDATE ON executor_t3_environments
  FOR EACH ROW EXECUTE FUNCTION guard_t3_root_conflict();

CREATE FUNCTION guard_t3_root_alias() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'T3_ROOT_ALIAS_IMMUTABLE'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER t3_root_alias_guard BEFORE UPDATE ON executor_t3_source_root_aliases
  FOR EACH ROW EXECUTE FUNCTION guard_t3_root_alias();

CREATE FUNCTION guard_t3_source_capture() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_generation TEXT;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.physical_root_key IS NOT NULL AND NEW.physical_root_key IS DISTINCT FROM OLD.physical_root_key THEN
      RAISE EXCEPTION 'T3_SOURCE_ROOT_IMMUTABLE';
    END IF;
    IF OLD.source_state = 'deleted' AND NEW.source_state <> 'deleted' THEN RAISE EXCEPTION 'T3_SOURCE_TOMBSTONE_IMMUTABLE'; END IF;
    IF NEW.capture_generation IS DISTINCT FROM OLD.capture_generation THEN NEW.legacy_hydrated_generation := NULL; END IF;
  END IF;
  IF NEW.legacy_hydrated_generation IS NOT NULL THEN
    SELECT capture_generation INTO current_generation FROM executor_t3_source_roots
      WHERE executor_id = NEW.executor_id AND environment_id = NEW.environment_id
        AND physical_root_key = NEW.physical_root_key;
    IF NEW.physical_root_key IS NULL OR current_generation IS NULL
      OR NEW.legacy_hydrated_generation <> current_generation THEN RAISE EXCEPTION 'T3_SOURCE_CAPTURE_STALE'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER t3_source_capture BEFORE INSERT OR UPDATE ON executor_t3_session_sources
  FOR EACH ROW EXECUTE FUNCTION guard_t3_source_capture();

CREATE FUNCTION guard_t3_native_association() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.executor_id, NEW.environment_id, NEW.thread_id, NEW.driver, NEW.native_id,
      NEW.continuation_home_key, NEW.history_home_key) IS DISTINCT FROM ROW(OLD.executor_id,
      OLD.environment_id, OLD.thread_id, OLD.driver, OLD.native_id, OLD.continuation_home_key, OLD.history_home_key) THEN
    RAISE EXCEPTION 'T3_NATIVE_ASSOCIATION_IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER t3_native_association BEFORE UPDATE ON executor_t3_native_aliases
  FOR EACH ROW EXECUTE FUNCTION guard_t3_native_association();
