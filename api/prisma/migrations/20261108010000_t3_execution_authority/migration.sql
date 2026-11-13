-- Product execution grants only. UOA subjects are references, not copied identities.
CREATE TABLE executor_t3_execution_issuer_offers (
  id CHAR(64) PRIMARY KEY, executor_id UUID NOT NULL REFERENCES executors(id) ON DELETE CASCADE,
  key_id CHAR(64) NOT NULL, descriptor JSONB NOT NULL, connection_epoch BIGINT NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, expires_at TIMESTAMP(3) NOT NULL,
  CHECK (expires_at > created_at)
);
CREATE INDEX executor_t3_execution_issuer_offers_executor_id_expires_at_idx
  ON executor_t3_execution_issuer_offers(executor_id, expires_at);
CREATE TABLE executor_t3_execution_issuers (
  id CHAR(64) PRIMARY KEY, executor_id UUID NOT NULL REFERENCES executors(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL, team_id UUID NOT NULL, user_id UUID NOT NULL,
  human_authority JSONB NOT NULL, request_id UUID NOT NULL,
  key_id CHAR(64) NOT NULL, public_key TEXT NOT NULL, descriptor JSONB NOT NULL,
  challenge JSONB NOT NULL, challenge_digest CHAR(71) NOT NULL,
  executor_revision INTEGER NOT NULL, connection_epoch BIGINT NOT NULL,
  local_proof JSONB, local_proof_digest CHAR(71), approved_at TIMESTAMP(3), revoked_at TIMESTAMP(3),
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, expires_at TIMESTAMP(3) NOT NULL,
  CONSTRAINT t3_execution_issuer_request_key UNIQUE(executor_id, team_id, user_id, request_id),
  CHECK (expires_at > created_at),
  CHECK ((local_proof IS NULL) = (local_proof_digest IS NULL)),
  CHECK (approved_at IS NULL OR local_proof IS NOT NULL)
);
CREATE INDEX executor_t3_execution_issuers_executor_id_key_id_expires_at_idx
  ON executor_t3_execution_issuers(executor_id, key_id, expires_at);
CREATE TABLE executor_t3_execution_inspections (
  id CHAR(64) PRIMARY KEY,
  issuer_id CHAR(64) NOT NULL REFERENCES executor_t3_execution_issuers(id) ON DELETE CASCADE,
  executor_id UUID NOT NULL, environment_id TEXT NOT NULL, correlation_id TEXT NOT NULL,
  request_sha256 CHAR(71) NOT NULL, relay_hmac CHAR(76) NOT NULL, fingerprint_key_version TEXT NOT NULL,
  request_ciphertext TEXT NOT NULL, authority_reference JSONB NOT NULL, challenge JSONB NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, expires_at TIMESTAMP(3) NOT NULL,
  revoked_at TIMESTAMP(3),
  CONSTRAINT t3_execution_inspection_operation_key UNIQUE(executor_id, environment_id, correlation_id),
  CHECK (expires_at > created_at)
);
CREATE INDEX executor_t3_execution_inspections_executor_id_expires_at_idx
  ON executor_t3_execution_inspections(executor_id, expires_at);
CREATE TABLE executor_t3_execution_graphs (
  id CHAR(64) PRIMARY KEY,
  issuer_id CHAR(64) NOT NULL REFERENCES executor_t3_execution_issuers(id) ON DELETE CASCADE,
  inspection_id CHAR(64) NOT NULL UNIQUE REFERENCES executor_t3_execution_inspections(id) ON DELETE CASCADE,
  executor_id UUID NOT NULL, environment_id TEXT NOT NULL, correlation_id TEXT NOT NULL,
  request_sha256 CHAR(71) NOT NULL, source_root_key TEXT NOT NULL, source_generation TEXT NOT NULL,
  receipt JSONB NOT NULL, payload JSONB NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, expires_at TIMESTAMP(3) NOT NULL,
  revoked_at TIMESTAMP(3), CHECK (expires_at > created_at)
);
CREATE INDEX t3_execution_graph_operation_idx
  ON executor_t3_execution_graphs(executor_id, environment_id, correlation_id);
CREATE TABLE executor_t3_execution_reservations (
  id CHAR(64) PRIMARY KEY,
  graph_id CHAR(64) NOT NULL REFERENCES executor_t3_execution_graphs(id) ON DELETE CASCADE,
  executor_id UUID NOT NULL, environment_id TEXT NOT NULL, correlation_id TEXT NOT NULL,
  binding JSONB NOT NULL, reserve_payload TEXT NOT NULL, reservation_receipt JSONB, preparation_receipt JSONB,
  launch_payload TEXT, associate_payload TEXT, association_receipt JSONB, provider_session_id TEXT, native_id TEXT,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, expires_at TIMESTAMP(3) NOT NULL,
  revoked_at TIMESTAMP(3),
  CONSTRAINT t3_execution_reservation_operation_key UNIQUE(executor_id, environment_id, correlation_id),
  CHECK (expires_at > created_at),
  CHECK (preparation_receipt IS NULL OR reservation_receipt IS NOT NULL),
  CHECK (launch_payload IS NULL OR preparation_receipt IS NOT NULL),
  CHECK (associate_payload IS NULL OR launch_payload IS NOT NULL),
  CHECK ((association_receipt IS NULL) = (native_id IS NULL)),
  CHECK (association_receipt IS NULL OR (associate_payload IS NOT NULL AND provider_session_id IS NOT NULL))
);

-- Original binding, lifetime and accepted evidence never change. Identical retries
-- can only fill a previously empty phase; a revoke can never be undone.
CREATE FUNCTION enforce_t3_execution_immutable() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE old_data JSONB := to_jsonb(OLD); new_data JSONB := to_jsonb(NEW); field TEXT;
  mutable TEXT[] := CASE TG_TABLE_NAME
    WHEN 'executor_t3_execution_issuers' THEN ARRAY['local_proof','local_proof_digest','approved_at','revoked_at']
    WHEN 'executor_t3_execution_reservations' THEN ARRAY['reservation_receipt','preparation_receipt',
      'launch_payload','associate_payload','association_receipt','provider_session_id','native_id','revoked_at']
    ELSE ARRAY['revoked_at'] END;
BEGIN
  IF (old_data - mutable) IS DISTINCT FROM (new_data - mutable) THEN
    RAISE EXCEPTION 'T3 execution binding is immutable' USING ERRCODE = '23514';
  END IF;
  FOREACH field IN ARRAY mutable LOOP
    IF old_data->field IS NOT NULL AND old_data->field <> 'null'::jsonb
      AND old_data->field IS DISTINCT FROM new_data->field THEN
      RAISE EXCEPTION 'T3 execution evidence is monotonic' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
CREATE TRIGGER t3_execution_offer_immutable BEFORE UPDATE ON executor_t3_execution_issuer_offers
  FOR EACH ROW EXECUTE FUNCTION enforce_t3_execution_immutable();
CREATE TRIGGER t3_execution_issuer_immutable BEFORE UPDATE ON executor_t3_execution_issuers
  FOR EACH ROW EXECUTE FUNCTION enforce_t3_execution_immutable();
CREATE TRIGGER t3_execution_inspection_immutable BEFORE UPDATE ON executor_t3_execution_inspections
  FOR EACH ROW EXECUTE FUNCTION enforce_t3_execution_immutable();
CREATE TRIGGER t3_execution_graph_immutable BEFORE UPDATE ON executor_t3_execution_graphs
  FOR EACH ROW EXECUTE FUNCTION enforce_t3_execution_immutable();
CREATE TRIGGER t3_execution_reservation_immutable BEFORE UPDATE ON executor_t3_execution_reservations
  FOR EACH ROW EXECUTE FUNCTION enforce_t3_execution_immutable();
