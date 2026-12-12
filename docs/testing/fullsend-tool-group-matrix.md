# FullSend fixed tool-group matrix

The code-owned bank contains 26 cases, six variants, three exact model presets
and two repeats: **936 planned trials**. A plan is not evidence of inference.
This evaluates catalog navigation and the first active operation choice; it
never dispatches an application, connector or executor handler. Real handler
execution and the full worker loop remain `NOT_RUN`.

New experiments use server-composed `core-v1` and `heldout-v1` suites, with the
actual [versioned structural rubric](tool-group-scoring.md) pinned separately
from bank identity. The original 936 receipts and historical grades remain
immutable. [Focused gates](agent-reliability-focused-gates.md) verify composition
and readiness without paid inference.

`@nessie/worker/tool-groups` exports `getToolGroupEvaluationManifest()`,
`selectToolGroupTrials()`, `validateToolGroupTrialSelector()`,
`evaluateToolGroupTrial()` and `runToolGroupEvaluationBatch()`. The fixed bank lives in
[`worker/src/evaluation/tool-groups`](../../worker/src/evaluation/tool-groups).
The CLI remains in `worker/test-harness/tool-group-evaluation`.

Compiled campaign composition uses `createToolGroupEvaluationSuite` to bind a
manifest, selector validator and evaluator to one code-owned definition. The
shared implementation takes cases, completed setup, settings and frozen rubric
metadata. It preserves this core bank's serialization and behavior while
supporting the separate [312-selector held-out bank](tool-group-heldout-evaluation.md).
Suite validators reject selectors from the other bank before journal or
inference activity. Both suites use the current catalog fingerprint; changing
a suite label never substitutes for hashing its actual compiled inputs.

Every request selects only `bankHash`, `caseId`, `variantId`, `modelPreset`,
`repeat` and a deterministic UUID `trialId`. The server reconstructs the exact
prompt and catalog. The bank hash includes the case-bank hash, catalog hash,
shared fixture setup content/version/hash, protocol, settings and exact models.
Changed content changes trial identities.
An altered hash, unknown selector or mismatched trial ID is rejected before
inference. There is no prompt, message, tool schema, endpoint or credential input.

The code-owned [`fixture-setup.ts`](../../worker/src/evaluation/tool-groups/fixture-setup.ts)
supplies the same setup to every case, language, model and repeat in the initial
system context. It contains fictional selected-team and workbook UUIDs, completed
Stock sheet/range inspection, completed browser-connection preparation, the
opaque DeepCRM Mira record reference, and the Clients/social channel endpoint
IDs. It contains no operation IDs or case-specific selection hints. These facts
are synthetic task data; they never confer FullSend identity, permissions or
billing authority. No requested cell values, customer records or page contents
are supplied as answers.

The manifest, trial results and both CLI plans retain `fixtureSetup` with its
`version`, `content` and SHA-256 `hash`. Setup changes therefore invalidate the
previous bank and trial IDs before inference. Batch receipt matching also checks
the returned setup against the selected bank. The spreadsheet case starts after
workbook resolution and structure inspection; its first active operation is the
requested cell read, using separate workbook, sheet and range arguments.

| Preset | Service | Exact model |
| --- | --- | --- |
| `deepseek-flash` | `deepseek` | `deepseek-flash` |
| `qwen3.8-27b` | `alibaba` | `qwen3.8-27b` |
| `anthropic/claude-haiku-5.5` | `vercel` | `anthropic/claude-haiku-5.5` |

The authenticated transport must durably claim the selected team, caller and
trial before entering `evaluateToolGroupTrial`. Repeated requests return the
saved terminal result or an unresolved/busy state; they cannot dispatch another
attempt. An unresolved claim is not an invitation to retry. The normal selected
team authority, Ledger signer, funding admission and usage recording remain the
transport's responsibility. The pure evaluator cannot mint authority.

`evaluateToolGroupTrial({ selector, executionId, infer, recordEvent })` requires a fresh
authorized inference adapter and an asynchronous durable event writer. It waits
for `inference_started` before each provider call and records the terminal
receipt IDs or typed failure afterward. A journal failure stops the evaluator.
The mandatory `executionId` is the server-owned UUID of the persisted scoped
claim, never a public request field. Provider request identities hash that UUID,
the fixed trial ID and turn. Different teams or callers cannot share provider
request IDs merely by selecting the same fixture. Events and results retain the
claim UUID; readback of one claim retains its stable identity.
The caller persists the final result before reporting completion. Each trial
has at most eight calls, with medium effort and 2,048 output tokens per call:
16,384 requested output tokens per trial. The transport must admit that finite
ceiling before spending.
Provider-specific emitted settings require their own adapter evidence.

Record failures, model mismatches, incomplete receipts and additional proposed
operations alongside successful selections. No automatic retries or replacement
models are permitted. Keep group discovery, pre-adapter schema exposure,
operation selection, worker handoff, scope review and functional acceptance
separate. A correct tool count or a model's claim of completion cannot pass the
real task.

The pure batch driver requires `execute: true`, an authorized adapter and a
durable claim journal. Without that flag it returns a plan and never touches
the adapter or journal. Its default limit is one trial. It executes sequentially,
replays completed results from the journal, and holds unresolved attempts.
Provider failures, model mismatches and output limits stop the batch, including
when encountered on resume. A lost transport response remains unknown until
the authoritative product receipt is reconciled; it is never automatically
resubmitted. The journal's `complete` must persist before it resolves.

`ToolGroupEvaluationResult` also accepts a minimal `transport_error` record:
the fixed selector, scoped execution UUID and typed `transportFailure.stage`
and `code`. Local authority, budget, capability, journal or usage faults can
occur before a probe exists; they must not invent successful probe fields or
be presented as model rejection. A full probe may retain `probeStop` and
`probeProviderFailure` separately. The driver preserves the local failure and
holds on it, including readback on resume. Any non-null usage uncertainty also
holds the batch even when the raw probe ended normally. Normal probe results
still require complete fixture, bank and catalog identity checks.

An unrecognized runtime stop value holds as `unknown_stop`, is fenced in the
journal and cannot advance or automatically redispatch. Unknown metering and
local transport failures never count as successful model-selection evidence.

Batch output `remaining` counts selectors outside the bounded plan.
`uncompletedPlanned` counts planned selectors without a terminal journal result,
including the held attempt. Neither count implies that selected trials ran or
succeeded; inspect `completed`, its stop reasons, and `held`. Journal instances
must bind the same selected-team and caller namespace as the authenticated
transport; a globally deterministic fixture ID is not an authorization scope.

`selectToolGroupTrials({ partition: { index, count } })` returns disjoint stable
partitions. Twenty partitions cover the same 936 identities once; they do not
authorize twenty simultaneous provider calls. The orchestrator controls actual
inference concurrency and readiness separately.

Inspect one selected trial without a provider or credential:

```sh
pnpm exec turbo run eval:tool-group-matrix --filter=@nessie/worker -- --model qwen3.8-27b --case builtin-todos --variant cs-natural --limit 1
```

The matrix CLI only plans and exports selectors; it has no live-run flag,
credential input or direct-provider adapter. `eval:tool-groups` remains the
separate operator-supplied-endpoint probe; it cannot establish FullSend authority.
Retain the plan and returned product receipts as durable evaluation artifacts
with source revision, bank hashes and selected team. Include post-deployment
results in the implementation PR's evidence rather than opening a results-only PR.

The focused `test:tool-groups` Turbo gate includes deterministic plan identity,
partition coverage, fixed-input rejection, event ordering, failed-receipt
sanitization, replay, unknown-acceptance fencing and returned-identity checks.
It also covers identical setup across all six variants and both repeats,
required fictional references/preparation, absence of operation-name hints,
setup-dependent bank identity, and fixture metadata in trial/CLI output.
No provider or database connection is needed by these contracts. Export
`DATABASE_URL` and use the repository's normal Turbo path so dependencies match.

The machine-only export provides no HTTP route or credential handling. Its
authenticated API/session transport and persisted claim implementation must be
reviewed separately before live execution. No live inference was run while
implementing this contract.
