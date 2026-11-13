CREATE TABLE executor_t3_catalog_publications (
  id UUID PRIMARY KEY,
  executor_id UUID NOT NULL,
  environment_id TEXT NOT NULL,
  physical_root_key TEXT NOT NULL,
  capture_generation TEXT NOT NULL,
  selection_key TEXT NOT NULL,
  source_high_water BIGINT NOT NULL CHECK (source_high_water BETWEEN 0 AND 9007199254740991),
  snapshot_digest TEXT NOT NULL CHECK (length(snapshot_digest) BETWEEN 1 AND 512),
  publication_grant_ref TEXT NOT NULL CHECK (length(publication_grant_ref) BETWEEN 1 AND 512),
  provenance TEXT NOT NULL CHECK (provenance IN ('prospective_unattested', 'proven_continuity')),
  scope TEXT NOT NULL CHECK (scope IN ('source', 'selection')),
  total_pages INTEGER NOT NULL CHECK (total_pages BETWEEN 0 AND 1000000),
  total_entries INTEGER NOT NULL CHECK (total_entries BETWEEN 0 AND 1000000),
  next_page INTEGER NOT NULL DEFAULT 0,
  next_entry INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'staging' CHECK (state IN ('staging', 'complete', 'invalidated')),
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMP(3),
  CONSTRAINT t3_catalog_publication_root_fkey FOREIGN KEY (executor_id, environment_id, physical_root_key)
    REFERENCES executor_t3_source_roots(executor_id, environment_id, physical_root_key) ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT t3_catalog_publication_capture_key UNIQUE
    (executor_id, environment_id, physical_root_key, capture_generation, selection_key),
  CONSTRAINT t3_catalog_publication_source_key UNIQUE (id, executor_id, environment_id),
  CONSTRAINT t3_catalog_publication_counts CHECK (next_page BETWEEN 0 AND total_pages
    AND next_entry BETWEEN 0 AND total_entries AND ((total_entries = 0) = (total_pages = 0))
    AND total_pages <= total_entries AND total_entries <= total_pages * 500
    AND (state <> 'complete' OR (next_page = total_pages AND next_entry = total_entries AND completed_at IS NOT NULL))),
  CHECK (length(capture_generation) BETWEEN 1 AND 512 AND length(selection_key) BETWEEN 1 AND 512)
);

CREATE TABLE executor_t3_catalog_pages (
  publication_id UUID NOT NULL REFERENCES executor_t3_catalog_publications(id) ON DELETE CASCADE,
  page_ordinal INTEGER NOT NULL CHECK (page_ordinal >= 0),
  digest TEXT NOT NULL CHECK (digest ~ '^sha256:[a-f0-9]{64}$'),
  first_entry INTEGER NOT NULL CHECK (first_entry >= 0),
  entry_count INTEGER NOT NULL CHECK (entry_count BETWEEN 1 AND 500),
  PRIMARY KEY (publication_id, page_ordinal)
);

CREATE TABLE executor_t3_catalog_entries (
  publication_id UUID NOT NULL,
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  page_ordinal INTEGER NOT NULL,
  executor_id UUID NOT NULL,
  environment_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  group_path TEXT[] NOT NULL CHECK (cardinality(group_path) BETWEEN 1 AND 16),
  group_ordinal INTEGER NOT NULL CHECK (group_ordinal >= 0),
  row_ordinal INTEGER NOT NULL CHECK (row_ordinal >= 0),
  source_state TEXT NOT NULL CHECK (source_state IN ('active', 'archived', 'deleted')),
  PRIMARY KEY (publication_id, ordinal),
  CONSTRAINT t3_catalog_entry_position_key UNIQUE (publication_id, group_ordinal, row_ordinal),
  CONSTRAINT t3_catalog_entry_identity_key UNIQUE (publication_id, thread_id),
  FOREIGN KEY (publication_id, executor_id, environment_id)
    REFERENCES executor_t3_catalog_publications(id, executor_id, environment_id) ON DELETE CASCADE,
  FOREIGN KEY (publication_id, page_ordinal)
    REFERENCES executor_t3_catalog_pages(publication_id, page_ordinal) ON DELETE CASCADE,
  FOREIGN KEY (executor_id, environment_id, thread_id)
    REFERENCES executor_t3_session_sources(executor_id, environment_id, thread_id) ON DELETE CASCADE ON UPDATE NO ACTION
);
CREATE INDEX executor_t3_catalog_entries_source_idx ON executor_t3_catalog_entries(executor_id, environment_id, thread_id);

CREATE FUNCTION guard_t3_catalog_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'staging' OR NEW.next_page <> 0 OR NEW.next_entry <> 0 OR NEW.completed_at IS NOT NULL THEN
      RAISE EXCEPTION 'T3_CATALOG_REQUIRES_STAGING';
    END IF;
    RETURN NEW;
  END IF;
  IF ROW(NEW.id, NEW.executor_id, NEW.environment_id, NEW.physical_root_key, NEW.capture_generation,
    NEW.selection_key, NEW.source_high_water, NEW.snapshot_digest, NEW.publication_grant_ref, NEW.provenance,
    NEW.scope, NEW.total_pages, NEW.total_entries, NEW.created_at)
    IS DISTINCT FROM ROW(OLD.id, OLD.executor_id, OLD.environment_id, OLD.physical_root_key, OLD.capture_generation,
    OLD.selection_key, OLD.source_high_water, OLD.snapshot_digest, OLD.publication_grant_ref, OLD.provenance,
    OLD.scope, OLD.total_pages, OLD.total_entries, OLD.created_at) THEN
    RAISE EXCEPTION 'T3_CATALOG_PUBLICATION_IMMUTABLE';
  END IF;
  IF OLD.state <> 'staging' AND (NEW.state <> OLD.state AND NEW.state <> 'invalidated'
    OR NEW.next_page <> OLD.next_page OR NEW.next_entry <> OLD.next_entry
    OR NEW.completed_at IS DISTINCT FROM OLD.completed_at) THEN
    RAISE EXCEPTION 'T3_CATALOG_COMPLETION_IMMUTABLE';
  END IF;
  IF NEW.next_page < OLD.next_page OR NEW.next_entry < OLD.next_entry THEN
    RAISE EXCEPTION 'T3_CATALOG_CURSOR_REGRESSION';
  END IF;
  IF NEW.state = 'complete' THEN
    IF NOT EXISTS (SELECT 1 FROM executor_t3_source_roots r JOIN executor_t3_environments e
      USING (executor_id, environment_id) WHERE r.executor_id = NEW.executor_id
      AND r.environment_id = NEW.environment_id AND r.physical_root_key = NEW.physical_root_key
      AND r.capture_generation = NEW.capture_generation AND r.availability = 'available' AND NOT e.source_conflict)
      OR (SELECT count(*) FROM executor_t3_catalog_pages WHERE publication_id = NEW.id) <> NEW.total_pages
      OR (SELECT count(*) FROM executor_t3_catalog_entries WHERE publication_id = NEW.id) <> NEW.total_entries
      OR EXISTS (SELECT 1 FROM executor_t3_catalog_pages p WHERE p.publication_id = NEW.id
        AND (p.page_ordinal >= NEW.total_pages OR p.first_entry + p.entry_count > NEW.total_entries
          OR (SELECT count(*) FROM executor_t3_catalog_entries c
            WHERE c.publication_id = NEW.id AND c.page_ordinal = p.page_ordinal
              AND c.ordinal >= p.first_entry AND c.ordinal < p.first_entry + p.entry_count) <> p.entry_count))
      OR EXISTS (SELECT 1 FROM executor_t3_catalog_entries WHERE publication_id = NEW.id
        AND ordinal >= NEW.total_entries) THEN
      RAISE EXCEPTION 'T3_CATALOG_INCOMPLETE';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER t3_catalog_publication_guard BEFORE INSERT OR UPDATE ON executor_t3_catalog_publications
  FOR EACH ROW EXECUTE FUNCTION guard_t3_catalog_publication();

CREATE FUNCTION guard_t3_catalog_member() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM executor_t3_catalog_publications
      WHERE id = NEW.publication_id AND state = 'staging' FOR UPDATE) THEN
      RAISE EXCEPTION 'T3_CATALOG_REQUIRES_STAGING';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'T3_CATALOG_MEMBER_IMMUTABLE'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER t3_catalog_page_guard BEFORE INSERT OR UPDATE ON executor_t3_catalog_pages
  FOR EACH ROW EXECUTE FUNCTION guard_t3_catalog_member();
CREATE TRIGGER t3_catalog_entry_guard BEFORE INSERT OR UPDATE ON executor_t3_catalog_entries
  FOR EACH ROW EXECUTE FUNCTION guard_t3_catalog_member();

CREATE FUNCTION invalidate_t3_catalog_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.capture_generation IS DISTINCT FROM OLD.capture_generation THEN
    UPDATE executor_t3_catalog_publications SET state = 'invalidated'
      WHERE executor_id = NEW.executor_id AND environment_id = NEW.environment_id
        AND physical_root_key = NEW.physical_root_key AND state <> 'invalidated';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER t3_catalog_capture_guard AFTER UPDATE ON executor_t3_source_roots
  FOR EACH ROW EXECUTE FUNCTION invalidate_t3_catalog_publication();

-- One credit per subscription and finite request, never a second transcript.
-- The broker additionally caps active requests and total buffered bytes per executor.
CREATE TABLE executor_t3_runtimes (
  executor_id UUID NOT NULL,
  environment_id TEXT NOT NULL,
  connection_epoch BIGINT NOT NULL CHECK (connection_epoch >= 0),
  runtime_generation TEXT NOT NULL CHECK (length(runtime_generation) BETWEEN 1 AND 512),
  source_revision TEXT NOT NULL CHECK (source_revision = '25bf84ab07f53f141c20239c63e383823a9d5ea0'),
  physical_root_key TEXT NOT NULL,
  capture_generation TEXT NOT NULL CHECK (length(capture_generation) BETWEEN 1 AND 512),
  state TEXT NOT NULL CHECK (state IN ('ready', 'unavailable')),
  expires_at TIMESTAMP(3) NOT NULL,
  PRIMARY KEY (executor_id, environment_id),
  FOREIGN KEY (executor_id, environment_id) REFERENCES executor_t3_environments(executor_id, environment_id)
    ON DELETE CASCADE ON UPDATE NO ACTION
);
CREATE INDEX executor_t3_runtimes_expiry_idx ON executor_t3_runtimes(expires_at);

CREATE TABLE executor_t3_relays (
  executor_id UUID NOT NULL,
  environment_id TEXT NOT NULL,
  correlation_id TEXT NOT NULL CHECK (length(correlation_id) BETWEEN 1 AND 512),
  reader_id UUID NOT NULL,
  connection_epoch BIGINT NOT NULL CHECK (connection_epoch >= 0),
  runtime_generation TEXT NOT NULL CHECK (length(runtime_generation) BETWEEN 1 AND 512),
  command_id TEXT,
  authority_reference JSONB NOT NULL CHECK (jsonb_typeof(authority_reference) = 'object'),
  request_ciphertext TEXT CHECK (request_ciphertext IS NULL OR octet_length(request_ciphertext) <= 12582912),
  request_digest TEXT NOT NULL CHECK (request_digest ~ '^hmac-sha256:[a-f0-9]{64}$'),
  fingerprint_key_version TEXT NOT NULL CHECK (length(fingerprint_key_version) > 0),
  response_ciphertext TEXT CHECK (response_ciphertext IS NULL OR octet_length(response_ciphertext) <= 12582912),
  response_digest TEXT CHECK (response_digest IS NULL OR response_digest ~ '^hmac-sha256:[a-f0-9]{64}$'),
  response_bytes INTEGER NOT NULL DEFAULT 0 CHECK (response_bytes BETWEEN 0 AND 8388608),
  response_ordinal INTEGER NOT NULL DEFAULT -1,
  acknowledged_ordinal INTEGER NOT NULL DEFAULT -1,
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'offered', 'responding', 'complete', 'cancelled', 'expired')),
  stream BOOLEAN NOT NULL,
  final BOOLEAN NOT NULL DEFAULT false,
  expires_at TIMESTAMP(3) NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (executor_id, environment_id, correlation_id),
  FOREIGN KEY (executor_id, environment_id) REFERENCES executor_t3_environments(executor_id, environment_id)
    ON DELETE CASCADE,
  CHECK (acknowledged_ordinal >= -1 AND response_ordinal >= acknowledged_ordinal
    AND response_ordinal <= acknowledged_ordinal + 1),
  CHECK ((response_ciphertext IS NULL) = (response_bytes = 0)),
  CHECK (state NOT IN ('cancelled', 'expired', 'complete') OR
    (request_ciphertext IS NULL AND response_ciphertext IS NULL)),
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '24 hours')
);
CREATE INDEX executor_t3_relays_executor_state_idx ON executor_t3_relays(executor_id, state, expires_at);
CREATE INDEX executor_t3_relays_expiry_idx ON executor_t3_relays(expires_at);

CREATE FUNCTION guard_t3_relay_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.executor_id, NEW.environment_id, NEW.correlation_id, NEW.reader_id, NEW.connection_epoch,
    NEW.runtime_generation, NEW.command_id, NEW.authority_reference, NEW.request_digest, NEW.fingerprint_key_version,
    NEW.stream, NEW.created_at)
    IS DISTINCT FROM ROW(OLD.executor_id, OLD.environment_id, OLD.correlation_id, OLD.reader_id, OLD.connection_epoch,
    OLD.runtime_generation, OLD.command_id, OLD.authority_reference, OLD.request_digest, OLD.fingerprint_key_version,
    OLD.stream, OLD.created_at) THEN
    RAISE EXCEPTION 'T3_RELAY_IDENTITY_IMMUTABLE';
  END IF;
  IF OLD.state IN ('complete', 'cancelled', 'expired') AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'T3_RELAY_TERMINAL';
  END IF;
  IF NEW.response_ordinal < OLD.response_ordinal OR NEW.acknowledged_ordinal < OLD.acknowledged_ordinal THEN
    RAISE EXCEPTION 'T3_RELAY_ORDINAL_REGRESSION';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER t3_relay_identity_guard BEFORE UPDATE ON executor_t3_relays
  FOR EACH ROW EXECUTE FUNCTION guard_t3_relay_identity();
