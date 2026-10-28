# Authenticated fixed-bank evaluation transport

The tool-selection bank has a machine-only doorway on **Admin → AI models**
(`/admin/models`). Native page-defined WebMCP tools call the normal application
API through the page's current signed-in selected-team client. No evaluation
button, product screen, general chat endpoint or new MCP bearer scope is added.
The existing `POST /api/inference/models/test` continues to send `Hi` unchanged.

The deliberate machine-only decision keeps a maintainer experiment out of the
member workflow. Its home is the Models page, beside the existing billed model
test. The [bank guide](tool-group-language-evaluation.md) owns what the fixture
measures. It is a synthetic selection probe: real business handlers, customer
records, connected accounts and executors are never dispatched. A completed
probe is not a successful real task, and pre-adapter schema snapshots do not
prove what reached the provider wire.

## Contract

| Page tool | Application endpoint | Effect |
| --- | --- | --- |
| `tool_group_evaluation_manifest` | `GET /api/inference/tool-group-evaluations/manifest` | Read the compiled plan, bank/catalog hashes, settings and exact stable selectors; no inference |
| `tool_group_evaluation_trial` | `POST /api/inference/tool-group-evaluations/trials` | Claim and evaluate one fixed selector, or read its existing receipt |
| `tool_group_evaluation_result` | `GET /api/inference/tool-group-evaluations/trials/:trialId` | Read an owned receipt without inference or new billing admission |

The only trial input is `{bankHash, caseId, variantId, modelPreset, repeat,
trialId}`. Unknown fields are rejected. The worker's public `./tool-groups`
fixture export reconstructs the prompt and catalog and verifies the exact
deterministic trial UUID, current bank hash, case, variant, repeat and preset.
The public schema admits only `deepseek-flash`, `qwen3.8-27b` and
`anthropic/claude-haiku-5.5`, with repeats 1 or 2. There is no input for a
message, URL, tool definition, key, actor, team, execution namespace or funding
lane. The export is an explicit fixture boundary; the API does not import
worker internals, start its background services or receive business handlers.

Every endpoint requires an ordinary human administrator session and fresh
selected-team authority. UOA remains the authority for the person, organisation
and exact team. Revocation, current admin standing, the selected team's external
binding and live membership are checked again before each inference turn.
Neither a request-supplied team nor an ambient project decides scope.
The route receives the API instance's existing prepared `authorizeUoa` factory,
including its encrypted assurance resolver. A modern session's captured
`assuranceCredentialId` is preserved; missing, expired or mismatched custody is
refused, without an unprepared global authorizer or a legacy/no-assurance fallback.

New work also checks the canonical model selection/availability validator and
the normal budget observer. Inference requires the configured Ledger origin
and its signer, with `requireUoaIdentity: true`. Every call carries fresh
attribution from the signed-in actor and selected team. Each exact preset
chooses its compiled provider dialect, Ledger service and model together;
Alibaba and Vercel cannot retain the deployment's DeepSeek dialect. Only that
single route and the deployment's Ledger transport reach the direct inference
service; backend configuration is omitted. There is no retry, model or account fallback.

The fixed bank allows at most eight inference calls, each requesting at most
2,048 output tokens: a 16,384 total requested output ceiling. The ordinary
per-call Ledger/UOA admission remains in force. Capabilities are observed from
the canonical runtime adapter; the stored result records its model,
`toolCallingMode` and `supportsStreaming` without claiming wire exposure.

## Durable claims and response loss

`ToolGroupEvaluationTrial` is a dedicated product receipt, not an audit row or
a forged worker run. A unique `(organizationId, teamId, trialId)` insert claims
the selector **before inference** across all API replicas. The creator's stable
user reference controls privacy. Another human, organisation or selected team
cannot read or reuse the receipt. A mismatched selector is refused before spend.
No profile, identity, membership, credential or duplicate org structure is stored.

The random server-owned row UUID is the `executionId`; it namespaces provider
request IDs independently from the globally deterministic bank trial UUID.
Each `inference_started` journal event is persisted before that call can run.
Each finish event includes sanitized invocation receipts. The service invokes
the canonical `recordInferenceUsage` writer and stores actual invocation IDs
and local usage-event IDs. Persisted usage names the exact Ledger service
(`deepseek`, `alibaba`, `vercel`); the raw compiled dialect is retained separately
as `metadata.connectorProvider`. The normal `completeLedgerAttribution` helper
supplies logical system agent/run UUIDs without creating a worker `Run` row.
Rows alone do not prove metering: complete nonnegative integer input and output
counts and an uninterrupted result are required. Missing or partial counts,
an interrupted stream, or an unconfirmed write remains `unknown`, with the
original row and receipt IDs retained. Unknown usage is never zero or an estimate.
A journal or metering failure fences further paid work.

An existing `started` claim returns `running_or_unknown`, including after a
restart. It is never cleared, leased out, reclaimed or redispatched on a clock.
A final row returns its saved result. A browser timeout, cancellation or lost
response therefore uses the result tool or the same selector; neither can
charge a second time. Readback still requires fresh user/team authority, but
does not need a new signer, budget check or available model. Receipts use
`Cache-Control: private, no-store`.

Final states distinguish completed fixture evaluation, failed provider/model
evaluation and unknown settlement. An eight-turn selection limit is a recorded
fixture result, not fabricated handler success. `sourceRevision` remains null
when no trusted runtime revision is available; external deployment evidence
must supply the active image revision independently. The bank hash always
comes from the compiled manifest, never a cached browser literal.

Local failures carry `transportFailure.stage/code` and a typed `failureCode`;
their normalized result stop is `transport_error`, with the raw probe stop
retained as `probeStop`. Authority, budget, capabilities, bounds and journal
failures must not be counted as model/provider rejections. Usage uncertainty is
a separate `usageUncertainty` sidecar: a genuine provider HTTP refusal and its
structured code stay intact even when its usage is missing. `failureStage`
distinguishes that main inference error from local admission or usage failures.

Native registration is document-first and retires with the Models page/team
client. It does not depend on the optional page-help pilot. Browsers without
native `document.modelContext` receive no substitute API. No credential or
session value is exposed to the WebMCP caller.

## Focused verification

Export an exclusive migrated `DATABASE_URL`, then run
`pnpm exec turbo run test:tool-groups --filter=@nessie/api --filter=@nessie/worker
--filter=@nessie/admin --concurrency=2` on Maxis. API coverage includes strict
selectors, fresh auth/team and typed billing refusals, all three exact dialects,
one-call/no-retry behavior, stable creator-private readback, concurrent claims,
lost responses, unsettled journals and metering. A PostgreSQL test uses two
independent clients to prove the unique claim and final-state fence. The old
`Hi` model-test tests remain in the focused gate. Admin coverage is render-free
native registration/retirement and transport dispatch, not a browser UI suite.
The coordinator verifies live page-tool discovery and the actual deployed
authenticated flow separately before running the requested bank.
