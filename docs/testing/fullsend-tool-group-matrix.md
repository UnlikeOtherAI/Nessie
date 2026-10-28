# FullSend fixed tool-group matrix

The code-owned bank contains 26 cases, six variants, three exact model presets
and two repeats: **936 planned trials**. A plan is not evidence of inference.
This evaluates catalog navigation and the first active operation choice; it
never dispatches an application, connector or executor handler. Real handler
execution and the full worker loop remain `NOT_RUN`.

`@nessie/worker/tool-groups` exports `getToolGroupEvaluationManifest()`,
`selectToolGroupTrials()`, `validateToolGroupTrialSelector()` and
`evaluateToolGroupTrial()`. The fixed bank lives in
[`worker/src/evaluation/tool-groups`](../../worker/src/evaluation/tool-groups).
The CLI remains in `worker/test-harness/tool-group-evaluation`.

Every request selects only `bankHash`, `caseId`, `variantId`, `modelPreset`,
`repeat` and a deterministic UUID `trialId`. The server reconstructs the exact
prompt and catalog. The bank hash includes the case-bank hash, catalog hash,
protocol, settings and exact models. Changed content changes trial identities.
An altered hash, unknown selector or mismatched trial ID is rejected before
inference. There is no prompt, message, tool schema, endpoint or credential input.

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

`evaluateToolGroupTrial({ selector, infer, recordEvent })` requires a fresh
authorized inference adapter and an asynchronous durable event writer. It waits
for `inference_started` before each provider call and records the terminal
receipt IDs or typed failure afterward. A journal failure stops the evaluator.
The caller persists the final result before reporting completion. Each trial
has at most eight calls, with medium effort and 2,048 output tokens per call.
Provider-specific emitted settings require their own adapter evidence.

Record failures, model mismatches, incomplete receipts and additional proposed
operations alongside successful selections. No automatic retries or replacement
models are permitted. Keep group discovery, pre-adapter schema exposure,
operation selection, worker handoff, scope review and functional acceptance
separate. A correct tool count or a model's claim of completion cannot pass the
real task.

The machine-only export provides no HTTP route or credential handling. Its
authenticated API/session transport and persisted claim implementation must be
reviewed separately before live execution. No live inference was run while
implementing this contract.
