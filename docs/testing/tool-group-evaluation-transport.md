# Authenticated fixed-bank evaluation transport

The tool-selection bank has a machine-only doorway on **Super users → AI
models** (`/admin/advanced/models`). Native page-defined WebMCP tools call the normal application
API through the page's current signed-in selected-team client. No evaluation
button, product screen, general chat endpoint or new MCP bearer scope is added.
The existing `POST /api/inference/models/test` continues to send `Hi` unchanged.

The deliberate machine-only decision keeps a maintainer experiment out of the
member workflow. Its home is the super users' Models and levels page, beside
the existing billed model test on its All models tab. The [bank guide](tool-group-language-evaluation.md) owns what the fixture
measures. It is a synthetic selection probe: real business handlers, customer
records, connected accounts and executors are never dispatched. A completed
probe is not a successful real task, and pre-adapter schema snapshots do not
prove what reached the provider wire.

## Contract

| Page tool | Application endpoint | Effect |
| --- | --- | --- |
| `tool_group_evaluation_manifest` | `GET /api/inference/tool-group-evaluations/manifest` | Read the compiled plan, bank/catalog hashes, settings and exact stable selectors; no inference |
| `tool_group_evaluation_trial` | `GET /api/inference/tool-group-evaluations/trials/:trialId` | Read an existing original-bank receipt after validating its exact legacy selector |
| `tool_group_evaluation_result` | `GET /api/inference/tool-group-evaluations/trials/:trialId` | Read an owned receipt without inference or new billing admission |
| `tool_group_evaluation_suites` | `GET /api/inference/tool-group-evaluations/suites` | Read server-compiled suites, selectors and pinned rubric |
| `tool_group_evaluation_campaign_create` | `POST /api/inference/tool-group-evaluations/campaigns` | Admit an experiment with the explicit human-selected CREDIT cap and obtain its server-owned identity; no inference |
| `tool_group_evaluation_campaigns` | `GET /api/inference/tool-group-evaluations/campaigns` | Read creator-private paged history, including recovery after a lost creation response |
| `tool_group_evaluation_campaign` | `GET /api/inference/tool-group-evaluations/campaigns/:campaignId` | Read the pinned plan, immutable intent and safe funding state |
| `tool_group_evaluation_campaign_prepare` | `POST /api/inference/tool-group-evaluations/campaigns/:campaignId/prepare` | Explicitly prepare the same saved identity and immutable cap with body `{}`; no inference |
| `tool_group_evaluation_campaign_trial` | `POST /api/inference/tool-group-evaluations/campaigns/:campaignId/trials` | Claim and execute one selector from that admitted plan |
| `tool_group_evaluation_campaign_result` | `GET /api/inference/tool-group-evaluations/campaigns/:campaignId/trials/:trialId` | Read a permanent attempt without inference or settlement claims |
| `tool_group_evaluation_campaign_reconcile` | `POST /api/inference/tool-group-evaluations/campaigns/:campaignId/trials/:trialId/reconcile` | Collect authoritative evidence for an owned claim's saved invocation; return a safe evidence receipt |
| `tool_group_evaluation_reconcile` | `POST /api/inference/tool-group-evaluations/trials/:trialId/reconcile` | Collect authoritative evidence for an owned original-bank invocation without changing its outcome |

The legacy selector input is `{bankHash, caseId, variantId, modelPreset, repeat,
trialId}`. The legacy trial/result tools are read-only; the selector tool also
checks the saved receipt matches that exact selector. Unknown fields are rejected. The worker's public `./tool-groups`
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

Native registration is document-first and retires with the Models page or its
admitted content scope (API origin, person, organisation and selected team).
Token renewal within that scope updates the transport behind the same native
handles. Scope retirement aborts those handles synchronously, including while
registration is pending; callbacks and late results from the old scope are
refused. Browser cancellation leaves accepted server claims intact for readback.
Registration does not depend on the optional page-help pilot. Browsers without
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
native registration/retirement, same-scope transport renewal, strict fixed-route
dispatch, read-only legacy access and lost-response recovery without automatic
creation or execution retries. Explicit decimal CREDIT intent, immutable
same-ID preparation, safe reconciliation receipts and forbidden proof/ownership
overrides are covered by the same render-free gate. These are unit tests, not a browser UI suite.
The coordinator verifies live page-tool discovery and the actual deployed
authenticated flow separately before running the requested bank.

## Admitted campaigns

New paid experiments use `GET /api/inference/tool-group-evaluations/suites`,
`POST /api/inference/tool-group-evaluations/campaigns`, and the campaign's
`POST .../campaigns/:campaignId/trials` doorway. The legacy trial POST returns
an existing creator-private receipt; an unclaimed selector returns typed
`CAMPAIGN_REQUIRED` without inference. The original unique claim and all
historical receipts remain unchanged.

The campaign create body is strictly `{suiteId, trialIds, lineage, creditBudgetIntent}`.
The explicit whole-campaign finite CREDIT instruction and preparation/readback
contract follow [campaign funding](tool-group-campaign-funding.md). Suite IDs
are `core-v1` (936 selectors over the original prompts) and `heldout-v1` (312 additional
selectors). A plan contains at most 936 distinct IDs, all from its selected
compiled suite. The server generates the campaign UUID and pins its bank,
catalogue, rubric version/hash, exact models, settings and trusted runtime
revision. No caller supplies prompts, source metadata, endpoints, execution
namespaces, actors, teams, keys or funding scopes. Only the exact finite credit
intent is human-supplied. The server composition
supplies both compiled suites with the actual structural rubric version/hash;
missing definitions fail closed. A changed catalog or rubric receives its new
identity without rewriting historical claims or grades.

The page tool requires `creditBudgetIntent: {limitCredits}` as an exact decimal
string with at most six fractional digits. There is no default amount, numeric
coercion, currency conversion or inferred user instruction. Preparation accepts
only the saved campaign ID and constructs the strict empty request body. It
cannot amend the original amount, funding origin, owner or parent.

`lineage: {kind: "initial"}` is allowed only when that creator has no
previous legacy or campaign history in the selected team. Otherwise lineage names
a legacy bank
owned by the same human in the same selected team, or that person's existing
campaign in that team. A new campaign records a separately admitted experiment;
it never resumes, replaces or releases its parent claim. Initial admission
checks fresh human administrator authority, exact model availability, ordinary
Ledger budgets and canonical finite-policy preparation/readiness. Unconfirmed
preparation retains the admitted immutable metadata
while refusing every new paid claim.
The installed protocol has no independent complete funding-exposure fence.
Production preparation, fresh attempts and turns stay held with
`EVALUATION_EXPOSURE_AUTHORITY_UNAVAILABLE`; a new root policy or generic paid
authorization cannot stand in for complete/bounded historical exposure. An
active enforce/degrade project cap makes the project-free admission explicitly
unsupported. No ambient project is inferred and no shared policy is created.
Only explicitly paired SCRIPTED fixtures have a positive test authority.

An absent or invalid trusted runtime revision also refuses fresh paid readiness
before preparation, a new claim or provider dispatch. Revision provenance comes from the
deployed server's `NESSIE_SOURCE_REVISION` resolution, never the request body.
It must account for unresolved prior expenditure: invocation or local usage-row
presence alone cannot establish settlement or make new expenditure permissible.

`GET .../campaigns` returns creator-private summaries with standard bounded
cursor pagination (at most 100 per page). It uses fresh selected-team authority,
requires no paid admission and recovers a lost campaign-create response. A client
reads that history instead of retrying creation. Summaries contain the campaign
ID, suite/bank, lineage, trusted source revision, planned count and creation time;
they also expose the safe funding state and canonical policy reference. The
full plan and immutable intent remain behind their owning read. `GET .../campaigns/:campaignId`
reads the pinned plan. Trial input is only
`{trialId}`. Before spend, an atomic unique `(campaignId, trialId)` insert creates
a permanent attempt UUID, which is the fresh provider-request namespace.
Concurrent replicas receive the same attempt. An existing attempt returns its
saved or running/unknown receipt without fresh budget/model admission, even
when the runtime suite has changed. A new attempt refuses a changed pinned
suite or runtime revision. A timeout, lost response or ambiguous dispatch never
reclaims or redispatches an attempt. `GET
.../campaigns/:campaignId/trials/:trialId` reads it without inference.

The page tools accept only strict campaign creation, pagination and UUID
parameters from the shared schemas. Campaign creation accepts no caller-owned
campaign ID. History preserves the server's opaque cursors and pagination
metadata. After a lost creation response, inspect candidate campaign plans and
their lineage; the client neither creates another experiment automatically nor
assumes the newest summary is the lost request. After a lost trial response,
read that campaign and trial's receipt. After a lost preparation response, read
the saved campaign ID; an explicit same-ID preparation can reconcile its policy
state. `ready` is available only in the current SCRIPTED positive fixtures. Production
projects policy-ready records as held while independent exposure authority is
unavailable; neither policy preparation nor provider authorization proves it. There is no automatic retry
loop, timeout-based claim reset or caller-supplied settlement mutation.

The shared bounded execution service records `inference_attempted`,
`inference_admitted`, `dispatch_started`, `usage_recorded` and `usage_unknown` separately. The
worker's `inference_started` still means an attempted turn before admission.
`dispatch_started` is persisted only after fresh authority, model, budget,
capability and expenditure checks, immediately before the adapter call; it
proves that local boundary, not upstream acceptance or paid settlement. Each
turn signs the evaluator's server-generated request ID, retaining the outer
HTTP request as correlation. Historical request IDs and starts are unchanged.

`ToolGroupEvaluationUsageEvidence` is an append-only, scoped sidecar for the
trusted reconciliation collector. Its retained legacy-trial-or-attempt scalar ID, scoped owner reference,
invocation ID, source and digest bind classified evidence to the original claim.
Unique `(source, evidenceSha256)` and an audited append transaction provide
idempotency. The trusted append transaction locks and verifies the exact live owned target;
database checks reject duplicate targets, invalid resolutions and updates/deletes.
Financial observations are retained indefinitely without content foreign keys,
like captured run billing origins. Deleting source content remains possible and
prevents any new reconciliation; retained observations keep only restricted
content-free references and classified proof. No purge timer or endpoint is added. No public campaign route accepts
proofs, settlement claims or a trusted source. Original trial and usage rows
are not rewritten when evidence is appended.


New synthetic calls also opt into the runtime's bounded protocol recorder. Only
fixture-generated request tool names are admitted for argument fragments; the
callback and configuration never enter provider payloads. Capture journal rows
bind the sanitized event to the server attempt, trial and per-turn request ID.
A persisted terminal event, `done`, outcome and capture bounds must be inspected
together; a missing terminal or omitted fragment is incomplete evidence. The
result's protocol-capture sidecar describes this recorder, while the worker's
historical `providerWireExposure` flag continues to state its original boundary.
A completed capture is not handler success or settled billing. Authority
failures retain only the runtime's sanitized kind, HTTP status and public code
under `transportFailure.authorityFailure`; upstream bodies, headers and identity
fields are excluded.


Machine-only reconciliation uses `POST .../trials/:trialId/reconcile` or
`POST .../campaigns/:campaignId/trials/:trialId/reconcile`, with strict body
`{invocationId}`. The server resolves the original owned saved row and the
configured operational receipt reader. There is no receipt, proof, cost,
source or hash input. Readback exposes only an evidence ID/hash, resolution,
observation timestamp and whether the append was new; private proof and
provider costs remain inside the trusted collector. Reconciliation performs
no inference and changes no budget or original evaluation outcome.
The native tools accept only owned UUID references and the bounded structural
invocation ID; they cannot submit a private proof, evidence hash, cost, source
or claimed settlement. The client validates the minimal response DTO and does
not retry a lost reconciliation response automatically.

New local journal events are `usage_recorded` or `usage_unknown`. A completed
local token-ledger write proves local recording only. Authoritative exact-Ledger
reconciliation appends settlement evidence separately; it never rewrites a
historical journal, outcome or receipt.
