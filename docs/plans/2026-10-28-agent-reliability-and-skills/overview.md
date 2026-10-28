# Agent reliability and skills

The 28 October FullSend evaluation attempted 936 fixed selectors across 22
built-in categories, four synthetic dynamic cases, six phrasing variants,
three exact models and two repeats. There were 893 completed probes, 36
authority failures, six usage-unknown outcomes and one output-limit failure.
Of 894 scorable trials, 851 selected the frozen target operation and 780 also
passed independent argument and proposed-scope review. Eleven exact-group
handoffs remain separate from operation selection.

The implementation and deployed native To-do acceptance are recorded on
[PR 1486](https://github.com/UnlikeOtherAI/Nessie/pull/1486#issuecomment-6474608121).
The canonical receipt export has SHA-256
`2763b3f6cd1ca710a7eb61085523b9ff69dcf9a5692937646870c56bcf755f08`.
The original bank is
`4df203d7b7495206eb7d955fcaa0d1e780503c8c86e295f57f50f35aa474a5b0`.
Those receipts and their historical scores are retained unchanged.

## Table of Contents

- [UOA availability investigation](uoa-availability-investigation.md)
- [Usage evidence and recovery](usage-evidence.md)
- [Security acceptance](security-acceptance.md)
- [Model profile evidence](model-profile-evidence.md)
- [Qwen cost-bound readiness](qwen-cost-bound-readiness.md)
- [Haiku cost-bound readiness](haiku-cost-bound-readiness.md)

## Review and scope

Astra reviewed this plan at extra-high reasoning before implementation.
The review approved six workstreams with the acceptance gates below. A
transport failure is distinct from model behavior, and a catalog choice is
distinct from an executed result. No product-tier UI is authorized by these
measurements alone. Use the existing routing-profile and Skills surfaces;
do not introduce another catalog, credential store or identity authority.

The exact baseline routes remain:

| Preset | Compiled dialect | Ledger service | Model |
| --- | --- | --- | --- |
| `deepseek-flash` | `deepseek` | `deepseek` | `deepseek-flash` |
| `qwen3.8-27b` | `openai-compatible` | `alibaba` | `qwen3.8-27b` |
| `anthropic/claude-haiku-5.5` | `openai-compatible` | `vercel` | `anthropic/claude-haiku-5.5` |

Additional local-model evidence must identify the exact artifact, quantization,
context and tool adapter. It cannot replace one of these routes. Missing access
or unsupported capabilities remain explicit gaps rather than substitute calls.

## Invariants

- Original claims, invocation IDs, usage events and outcomes stay immutable.
  No timeout reclaims an ambiguous execution. A new experiment has a
  server-owned campaign identity, explicit lineage and fresh authority,
  model and budget admission. Reconciliation does not imply redispatch.
- UOA remains the sole identity and membership authority. Recoverable reads
  may retry within a bounded deadline; one-use confidential assertion exchange
  and ambiguous POST results require distinct handling. There is no stale
  authority fallback, new model grant or funding change.
- A usage row is not settlement. All six original uncertain trials already
  have invocation and local usage-event IDs. Authoritative new evidence must
  append an audited, idempotent settlement or leave the outcome unknown.
- Attempt, admission, dispatch and settlement are separate boundaries.
  Historical `inference_started` precedes fresh admission and does not prove
  a paid provider request. Capture trusted runtime revision and sanitized
  protocol evidence before interpreting new results.
- Invalid or incomplete tool arguments cannot reach handlers as `_raw` or
  silently become `{}`. Legitimate empty arguments require unambiguous
  completed protocol evidence. Filters, IDs and intended scope are never
  repaired by keyword matching.
- Skill discovery, loading and continuation preserve admitted IDs, releases,
  exact document versions and hashes. Exclusions and withdrawal remain
  effective. A skill grants no tool or identity permission.
- Production intent and relevance remain model-judged. Structural validation
  and fixture scoring may inspect typed IDs, schemas and explicit expected
  arguments; they do not classify natural-language messages with heuristics.

## Keep changes only after measured improvement

The current implementation is the default. Apply this gate to every proposed
runtime, discovery, prompt, skill, routing and model-choice change in this plan.
Try candidates in isolation; retain or promote a change only when a matched
comparison shows a repeatable, useful improvement without regressions in the
protected outcomes. If results are unchanged, worse or inconclusive, leave the
current behavior and configuration in place.

Before measuring, name the problem, the one candidate change, the primary
outcome, the smallest useful improvement and the outcomes that must not regress.
Examples include correct group discovery, faithful arguments, a verified saved
result, completion time or settled cost per verified result. A rewritten prompt,
more instructions, extra test coverage or green checks alone is not evidence
that an agent performs better.

Compare the current and candidate conditions on matched tasks and exact model
routes. Hold unrelated fixtures, permissions, skill releases, context, effort,
output bounds and scoring constant; record both source revisions and every
intentional difference. Repeat the comparison enough to distinguish the gain
from ordinary run variation, and confirm behavioral gains on held-out wording.
Report results by model, tool group and language so an aggregate gain cannot
hide a regression. Preserve failed attempts, blocked trials and unknown usage;
do not select only favorable runs or tune the rubric after seeing the result.

A bug repair can qualify through a reproducible before-fail/after-pass case
with unaffected control behavior. That proves the repaired boundary only.
Scripted fixtures do not establish live model quality, and a schema-selection
gain does not establish successful handler or worker execution. Use the
required evidence for the outcome being claimed. Cost claims require settled
receipts; an unknown cost is not a saving. This gate does not authorize new
inference or bypass the campaign readiness and spending requirements.

## Workstreams and acceptance

| Workstream | Required evidence |
| --- | --- |
| UOA availability | Correlate the failing revision/window with sanitized internal errors, reproduce the identified cause, and verify recovery while denial, revocation, wrong-team and stale-assurance checks remain closed. An upstream source fix uses the UOA repository and its own release workflow. |
| Campaigns, claims and usage | Preserve the original 936 receipts. Prove one dispatch under concurrent replicas and lost responses, read-only legacy claims, idempotent audited reconciliation, fresh campaign admission, trusted source revision and distinct dispatch evidence. Unknown usage remains unknown without authoritative receipts. |
| Provider arguments | Capture sanitized synthetic responses for the exact routes. Cover streaming/non-streaming, main/continuation, empty objects, split/interleaved calls, mixed content, malformed frames, non-object arguments, missing identity, EOF, output limits and terminal usage. Valid values survive; incomplete values fail before handlers. |
| Arguments and scope | Exercise omitted endpoint/draft filters, incorrect IDs, exact titles, ordered pending steps and trailing proposals at validation/dispatch boundaries. Preserve legitimate unfiltered selected-team requests. Include multilingual and misspelled variants and negative side-effect cases. |
| Skills | Compare matched excluded, discoverable and always-loaded runs. Record metadata exposure, search/page results, body/reference reads and exact admitted releases. Recover from narrow empty searches and paginated empty pages without widening policy. Demonstrate useful application and appropriate behavior when no guide is relevant. |
| Evaluation and profiles | Freeze the rubric before replays. Report schema validity, arguments, proposed scope, valid alternatives/prerequisites, executed effects, handoff admission/completion and answer grounding separately. Profile recommendations require measured outcomes, latency and settled cost. |

## Execution order

1. Freeze the baseline and campaign, settlement and diagnostic contracts.
2. Investigate UOA, provider wire behavior and the existing skill path in
   independent ownership areas. Integrate contract prerequisites before
   dependent implementations begin.
3. Run focused captured-response and database regressions on Maxis with
   bounded concurrency and dedicated migrated databases. No native build is
   required unless a native component's own inputs change.
4. Run a small readiness set on the exact three routes, then representative
   real worker journeys: private pending To-dos, grounded support guidance,
   a filtered read, a prerequisite-dependent task and a bounded handoff.
   Verify completion review and reopen persisted results.
5. Run the full matrix and held-out variants on the frozen candidate.
   Candidate checks precede the integration PR where an authenticated
   candidate environment is available. If only production supplies the
   necessary authority, label that acceptance as post-deployment and keep
   delivery open through those checks.
6. Merge only green required checks, verify the deployed revision, finish
   production evidence and preserve artifacts outside removable worktrees.

Repository skill Markdown does not update an existing published installation.
Any content correction must use the existing check/publication workflow and
verify the exact release admitted to the replay. Exploratory model-profile
notes stay outside live records because the existing editor publishes on save.

## Delivery status

Plan review and the first implementation checkpoint are complete. The
integration branch contains the strict argument/stream repair, bounded GET
recovery, selected-team communication checks, pinned skill metadata,
versioned scoring, held-out suite, permanent campaign claims and exact
operational receipt reader. Astra's two checkpoint findings are corrected:
scientific lineage is creator-scoped, and local usage recording no longer
claims authoritative settlement. Retained evidence no longer prevents
deletion of removable campaign content.

The Maxis provider gate passed 645 tests with zero failures or skips on
`01307d13e5`. CI's full runtime suite passed 1,525 tests with zero skips,
including all 348 argument, 96 completion and 120 byte-decoding cases. These
are scripted regressions, not provider results. All required CI checks passed
on `2026359561`: 2,727 worker unit tests, 538 worker database tests with one
existing browser-prerequisite skip, all 520 tests in the skill-bearing database
shard, and 4,158 API tests with eight existing skips. The ordinary worker
typecheck includes the full evaluation harness and all five evaluation test
files; its uncached compilation passed. The skill fixtures use the canonical
publication response ID and check it against the persisted release. Commands and
coverage live in [the focused gates](../../testing/agent-reliability-focused-gates.md).

The real PostgreSQL UOA baseline passed its uncontended control and reproduced
the shared-reader/two-writer pool cycle with `P2028`. Astra approved the narrow
single-transaction source repair. Its first candidate selection passed 45 of
47 cases, including the control, overlap and six post-preflight denials; two
fixture assumptions were corrected. The next run passed 32 unit cases but
timed out provisioning three disposable schemas, leaving 15 database cases
unverified. A bounded rerun increases only the runner's provisioning-hook
budget, preserving behavioral and production transaction limits. Its final
result and UOA release remain pending.
[Ledger PR 141](https://github.com/UnlikeOtherAI/ledger/pull/141) merged
after all 35 selected receipt/stream/recovery tests passed in its normal CI.
Its merged-source deployment passed those tests again, and the normal
Scaleway deployment verified the requested immutable image and ready status;
the public database-readiness endpoint was healthy. Authenticated receipt
consumption from the updated Nessie path remains unverified. Native verification follows
changed component inputs only.

The new 936-selector core campaign, 312-selector held-out campaign and live
worker/skill journeys have not run. Typed campaign budget preparation is
integrated, and the operator's finite CREDIT ceiling is pending. Astra's
funding review found that a fresh root policy does not prove completeness of
older obligations outside that root. The installed UOA/Ledger contract has no
independent atomic funding-scope fence, so production campaigns remain held
before preparation, claims or provider dispatch. Positive deterministic
fixtures are explicitly SCRIPTED and paired with synthetic dependencies.
Project-free campaigns also report the installed contract's unsupported case
when an active enforced project policy exists in the selected team. See
[campaign funding](../../testing/tool-group-campaign-funding.md).
The current Ledger path cannot establish a maximum charge for the exact
Alibaba Qwen or Vercel Haiku routes. The source-backed
[Qwen](qwen-cost-bound-readiness.md) and
[Haiku](haiku-cost-bound-readiness.md) notes separate prospective designs from
missing route, pricing and provider-limit proof. They do not open admission,
settle historical unknowns or authorize a substitute model.

Keep readiness, deterministic checks, deployment and later live acceptance
separate. Record measured outcomes as each gate completes; neither source
review nor the existence of an API establishes a passing evaluation.
