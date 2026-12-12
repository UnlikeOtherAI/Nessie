// Invocation receipts (docs/plans/2026-10-12-run-liveness-and-ownership.md, D5 and I6):
// the `run_invocations` row and its vocabulary. The table is the authority for
// one physical invocation's ownership and outcome; the root's aggregate
// allowance stays in `runs.goal_budget_state`.
//
// The types live here, below `@nessie/team-admin`, because both sides of a run's
// ending read them: the budget arithmetic in `@nessie/team-admin` writes the
// rows, and the recovery predicates and terminal follow-up — `@nessie/db` and
// the worker — close a run's outstanding rows. `@nessie/db` cannot depend on
// `@nessie/team-admin` (the dependency runs the other way), so the shared
// vocabulary sits at the lower layer.

/**
 * An invocation's state:
 *
 * - `reserved`: reserved by its executor epoch and not yet settled. Settling it
 *   requires that epoch.
 * - `confirmed`: settled with its actual usage (from the provider's report, a
 *   local attempt receipt or the tool's result).
 * - `unused`: settled with no usage — the provider answered with an error that
 *   reported none, or the call never left.
 * - `closed_unknown`: its outcome can never be learned (a transport loss after
 *   sending, an abandoned epoch with no evidence). It keeps its reserved amounts
 *   as conservative liability, forbids replay, and does not block unrelated
 *   runs on the same root. A late settle from a fenced epoch only enriches its
 *   actual usage; it never changes the state.
 */
export const RUN_INVOCATION_STATES = ['reserved', 'confirmed', 'unused', 'closed_unknown'] as const
export type RunInvocationState = (typeof RUN_INVOCATION_STATES)[number]

/** Settled states: every state but `reserved`. */
export type RunInvocationSettledState = Exclude<RunInvocationState, 'reserved'>

export const RUN_INVOCATION_KINDS = ['inference', 'tool'] as const
export type RunInvocationKind = (typeof RUN_INVOCATION_KINDS)[number]

/**
 * What can settle a row once its epoch is gone (stored as `evidence_kind` +
 * `evidence_key`):
 *
 * - `provider_invocation`: the cloud provider's invocation id, settled from the
 *   provider ledger.
 * - `local_attempt`: the local-inference deterministic attempt id, settled from
 *   its attempt receipt; a still-live attempt of this run is adopted or
 *   cancelled before re-dispatch.
 * - `tool_effect`: the `run_tool_effects` row id, from which the tool answers.
 */
export type RunInvocationEvidence =
  | { kind: 'provider_invocation'; providerInvocationId: string }
  | { kind: 'local_attempt'; attemptId: string }
  | { kind: 'tool_effect'; toolEffectId: string }
export type RunInvocationEvidenceKind = RunInvocationEvidence['kind']

/** Usage as the budget counts it: the same four measures as a reservation. */
export type RunInvocationUsage = {
  activeMs: bigint
  calls: number
  tokens: bigint
  toolCalls: number
}

/** One `run_invocations` row, as Postgres holds it (snake_case, from a raw query). */
export type RunInvocationRow = {
  /** The existing reservation id: `inference:<runId>:<invocationId>` or `tool:<runId>:<toolCallId>`. */
  id: string
  root_run_id: string
  run_id: string
  /** The epoch that reserved it; null only for a legacy reservation migrated without one. */
  executor_token: string | null
  kind: RunInvocationKind
  state: RunInvocationState
  /** Null: unbounded tokens. */
  reserved_tokens: bigint | null
  reserved_calls: number
  reserved_tool_calls: number
  /** Null: unbounded active time. */
  reserved_active_ms: bigint | null
  orchestration: boolean
  evidence_kind: RunInvocationEvidenceKind | null
  evidence_key: string | null
  /** Set when an executor abandons the row (a drain hand-back); read by reconciliation. */
  reconcile_after: Date | null
  actual_tokens: bigint | null
  actual_calls: number | null
  actual_tool_calls: number | null
  actual_active_ms: bigint | null
  /** Why a row was closed unknown: set only with `closed_unknown`. */
  closed_reason: string | null
  created_at: Date
  /** Null exactly while `reserved`. */
  settled_at: Date | null
  updated_at: Date
}

/** The single column that stores each evidence kind's key. */
export const runInvocationEvidenceKey = (evidence: RunInvocationEvidence): string => {
  switch (evidence.kind) {
    case 'provider_invocation': return evidence.providerInvocationId
    case 'local_attempt': return evidence.attemptId
    case 'tool_effect': return evidence.toolEffectId
  }
}

/** Read a row's evidence columns back into the typed union; null when it has none. */
export const readRunInvocationEvidence = (
  row: Pick<RunInvocationRow, 'evidence_kind' | 'evidence_key'>,
): RunInvocationEvidence | null => {
  if (row.evidence_kind === null || row.evidence_key === null) return null
  switch (row.evidence_kind) {
    case 'provider_invocation': return { kind: 'provider_invocation', providerInvocationId: row.evidence_key }
    case 'local_attempt': return { kind: 'local_attempt', attemptId: row.evidence_key }
    case 'tool_effect': return { kind: 'tool_effect', toolEffectId: row.evidence_key }
  }
}
