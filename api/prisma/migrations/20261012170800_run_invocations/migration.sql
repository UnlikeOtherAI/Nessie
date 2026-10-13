-- Invocation receipts (docs/plans/2026-10-12-run-liveness-and-ownership.md, D5, I6).
--
-- One row per physical inference or tool invocation charged to a root budget,
-- owned by the executor epoch that reserved it. The aggregate allowance stays in
-- `runs.goal_budget_state`; the per-invocation state that used to live in its
-- `reservations` array moves here, so a takeover reads only this run's own
-- unsettled rows and an unknown outcome stops blocking the whole root.
--
-- `id` is the existing reservation id (`inference:<runId>:<invocationId>`,
-- `tool:<runId>:<toolCallId>`). `executor_token` is the epoch that reserved it
-- (null only for a legacy reservation migrated without one). Reserved amounts
-- are null for unbounded work. `evidence_kind`/`evidence_key` name what can
-- settle the row later: a cloud provider's invocation id, a local deterministic
-- attempt id, or a tool-effect row. `reconcile_after` is set on rows an
-- executor abandons (a drain hand-back) and read by the reconciliation path.
-- Types: `RunInvocationRow` in `packages/db/src/run-invocations.ts`.
--
-- A new table is unread by the previous release, which keeps reading and
-- writing the JSON; nothing writes this table until the budget tranche ships.
CREATE TABLE run_invocations (
  id text PRIMARY KEY,
  root_run_id uuid NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  run_id uuid NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  executor_token uuid,
  kind text NOT NULL CHECK (kind IN ('inference', 'tool')),
  state text NOT NULL DEFAULT 'reserved'
    CHECK (state IN ('reserved', 'confirmed', 'unused', 'closed_unknown')),
  reserved_tokens bigint CHECK (reserved_tokens >= 0),
  reserved_calls integer NOT NULL DEFAULT 0 CHECK (reserved_calls >= 0),
  reserved_tool_calls integer NOT NULL DEFAULT 0 CHECK (reserved_tool_calls >= 0),
  reserved_active_ms bigint CHECK (reserved_active_ms >= 0),
  orchestration boolean NOT NULL DEFAULT false,
  evidence_kind text CHECK (evidence_kind IN ('provider_invocation', 'local_attempt', 'tool_effect')),
  evidence_key text,
  reconcile_after timestamptz,
  actual_tokens bigint CHECK (actual_tokens >= 0),
  actual_calls integer CHECK (actual_calls >= 0),
  actual_tool_calls integer CHECK (actual_tool_calls >= 0),
  actual_active_ms bigint CHECK (actual_active_ms >= 0),
  closed_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT run_invocations_evidence_check CHECK ((evidence_kind IS NULL) = (evidence_key IS NULL)),
  CONSTRAINT run_invocations_settled_check CHECK ((state = 'reserved') = (settled_at IS NULL)),
  CONSTRAINT run_invocations_closed_reason_check CHECK (state = 'closed_unknown' OR closed_reason IS NULL)
);

-- A run's own invocations (takeover reconciliation, hand-back) and the
-- cascade when a run is deleted.
CREATE INDEX run_invocations_run_id_idx ON run_invocations (run_id);
-- A root's invocations (its unknown liability) and the cascade from the root.
CREATE INDEX run_invocations_root_run_id_idx ON run_invocations (root_run_id);
-- Unsettled rows only: what reconciliation reads, oldest abandonment first.
CREATE INDEX run_invocations_unsettled_idx ON run_invocations (reconcile_after, run_id)
  WHERE state = 'reserved';
