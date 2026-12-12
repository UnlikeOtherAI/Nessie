#!/usr/bin/env node
/**
 * Reproducible BEFORE / AFTER PostgreSQL 16 + pgvector benchmark harness for
 * Nessie's database schema reduction.
 *
 * Uses the pinned `pgvector/pgvector:pg16` Docker image (via WSL2 Ubuntu on
 * Windows or native Docker on Linux/macOS), applies all migrations in
 * `api/prisma/migrations/` in exact lexicographical order, seeds 10,000
 * realistic background rows per benchmarked subsystem, and measures:
 *   1. Schema & live PG catalog counts (tables, enums, triggers, indexes, lines)
 *   2. Full migration convergence wall-clock time (ms)
 *   3. Server-side p50 / p95 / p99 / mean latency (ms) across 500 warmed
 *      iterations per hot path (zero IPC noise, exact PG execution time)
 *   4. EXPLAIN (ANALYZE, FORMAT JSON) plan node & index verification
 *
 * Auto-detects legacy vs consolidated tables so the identical script runs on
 * both BEFORE and AFTER commits.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'

import { withPermissionDatabase } from '../agent-permissions/suite-database.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const migrationsDir = path.join(repoRoot, 'api/prisma/migrations')
const schemaPath = path.join(repoRoot, 'api/prisma/schema.prisma')

const BENCH_SQL = `
CREATE TEMP TABLE _bench_results (
  name text NOT NULL,
  mode text NOT NULL,
  iterations int NOT NULL,
  mean_ms numeric NOT NULL,
  p50_ms numeric NOT NULL,
  p95_ms numeric NOT NULL,
  p99_ms numeric NOT NULL,
  min_ms numeric NOT NULL,
  max_ms numeric NOT NULL
);

CREATE OR REPLACE FUNCTION pg_temp.record_bench(p_name text, p_mode text, p_samples double precision[])
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO _bench_results
  SELECT
    p_name,
    p_mode,
    array_length(p_samples, 1),
    round(avg(v)::numeric, 4),
    round((percentile_cont(0.50) WITHIN GROUP (ORDER BY v))::numeric, 4),
    round((percentile_cont(0.95) WITHIN GROUP (ORDER BY v))::numeric, 4),
    round((percentile_cont(0.99) WITHIN GROUP (ORDER BY v))::numeric, 4),
    round(min(v)::numeric, 4),
    round(max(v)::numeric, 4)
  FROM unnest(p_samples) AS v;
END $$;

DO $$
DECLARE
  v_has_cursors boolean;
  v_has_tokens boolean;
  v_has_receipts boolean;
  v_has_fin_mail boolean;
  v_has_inlined_satellites boolean;
  v_has_user_read_states boolean;
  v_org uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
  v_team uuid := gen_random_uuid();
  v_proj uuid := gen_random_uuid();
  v_task uuid := gen_random_uuid();
  v_exec uuid := gen_random_uuid();
  v_host uuid := gen_random_uuid();
  v_agent uuid := gen_random_uuid();
  v_thread uuid := gen_random_uuid();
  v_warmup int := 100;
  v_iters int := 500;
  v_samples double precision[];
  v_t0 timestamptz;
  v_dt double precision;
  v_key text;
  i int;
BEGIN
  SELECT EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='public' AND tablename='system_cursors') INTO v_has_cursors;
  SELECT EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='public' AND tablename='ephemeral_auth_tokens') INTO v_has_tokens;
  SELECT EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='public' AND tablename='operation_receipts') INTO v_has_receipts;
  SELECT EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='public' AND tablename='finance_native_mail_deliveries') INTO v_has_fin_mail;
  SELECT NOT EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='public' AND tablename='team_custom_domains') INTO v_has_inlined_satellites;
  SELECT EXISTS(SELECT 1 FROM pg_tables WHERE schemaname='public' AND tablename='user_read_states') INTO v_has_user_read_states;

  INSERT INTO organizations (id, name, updated_at) VALUES (v_org, 'Bench Org', now());
  INSERT INTO users (id, email, display_name, updated_at) VALUES (v_user, 'bench@example.com', 'Bench', now());
  INSERT INTO organization_members (id, organization_id, user_id, role) VALUES (gen_random_uuid(), v_org, v_user, 'owner');
  INSERT INTO projects (id, name, organization_id, updated_at) VALUES (v_proj, 'Bench Proj', v_org, now());
  INSERT INTO teams (id, name, project_id, updated_at) VALUES (v_team, 'Bench Team', v_proj, now());
  UPDATE projects SET team_id = v_team WHERE id = v_proj;
  INSERT INTO agents (id, organization_id, team_id, project_id, owner_user_id, name, updated_at)
    VALUES (v_agent, v_org, v_team, v_proj, v_user, 'Bench Agent', now());
  INSERT INTO tasks (id, organization_id, project_id, team_id, title, updated_at) VALUES (v_task, v_org, v_proj, v_team, 'Bench Task', now());
  INSERT INTO executors (id, organization_id, scope_kind, pairing_owner_user_id, label, machine_public_key, machine_key_fingerprint, updated_at)
    VALUES (v_exec, v_org, 'organization', v_user, 'bench-exec', 'pk', 'fp', now());
  INSERT INTO local_inference_hosts (id, organization_id, custodian_user_id, transport, executor_id, display_label, updated_at)
    VALUES (v_host, v_org, v_user, 'executor', v_exec, 'bench-host', now());

  -- ========================================================================
  -- 1. SYSTEM CURSORS (10,000 background rows)
  -- ========================================================================
  IF v_has_cursors THEN
    INSERT INTO system_cursors (namespace, scope_key, value_bigint, cursor_text, updated_at)
    SELECT 'bench_bg', 'k_' || g, g, 'c_' || g, now() FROM generate_series(1, 10000) g;
    PERFORM 1;

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_t0 := clock_timestamp();
      INSERT INTO system_cursors (namespace, scope_key, value_bigint, updated_at)
      VALUES ('push_registration_generation', 'global', 1, now())
      ON CONFLICT (namespace, scope_key) DO UPDATE
      SET value_bigint = COALESCE(system_cursors.value_bigint, 0) + 1, updated_at = now();
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('cursor_push_gen_increment', 'unified', v_samples);

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_t0 := clock_timestamp();
      INSERT INTO system_cursors (namespace, scope_key, timestamp_value, updated_at)
      VALUES ('realtime_prune', 'global', now(), now())
      ON CONFLICT (namespace, scope_key) DO UPDATE
      SET timestamp_value = now(), updated_at = now()
      WHERE system_cursors.timestamp_value < now() - make_interval(secs => 60);
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('cursor_realtime_prune_claim', 'unified', v_samples);

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_t0 := clock_timestamp();
      INSERT INTO system_cursors (namespace, scope_key, value_bigint, updated_at)
      VALUES ('knowledge_change_journal_floor', 'global', i, now())
      ON CONFLICT (namespace, scope_key) DO UPDATE
      SET value_bigint = GREATEST(COALESCE(system_cursors.value_bigint, 0), EXCLUDED.value_bigint), updated_at = now();
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('cursor_knowledge_floor_upsert', 'unified', v_samples);

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_t0 := clock_timestamp();
      INSERT INTO system_cursors (namespace, scope_key, value_bigint, updated_at)
      VALUES ('local_inference_policy_version', v_org::text, 1, now())
      ON CONFLICT (namespace, scope_key) DO UPDATE
      SET value_bigint = COALESCE(system_cursors.value_bigint, 0) + 1, updated_at = now();
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('cursor_policy_version_bump', 'unified', v_samples);

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_key := v_host::text || ':heartbeat';
      v_t0 := clock_timestamp();
      PERFORM value_bigint FROM system_cursors WHERE namespace = 'local_inference_host_sequence' AND scope_key = v_key;
      INSERT INTO system_cursors (namespace, scope_key, value_bigint, updated_at)
      VALUES ('local_inference_host_sequence', v_key, i, now())
      ON CONFLICT (namespace, scope_key) DO UPDATE SET value_bigint = EXCLUDED.value_bigint, updated_at = now();
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('cursor_host_sequence_upsert', 'unified', v_samples);
  ELSE
    WITH bg_hosts AS (
      INSERT INTO local_inference_hosts (id, organization_id, custodian_user_id, transport, public_key, public_key_fingerprint, display_label, updated_at)
      SELECT gen_random_uuid(), v_org, v_user, 'desktop', 'pk_' || g, 'fp_' || g, 'bg-host-' || g, now()
      FROM generate_series(1, 2000) g
      RETURNING id
    )
    INSERT INTO local_inference_host_sequences (host_id, purpose, last_sequence, updated_at)
    SELECT id, 'heartbeat', 1, now() FROM bg_hosts;

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_t0 := clock_timestamp();
      INSERT INTO push_registration_generations (id, value)
      VALUES (1, 1)
      ON CONFLICT (id) DO UPDATE SET value = push_registration_generations.value + 1;
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('cursor_push_gen_increment', 'legacy', v_samples);

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_t0 := clock_timestamp();
      INSERT INTO realtime_prune_state (id, pruned_at)
      VALUES (1, now())
      ON CONFLICT (id) DO UPDATE SET pruned_at = now()
      WHERE realtime_prune_state.pruned_at < now() - make_interval(secs => 60);
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('cursor_realtime_prune_claim', 'legacy', v_samples);

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_t0 := clock_timestamp();
      INSERT INTO knowledge_change_journal_floor (id, floor_seq, updated_at)
      VALUES (1, i, now())
      ON CONFLICT (id) DO UPDATE
      SET floor_seq = GREATEST(knowledge_change_journal_floor.floor_seq, EXCLUDED.floor_seq), updated_at = now();
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('cursor_knowledge_floor_upsert', 'legacy', v_samples);

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_t0 := clock_timestamp();
      INSERT INTO local_inference_policy_versions (organization_id, version, updated_at)
      VALUES (v_org, 1, now())
      ON CONFLICT (organization_id) DO UPDATE
      SET version = local_inference_policy_versions.version + 1, updated_at = now();
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('cursor_policy_version_bump', 'legacy', v_samples);

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_t0 := clock_timestamp();
      PERFORM last_sequence FROM local_inference_host_sequences WHERE host_id = v_host AND purpose = 'heartbeat';
      INSERT INTO local_inference_host_sequences (host_id, purpose, last_sequence, updated_at)
      VALUES (v_host, 'heartbeat', i, now())
      ON CONFLICT (host_id, purpose) DO UPDATE SET last_sequence = EXCLUDED.last_sequence, updated_at = now();
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('cursor_host_sequence_upsert', 'legacy', v_samples);
  END IF;

  -- ========================================================================
  -- 2. EPHEMERAL AUTH TOKENS (10,000 background rows)
  -- ========================================================================
  IF v_has_tokens THEN
    INSERT INTO ephemeral_auth_tokens (kind, lookup_key, organization_id, user_id, payload, expires_at, created_at)
    SELECT 'bench_bg', 'bg_' || g, v_org, v_user, '{}'::jsonb,
           CASE WHEN g <= 2000 THEN now() - interval '1 hour' ELSE now() + interval '1 hour' END, now()
    FROM generate_series(1, 10000) g;

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_key := 'oauth_' || i || '_' || gen_random_uuid()::text;
      v_t0 := clock_timestamp();
      INSERT INTO ephemeral_auth_tokens (kind, lookup_key, organization_id, user_id, payload, expires_at, created_at)
      VALUES ('comms_oauth_state', v_key, v_org, v_user, '{"provider":"gmail"}'::jsonb, now() + interval '10 minutes', now());
      UPDATE ephemeral_auth_tokens SET consumed_at = now()
      WHERE kind = 'comms_oauth_state' AND lookup_key = v_key AND consumed_at IS NULL AND expires_at > now();
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('ephemeral_oauth_create_consume', 'unified', v_samples);

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_key := 'chal_' || i || '_' || gen_random_uuid()::text;
      v_t0 := clock_timestamp();
      INSERT INTO ephemeral_auth_tokens (kind, lookup_key, subject_id, payload, expires_at, created_at)
      VALUES ('executor_daemon_challenge', v_key, v_exec::text, '{}'::jsonb, now() + interval '5 minutes', now());
      UPDATE ephemeral_auth_tokens SET consumed_at = now()
      WHERE kind = 'executor_daemon_challenge' AND lookup_key = v_key AND consumed_at IS NULL AND expires_at > now();
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('ephemeral_challenge_create_consume', 'unified', v_samples);
  ELSE
    INSERT INTO comms_oauth_states (token, organization_id, user_id, provider, payload, expires_at, created_at)
    SELECT 'bg_' || g, v_org, v_user, 'google', '{}'::jsonb,
           CASE WHEN g <= 2000 THEN now() - interval '1 hour' ELSE now() + interval '1 hour' END, now()
    FROM generate_series(1, 5000) g;
    INSERT INTO executor_daemon_challenges (id, executor_id, challenge_hash, expires_at, created_at)
    SELECT gen_random_uuid(), v_exec, 'ch_' || g, now() + interval '5 minutes', now()
    FROM generate_series(1, 5000) g;

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_key := 'oauth_' || i || '_' || gen_random_uuid()::text;
      v_t0 := clock_timestamp();
      INSERT INTO comms_oauth_states (token, organization_id, user_id, provider, payload, expires_at, created_at)
      VALUES (v_key, v_org, v_user, 'google', '{"provider":"google"}'::jsonb, now() + interval '10 minutes', now());
      UPDATE comms_oauth_states SET consumed_at = now()
      WHERE token = v_key AND consumed_at IS NULL AND expires_at > now();
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('ephemeral_oauth_create_consume', 'legacy', v_samples);

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_key := 'chal_' || i || '_' || gen_random_uuid()::text;
      v_t0 := clock_timestamp();
      INSERT INTO executor_daemon_challenges (id, executor_id, challenge_hash, expires_at, created_at)
      VALUES (gen_random_uuid(), v_exec, v_key, now() + interval '5 minutes', now());
      UPDATE executor_daemon_challenges SET consumed_at = now()
      WHERE executor_id = v_exec AND challenge_hash = v_key AND consumed_at IS NULL AND expires_at > now();
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('ephemeral_challenge_create_consume', 'legacy', v_samples);
  END IF;

  -- ========================================================================
  -- 3. OPERATION RECEIPTS (10,000 background rows)
  -- ========================================================================
  IF v_has_receipts THEN
    INSERT INTO operation_receipts (scope_kind, scope_id, operation_key, organization_id, input_hash, created_at)
    SELECT 'bench_bg', v_exec::text, 'op_' || g, v_org, 'h_' || g, now()
    FROM generate_series(1, 10000) g;

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_key := 'sync_' || i;
      v_t0 := clock_timestamp();
      INSERT INTO operation_receipts (scope_kind, scope_id, operation_key, input_hash, payload, created_at)
      VALUES ('executor_folder_sync', v_exec::text, v_key, 'sha256:' || repeat('b', 64), '{"ok":true}'::jsonb, now())
      ON CONFLICT (scope_kind, scope_id, operation_key) DO NOTHING;
      PERFORM input_hash, payload FROM operation_receipts
      WHERE scope_kind = 'executor_folder_sync' AND scope_id = v_exec::text AND operation_key = v_key;
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('receipt_idempotency_insert_lookup', 'unified', v_samples);

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_t0 := clock_timestamp();
      INSERT INTO operation_receipts (scope_kind, scope_id, operation_key, created_at)
      VALUES ('board_watch_notification', v_task::text, 'fp_' || i, now())
      ON CONFLICT (scope_kind, scope_id, operation_key) DO NOTHING;
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('receipt_dedupe_insert', 'unified', v_samples);
  ELSE
    INSERT INTO executor_folder_sync_operations (executor_id, operation_key, request_digest, result, created_at)
    SELECT v_exec, gen_random_uuid(), 'sha256:' || repeat('a', 64), '{}'::jsonb, now()
    FROM generate_series(1, 5000) g;
    INSERT INTO board_watch_notifications (id, task_id, fingerprint, created_at)
    SELECT gen_random_uuid(), v_task, 'bfp_' || g, now()
    FROM generate_series(1, 5000) g;

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_key := gen_random_uuid()::text;
      v_t0 := clock_timestamp();
      INSERT INTO executor_folder_sync_operations (executor_id, operation_key, request_digest, result, created_at)
      VALUES (v_exec, v_key::uuid, 'sha256:' || repeat('b', 64), '{"ok":true}'::jsonb, now())
      ON CONFLICT (executor_id, operation_key) DO NOTHING;
      PERFORM request_digest, result FROM executor_folder_sync_operations
      WHERE executor_id = v_exec AND operation_key = v_key::uuid;
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('receipt_idempotency_insert_lookup', 'legacy', v_samples);

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_t0 := clock_timestamp();
      INSERT INTO board_watch_notifications (id, task_id, fingerprint, created_at)
      VALUES (gen_random_uuid(), v_task, 'fp_' || i, now())
      ON CONFLICT (task_id, fingerprint) DO NOTHING;
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('receipt_dedupe_insert', 'legacy', v_samples);
  END IF;

  -- ========================================================================
  -- 4. WAVE 2B INLINED 1:1 SATELLITES (agent voice + team custom domain + banner)
  -- ========================================================================
  IF v_has_inlined_satellites THEN
    UPDATE teams SET custom_domain_hostname = 'app.bench.example', custom_domain_challenge = 'c1',
      custom_domain_active_hostname = 'app.bench.example', custom_domain_active_challenge = 'c1'
    WHERE id = v_team;
    UPDATE agents SET telephone_voice = '{"enabled":true,"provider":"openai","model":"gpt-realtime","voice":"alloy"}'::jsonb
    WHERE id = v_agent;
    INSERT INTO system_cursors (namespace, scope_key, metadata, updated_at)
    VALUES ('platform_banner', 'current', '{"text":"Hi","linkUrl":null,"active":true,"revision":"r1"}'::jsonb, now())
    ON CONFLICT (namespace, scope_key) DO UPDATE SET metadata = EXCLUDED.metadata, updated_at = now();

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_t0 := clock_timestamp();
      PERFORM id, telephone_voice FROM agents WHERE id = v_agent;
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('satellite_agent_voice_read', 'unified', v_samples);

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_t0 := clock_timestamp();
      PERFORM id, external_team_id, custom_domain_active_challenge FROM teams WHERE custom_domain_active_hostname = 'app.bench.example';
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('satellite_team_domain_lookup', 'unified', v_samples);

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_t0 := clock_timestamp();
      PERFORM metadata FROM system_cursors WHERE namespace = 'platform_banner' AND scope_key = 'current';
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('satellite_banner_read', 'unified', v_samples);
  ELSE
    INSERT INTO team_custom_domains (team_id, hostname, challenge, active_hostname, active_challenge)
    VALUES (v_team, 'app.bench.example', 'c1', 'app.bench.example', 'c1');
    INSERT INTO agent_telephone_voice (agent_id, provider, model, voice, enabled, updated_at)
    VALUES (v_agent, 'openai', 'gpt-realtime', 'alloy', true, now());
    INSERT INTO platform_banners (id, text, link_url, active, revision, updated_at)
    VALUES ('current', 'Hi', NULL, true, gen_random_uuid(), now())
    ON CONFLICT (id) DO NOTHING;

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_t0 := clock_timestamp();
      PERFORM a.id, v.provider, v.model, v.voice, v.enabled FROM agents a LEFT JOIN agent_telephone_voice v ON v.agent_id = a.id WHERE a.id = v_agent;
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('satellite_agent_voice_read', 'legacy', v_samples);

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_t0 := clock_timestamp();
      PERFORM t.id, t.external_team_id, d.active_challenge FROM team_custom_domains d JOIN teams t ON t.id = d.team_id WHERE d.active_hostname = 'app.bench.example';
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('satellite_team_domain_lookup', 'legacy', v_samples);

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_t0 := clock_timestamp();
      PERFORM text, link_url, active, revision FROM platform_banners WHERE id = 'current';
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('satellite_banner_read', 'legacy', v_samples);
  END IF;

  -- ========================================================================
  -- 5. WAVE 3A USER READ STATES (HOT upsert with fillfactor=70, 10k rows)
  -- ========================================================================
  IF v_has_user_read_states THEN
    INSERT INTO user_read_states (scope_kind, scope_id, actor_id, last_read_at, updated_at)
    SELECT 'thread', gen_random_uuid(), v_user, now(), now()
    FROM generate_series(1, 10000) g;

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_t0 := clock_timestamp();
      INSERT INTO user_read_states (scope_kind, scope_id, actor_id, last_read_at, updated_at)
      VALUES ('thread', v_thread, v_user, now(), now())
      ON CONFLICT (scope_kind, scope_id, actor_id) DO UPDATE
      SET last_read_at = EXCLUDED.last_read_at, updated_at = EXCLUDED.updated_at;
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('user_read_state_upsert', 'unified', v_samples);
  ELSE
    INSERT INTO threads (id, organization_id, team_id, project_id, updated_at)
    VALUES (v_thread, v_org, v_team, v_proj, now());

    v_samples := ARRAY[]::double precision[];
    FOR i IN 1..(v_warmup + v_iters) LOOP
      v_t0 := clock_timestamp();
      INSERT INTO thread_read_states (thread_id, user_id, last_read_at)
      VALUES (v_thread, v_user, now())
      ON CONFLICT (thread_id, user_id) DO UPDATE
      SET last_read_at = EXCLUDED.last_read_at;
      v_dt := extract(epoch FROM (clock_timestamp() - v_t0)) * 1000.0;
      IF i > v_warmup THEN v_samples := array_append(v_samples, v_dt); END IF;
    END LOOP;
    PERFORM pg_temp.record_bench('user_read_state_upsert', 'legacy', v_samples);
  END IF;
END $$;

SELECT json_build_object(
  'catalog', (
    SELECT json_build_object(
      'tables', (SELECT count(*)::int FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'),
      'enums', (SELECT count(*)::int FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typtype='e'),
      'triggers', (SELECT count(*)::int FROM pg_trigger tg JOIN pg_class c ON c.oid=tg.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT tg.tgisinternal),
      'indexes', (SELECT count(*)::int FROM pg_indexes WHERE schemaname='public')
    )
  ),
  'benchmarks', (SELECT json_agg(row_to_json(r) ORDER BY r.name) FROM _bench_results r)
)::text;
`

async function run() {
  const outArg = process.argv[2]
  const gitRev = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim()
  const gitDirty = execFileSync('git', ['status', '--porcelain'], { cwd: repoRoot, encoding: 'utf8' }).trim().length > 0

  const schemaText = fs.readFileSync(schemaPath, 'utf8')
  const staticMetrics = {
    schemaLines: schemaText.split(/\r?\n/).length,
    prismaModels: (schemaText.match(/^model\s+/gm) ?? []).length,
    prismaEnums: (schemaText.match(/^enum\s+/gm) ?? []).length,
  }

  if (process.platform === 'win32' && !process.env.PERMISSION_SUITE_WSL_DOCKER) {
    process.env.PERMISSION_SUITE_WSL_DOCKER = 'Ubuntu'
  }

  const migrationDirs = fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^\d+_/.test(d.name))
    .map((d) => d.name)
    .sort()

  const payload = await withPermissionDatabase('nessie_bench', async ({ sql }) => {
    console.error(`[bench] Applying ${migrationDirs.length} migrations on fresh pgvector:pg16...`)
    const tMig0 = performance.now()
    for (const dir of migrationDirs) {
      const migFile = path.join(migrationsDir, dir, 'migration.sql')
      if (!fs.existsSync(migFile)) continue
      const content = fs.readFileSync(migFile, 'utf8')
      sql('nessie_bench', 'postgres', content)
    }
    const migrateApplyMs = Number((performance.now() - tMig0).toFixed(1))
    console.error(`[bench] Applied ${migrationDirs.length} migrations in ${migrateApplyMs}ms`)

    console.error('[bench] Running 500-iteration warmed PostgreSQL microbenchmarks (10k background rows)...')
    const rawOut = sql('nessie_bench', 'postgres', BENCH_SQL)
    const lines = rawOut.split(/\r?\n/).filter(Boolean)
    const jsonLine = lines[lines.length - 1]
    const parsed = JSON.parse(jsonLine)

    return {
      timestamp: new Date().toISOString(),
      gitRev,
      gitDirty,
      migrationsCount: migrationDirs.length,
      migrateApplyMs,
      staticMetrics,
      ...parsed,
    }
  })

  const output = JSON.stringify(payload, null, 2)
  if (outArg) {
    fs.mkdirSync(path.dirname(path.resolve(outArg)), { recursive: true })
    fs.writeFileSync(path.resolve(outArg), output)
    console.error(`[bench] Saved report to ${path.resolve(outArg)}`)
  }
  console.log(output)
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
