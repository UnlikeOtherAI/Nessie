-- Upgrade a pre-existing app/native association, then exercise the actual
-- additive schema in a transaction-local schema. No retained sessions are read.
CREATE FUNCTION expect_t3_error(statement text, expected text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE statement;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%' || expected || '%' THEN RAISE; END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'Expected failure: %', expected;
END $$;
DO $$ BEGIN
  IF (SELECT count(*) FROM executor_t3_native_aliases) <> 1
    OR (SELECT physical_root_key IS NOT NULL FROM executor_t3_session_sources WHERE thread_id = 'app:original')
    OR (SELECT source_state FROM executor_t3_session_sources WHERE thread_id = 'app:original') <> 'unknown'
    THEN RAISE EXCEPTION 'Upgrade changed original source'; END IF;
END $$;
SELECT expect_t3_error($s$INSERT INTO executor_t3_native_aliases VALUES
  ('00000000-0000-4000-8000-000000000001','environment:one','app:original',
   'codex','native:one','home:shared','history:original','strong')$s$, 'duplicate key');

INSERT INTO executor_host_sessions VALUES
  ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003');
INSERT INTO executor_t3_session_sources(executor_id,environment_id,thread_id,session_id,source_kind,
  source_storage_key,source_schema_version,updated_at) VALUES ('00000000-0000-4000-8000-000000000001',
  'environment:one','app:overlay','00000000-0000-4000-8000-000000000003','t3_v2','storage:one',2,now());
INSERT INTO executor_t3_native_aliases VALUES
  ('00000000-0000-4000-8000-000000000001','environment:one','app:overlay',
   'codex','native:one','home:shared','history:original','strong'),
  ('00000000-0000-4000-8000-000000000001','environment:one','app:overlay',
   'codex','native:one','home:shared','history:overlay','strong'),
  ('00000000-0000-4000-8000-000000000001','environment:one','app:overlay',
   'codex','native:one','home:distinct','history:distinct','strong');
DO $$ BEGIN
  IF (SELECT count(DISTINCT thread_id) FROM executor_t3_native_aliases WHERE continuation_home_key='home:shared') <> 2
    OR (SELECT count(*) FROM executor_t3_native_aliases WHERE continuation_home_key='home:distinct') <> 1
    THEN RAISE EXCEPTION 'Native home/app associations lost'; END IF;
END $$;
UPDATE executor_t3_session_sources SET source_state='archived' WHERE thread_id='app:original';
UPDATE executor_t3_session_sources SET source_state='deleted' WHERE thread_id='app:overlay';
DO $$ BEGIN
  IF (SELECT count(*) FROM executor_t3_native_aliases) <> 4 THEN RAISE EXCEPTION 'Lifecycle removed alias owner'; END IF;
END $$;
SELECT expect_t3_error($s$UPDATE executor_t3_session_sources SET source_state='active' WHERE thread_id='app:overlay'$s$,
  'T3_SOURCE_TOMBSTONE_IMMUTABLE');
SELECT expect_t3_error($s$UPDATE executor_t3_native_aliases SET thread_id='app:replacement'$s$,
  'T3_NATIVE_ASSOCIATION_IMMUTABLE');

INSERT INTO executor_t3_source_roots(executor_id,environment_id,physical_root_key,availability,capture_generation)
  VALUES ('00000000-0000-4000-8000-000000000001','environment:one','physical:one','available','capture:one');
INSERT INTO executor_t3_source_root_aliases VALUES
  ('00000000-0000-4000-8000-000000000001','admitted:root/path','physical:one'),
  ('00000000-0000-4000-8000-000000000001','admitted:symlink/path','physical:one');
DO $$ BEGIN
  IF (SELECT source_conflict FROM executor_t3_environments) THEN RAISE EXCEPTION 'Same root alias conflicts'; END IF;
  IF (SELECT count(DISTINCT physical_root_key) FROM executor_t3_source_root_aliases) <> 1
    THEN RAISE EXCEPTION 'Same physical root failed convergence'; END IF;
END $$;
UPDATE executor_t3_session_sources SET physical_root_key='physical:one',capture_generation='capture:one',
  legacy_hydrated_generation='capture:one' WHERE thread_id='app:original';
-- The first new capture invalidates any stale marker supplied in that update.
UPDATE executor_t3_session_sources SET legacy_hydrated_generation='capture:one' WHERE thread_id='app:original';
UPDATE executor_t3_source_roots SET legacy_hydrated_generation='capture:one',catalog_complete_generation='capture:one';
UPDATE executor_t3_source_roots SET availability='unavailable';
DO $$ BEGIN
  IF (SELECT count(*) FROM executor_t3_session_sources) <> 2
    OR (SELECT availability FROM executor_t3_source_roots) <> 'unavailable'
    THEN RAISE EXCEPTION 'Unavailable root lost retained catalog'; END IF;
END $$;
UPDATE executor_t3_source_roots SET capture_generation='capture:two',availability='available';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM executor_t3_source_roots WHERE legacy_hydrated_generation IS NOT NULL
    OR catalog_complete_generation IS NOT NULL)
    OR EXISTS (SELECT 1 FROM executor_t3_session_sources WHERE legacy_hydrated_generation IS NOT NULL)
    THEN RAISE EXCEPTION 'New capture reused hydration'; END IF;
END $$;
SELECT expect_t3_error($s$UPDATE executor_t3_session_sources SET legacy_hydrated_generation='capture:one'
  WHERE thread_id='app:original'$s$,'T3_SOURCE_CAPTURE_STALE');
SELECT expect_t3_error($s$UPDATE executor_t3_source_roots SET catalog_complete_generation='capture:two'$s$,
  't3_root_evidence');
UPDATE executor_t3_source_roots SET legacy_hydrated_generation='capture:two',catalog_complete_generation='capture:two';
INSERT INTO executor_t3_source_roots(executor_id,environment_id,physical_root_key)
  VALUES ('00000000-0000-4000-8000-000000000001','environment:one','physical:divergent-clone');
DO $$ BEGIN
  IF NOT (SELECT source_conflict FROM executor_t3_environments)
    OR (SELECT count(*) FROM executor_t3_source_roots) <> 2 THEN RAISE EXCEPTION 'Clone conflict overwritten'; END IF;
END $$;
SELECT expect_t3_error($s$UPDATE executor_t3_environments SET source_conflict=false$s$,
  'T3_SOURCE_CONFLICT_REQUIRES_RECONCILIATION');
SELECT expect_t3_error($s$UPDATE executor_t3_source_root_aliases SET physical_root_key='physical:divergent-clone'$s$,
  'T3_ROOT_ALIAS_IMMUTABLE');
SELECT expect_t3_error($s$UPDATE executor_t3_source_roots SET physical_root_key='physical:replaced'$s$,
  'T3_PHYSICAL_ROOT_IMMUTABLE');
SELECT expect_t3_error($s$UPDATE executor_t3_session_sources SET physical_root_key='physical:divergent-clone'
  WHERE thread_id='app:original'$s$,'T3_SOURCE_ROOT_IMMUTABLE');
-- A different explicitly admitted environment is independent on this computer.
INSERT INTO executor_t3_environments(executor_id,environment_id,route_key)
  VALUES ('00000000-0000-4000-8000-000000000001','environment:two','route:two');
INSERT INTO executor_t3_source_roots(executor_id,environment_id,physical_root_key)
  VALUES ('00000000-0000-4000-8000-000000000001','environment:two','physical:independent');
SELECT expect_t3_error($s$UPDATE executor_t3_source_roots SET environment_id='environment:two'
  WHERE physical_root_key='physical:one'$s$, 'T3_PHYSICAL_ROOT_IMMUTABLE');
DO $$ BEGIN
  IF (SELECT source_conflict FROM executor_t3_environments WHERE environment_id='environment:two')
    THEN RAISE EXCEPTION 'Independent environment conflicts'; END IF;
END $$;
