-- CreateTable
CREATE TABLE "executor_t3_environments" (
    "executor_id" UUID NOT NULL,
    "environment_id" TEXT NOT NULL,
    "route_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "executor_t3_environments_pkey" PRIMARY KEY ("executor_id","environment_id")
);

-- CreateTable
CREATE TABLE "executor_t3_session_sources" (
    "executor_id" UUID NOT NULL,
    "environment_id" TEXT NOT NULL,
    "thread_id" TEXT NOT NULL,
    "session_id" UUID NOT NULL,
    "source_kind" TEXT NOT NULL,
    "source_storage_key" TEXT NOT NULL,
    "project_ref" TEXT,
    "provider_refs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "source_schema_version" INTEGER NOT NULL,
    "source_migration_ref" TEXT,
    "capture_generation" TEXT,
    "source_high_water" BIGINT,
    "capture_digest" TEXT,
    "import_state" TEXT NOT NULL DEFAULT 'discovered',
    "handoff_state" TEXT NOT NULL DEFAULT 'history_only',
    "handoff_proof_ref" TEXT,
    "writer_generation" TEXT,
    "blocked_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "executor_t3_session_sources_pkey" PRIMARY KEY ("executor_id","environment_id","thread_id")
);

-- CreateTable
CREATE TABLE "executor_t3_native_aliases" (
    "executor_id" UUID NOT NULL,
    "environment_id" TEXT NOT NULL,
    "thread_id" TEXT NOT NULL,
    "driver" TEXT NOT NULL,
    "native_id" TEXT NOT NULL,
    "continuation_home_key" TEXT NOT NULL,
    "history_home_key" TEXT NOT NULL,
    "strength" TEXT NOT NULL,

    CONSTRAINT "executor_t3_native_aliases_pkey" PRIMARY KEY ("executor_id","environment_id","driver","native_id","continuation_home_key")
);

-- CreateTable
CREATE TABLE "executor_t3_command_receipts" (
    "executor_id" UUID NOT NULL,
    "environment_id" TEXT NOT NULL,
    "command_id" TEXT NOT NULL,
    "actor_reference" JSONB NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "fingerprint_key_version" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'prepared',
    "source_sequence" BIGINT,
    "provider_observation_ref" TEXT,
    "rejection_code" TEXT,
    "security_secret_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "vault_persistence_state" TEXT NOT NULL DEFAULT 'not_required',
    "vault_bindings" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "executor_t3_command_receipts_pkey" PRIMARY KEY ("executor_id","environment_id","command_id")
);

-- CreateTable
CREATE TABLE "executor_t3_deliveries" (
    "executor_id" UUID NOT NULL,
    "environment_id" TEXT NOT NULL,
    "correlation_id" TEXT NOT NULL,
    "command_id" TEXT NOT NULL,
    "connection_epoch" BIGINT NOT NULL,
    "runtime_generation" TEXT NOT NULL,
    "relay_ordinal" BIGINT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'prepared',
    "payload_ciphertext" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "executor_t3_deliveries_pkey" PRIMARY KEY ("executor_id","environment_id","correlation_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "executor_t3_environments_environment_id_key" ON "executor_t3_environments"("environment_id");

-- CreateIndex
CREATE UNIQUE INDEX "executor_t3_environments_route_key_key" ON "executor_t3_environments"("route_key");

-- CreateIndex
CREATE UNIQUE INDEX "executor_t3_session_sources_executor_id_session_id_key" ON "executor_t3_session_sources"("executor_id", "session_id");

-- CreateIndex
CREATE INDEX "executor_t3_native_aliases_executor_id_environment_id_threa_idx" ON "executor_t3_native_aliases"("executor_id", "environment_id", "thread_id");

-- CreateIndex
CREATE INDEX "executor_t3_deliveries_expires_at_idx" ON "executor_t3_deliveries"("expires_at");

-- AddForeignKey
ALTER TABLE "executor_t3_environments" ADD CONSTRAINT "executor_t3_environments_executor_id_fkey" FOREIGN KEY ("executor_id") REFERENCES "executors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "executor_t3_session_sources" ADD CONSTRAINT "executor_t3_session_sources_executor_id_environment_id_fkey" FOREIGN KEY ("executor_id", "environment_id") REFERENCES "executor_t3_environments"("executor_id", "environment_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "executor_t3_session_sources" ADD CONSTRAINT "executor_t3_session_sources_executor_id_session_id_fkey" FOREIGN KEY ("executor_id", "session_id") REFERENCES "executor_host_sessions"("executor_id", "session_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "executor_t3_native_aliases" ADD CONSTRAINT "executor_t3_native_aliases_executor_id_environment_id_thre_fkey" FOREIGN KEY ("executor_id", "environment_id", "thread_id") REFERENCES "executor_t3_session_sources"("executor_id", "environment_id", "thread_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "executor_t3_command_receipts" ADD CONSTRAINT "executor_t3_command_receipts_executor_id_environment_id_fkey" FOREIGN KEY ("executor_id", "environment_id") REFERENCES "executor_t3_environments"("executor_id", "environment_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "executor_t3_deliveries" ADD CONSTRAINT "executor_t3_deliveries_executor_id_environment_id_command__fkey" FOREIGN KEY ("executor_id", "environment_id", "command_id") REFERENCES "executor_t3_command_receipts"("executor_id", "environment_id", "command_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- No legacy identity is inferred from a title, path, profile or timestamp. All
-- mappings start absent; import must supply exact source references explicitly.
ALTER TABLE executor_t3_environments ADD CONSTRAINT t3_environment_identity CHECK (
  environment_id = btrim(environment_id) AND length(environment_id) > 0 AND length(route_key) > 0
);
ALTER TABLE executor_t3_session_sources ADD CONSTRAINT t3_source_evidence CHECK (
  thread_id = btrim(thread_id) AND length(thread_id) > 0 AND length(source_storage_key) > 0
  AND source_kind IN ('managed', 't3_v2', 't3_v1', 'native') AND source_schema_version > 0
  AND (source_high_water IS NULL OR source_high_water >= 0)
  AND import_state IN ('discovered', 'importing', 'history_ready', 'blocked')
  AND handoff_state IN ('history_only', 'handoff_requested', 'previous_owner_stopped',
    'acquiring_native_owner', 'executor_owned', 'stopping', 'stopped_proven', 'blocked')
  AND (handoff_state NOT IN ('executor_owned', 'stopped_proven')
    OR (length(handoff_proof_ref) > 0 AND length(writer_generation) > 0
      AND handoff_proof_ref IS NOT NULL AND writer_generation IS NOT NULL))
);
ALTER TABLE executor_t3_native_aliases ADD CONSTRAINT t3_alias_evidence CHECK (
  length(native_id) > 0 AND length(driver) > 0 AND length(continuation_home_key) > 0
  AND length(history_home_key) > 0 AND strength IN ('strong', 'weak')
);
ALTER TABLE executor_t3_command_receipts ADD CONSTRAINT t3_receipt_evidence CHECK (
  length(command_id) > 0 AND command_id = btrim(command_id)
  AND jsonb_typeof(actor_reference) = 'object'
  AND fingerprint ~ '^hmac-sha256:[a-f0-9]{64}$' AND length(fingerprint_key_version) > 0
  AND state IN ('prepared', 'admitted', 'provider_observed', 'unknown', 'rejected')
  AND (source_sequence IS NULL OR source_sequence >= 0)
  AND (state NOT IN ('admitted', 'provider_observed') OR source_sequence IS NOT NULL)
  AND (state <> 'provider_observed' OR (provider_observation_ref IS NOT NULL AND length(provider_observation_ref) > 0))
  AND (state <> 'rejected' OR (source_sequence IS NULL AND rejection_code IS NOT NULL))
  AND vault_persistence_state IN ('not_required', 'pending', 'saved', 'failed')
  AND (vault_persistence_state <> 'saved' OR cardinality(security_secret_ids) > 0)
  AND (vault_persistence_state = 'saved' OR cardinality(security_secret_ids) = 0)
  AND (vault_bindings IS NULL OR jsonb_typeof(vault_bindings) = 'array')
  AND (vault_persistence_state NOT IN ('pending', 'failed') OR state NOT IN ('admitted', 'provider_observed'))
);
ALTER TABLE executor_t3_deliveries ADD CONSTRAINT t3_delivery_evidence CHECK (
  length(correlation_id) > 0 AND length(runtime_generation) > 0
  AND connection_epoch >= 0 AND relay_ordinal >= 0
  AND expires_at > created_at AND expires_at <= created_at + interval '24 hours'
  AND state IN ('prepared', 'offered', 'received', 'unknown', 'expired')
  AND (payload_ciphertext IS NULL OR octet_length(payload_ciphertext) <= 12582912)
  AND (state <> 'expired' OR payload_ciphertext IS NULL)
);

-- Admission provenance cannot be overwritten by a retry or another actor.
CREATE FUNCTION guard_t3_receipt_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.executor_id, NEW.environment_id, NEW.command_id, NEW.actor_reference,
      NEW.fingerprint, NEW.fingerprint_key_version)
    IS DISTINCT FROM ROW(OLD.executor_id, OLD.environment_id, OLD.command_id, OLD.actor_reference,
      OLD.fingerprint, OLD.fingerprint_key_version) THEN
    RAISE EXCEPTION 'T3_RECEIPT_IDENTITY_IMMUTABLE';
  END IF;
  IF OLD.source_sequence IS NOT NULL AND NEW.source_sequence IS DISTINCT FROM OLD.source_sequence THEN
    RAISE EXCEPTION 'T3_RECEIPT_SEQUENCE_IMMUTABLE';
  END IF;
  IF OLD.provider_observation_ref IS NOT NULL
    AND NEW.provider_observation_ref IS DISTINCT FROM OLD.provider_observation_ref THEN
    RAISE EXCEPTION 'T3_RECEIPT_PROVIDER_EVIDENCE_IMMUTABLE';
  END IF;
  IF OLD.vault_persistence_state = 'saved' AND (
    NEW.vault_persistence_state <> 'saved' OR NEW.security_secret_ids IS DISTINCT FROM OLD.security_secret_ids
    OR NEW.vault_bindings IS DISTINCT FROM OLD.vault_bindings
  ) THEN RAISE EXCEPTION 'T3_VAULT_REFERENCE_IMMUTABLE'; END IF;
  IF NEW.state <> OLD.state AND NOT (
    (OLD.state = 'prepared' AND NEW.state IN ('admitted', 'unknown', 'rejected'))
    OR (OLD.state = 'admitted' AND NEW.state IN ('provider_observed', 'unknown'))
    OR (OLD.state = 'unknown' AND NEW.state IN ('admitted', 'provider_observed', 'rejected'))
  ) THEN RAISE EXCEPTION 'T3_RECEIPT_TRANSITION_INVALID'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER t3_receipt_update BEFORE UPDATE ON executor_t3_command_receipts
  FOR EACH ROW EXECUTE FUNCTION guard_t3_receipt_update();

-- References are not proof of delivery or access grants. The Security service
-- still checks current selected-team scope and revocation before every use.
CREATE FUNCTION guard_t3_security_secret_refs() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.vault_persistence_state = 'saved' AND (
    NEW.vault_bindings IS NULL OR jsonb_array_length(NEW.vault_bindings) = 0
  ) THEN RAISE EXCEPTION 'T3_VAULT_RESULT_BINDING_REQUIRED'; END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(COALESCE(NEW.vault_bindings, '[]'::jsonb)) b
    WHERE jsonb_typeof(b) <> 'object' OR b - ARRAY['secretId', 'fieldId', 'answerIndex'] <> '{}'::jsonb
      OR NOT (b ?& ARRAY['secretId', 'fieldId', 'answerIndex'])
      OR jsonb_typeof(b->'secretId') <> 'string' OR jsonb_typeof(b->'fieldId') <> 'string'
      OR length(b->>'fieldId') = 0 OR jsonb_typeof(b->'answerIndex') <> 'number'
      OR (b->>'answerIndex')::numeric < 0 OR (b->>'answerIndex')::numeric > 9007199254740991
      OR (b->>'answerIndex')::numeric <> trunc((b->>'answerIndex')::numeric)
      OR NOT ((b->>'secretId')::uuid = ANY(NEW.security_secret_ids))
  ) THEN RAISE EXCEPTION 'T3_VAULT_RESULT_BINDING_INVALID'; END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(COALESCE(NEW.vault_bindings, '[]'::jsonb)) b
    GROUP BY b->>'fieldId', b->>'answerIndex' HAVING count(*) > 1
  ) THEN RAISE EXCEPTION 'T3_VAULT_RESULT_BINDING_DUPLICATE'; END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(NEW.security_secret_ids) ref(secret_id)
    WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(NEW.vault_bindings, '[]'::jsonb)) b
      WHERE (b->>'secretId')::uuid = ref.secret_id)
  ) THEN RAISE EXCEPTION 'T3_VAULT_RESULT_BINDING_REQUIRED'; END IF;
  -- Saved IDs are historical evidence. Explicit Security deletion/revocation
  -- must deny fresh use, while permitting an honest later delivery outcome.
  -- Validate existence/tenant when claiming references, never reinterpret them.
  IF TG_OP = 'INSERT' OR NEW.security_secret_ids IS DISTINCT FROM OLD.security_secret_ids THEN
    IF EXISTS (
      SELECT 1 FROM unnest(NEW.security_secret_ids) AS ref(secret_id)
      LEFT JOIN secrets s ON s.id = ref.secret_id
      JOIN executors e ON e.id = NEW.executor_id
      WHERE s.id IS NULL OR s.organization_id <> e.organization_id
    ) THEN RAISE EXCEPTION 'T3_SECURITY_SECRET_REFERENCE_INVALID'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER t3_security_secret_refs BEFORE INSERT OR UPDATE ON executor_t3_command_receipts
  FOR EACH ROW EXECUTE FUNCTION guard_t3_security_secret_refs();

CREATE FUNCTION guard_t3_source_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.executor_id, NEW.environment_id, NEW.thread_id, NEW.session_id, NEW.source_storage_key)
    IS DISTINCT FROM ROW(OLD.executor_id, OLD.environment_id, OLD.thread_id, OLD.session_id, OLD.source_storage_key) THEN
    RAISE EXCEPTION 'T3_SOURCE_IDENTITY_IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER t3_source_identity BEFORE UPDATE ON executor_t3_session_sources
  FOR EACH ROW EXECUTE FUNCTION guard_t3_source_identity();

CREATE FUNCTION guard_t3_environment_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.executor_id, NEW.environment_id) IS DISTINCT FROM ROW(OLD.executor_id, OLD.environment_id) THEN
    RAISE EXCEPTION 'T3_ENVIRONMENT_BINDING_IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER t3_environment_identity BEFORE UPDATE ON executor_t3_environments
  FOR EACH ROW EXECUTE FUNCTION guard_t3_environment_identity();
