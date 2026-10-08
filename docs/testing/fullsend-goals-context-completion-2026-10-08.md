# FullSend Goals and context completion — 8 October 2026

This document maps the twelve unchecked **Explicit goals and context** cases in
[the production checklist](fullsend-production-evaluation-2026-10-07/checklist.md)
to finite, reproducible runtime evidence. It does not change that shared checklist.
The fixtures use real PostgreSQL persistence, canonical authorization/budget
services and, where specified, the real worker against a local scripted HTTP
provider. They use no production account, billing bypass or paid model calls.
Scripted provider decisions prove execution mechanics, not spontaneous discovery
or the quality of a live model's reasoning.

## Case-to-proof map

| Checklist case | Durable fixture and assertion | Evidence boundary |
| --- | --- | --- |
| Force compaction; retain exact assignment | `worker/test/db/working-context-lifecycle.test.ts`, both strategies: 60 turns, three canonical maintenance calls, strictly smaller provider projection, unchanged protected-block hashes/bytes and criteria, exact evidence recovery, durable reload. | Actual controller/DB compaction with scripted note/edit generation; not a real model choosing when or how to compact. |
| Resume original root, criteria and authority | The same lifecycle fixture carries original assignment into a physical successor, retains root/team/principal, and refuses deleted source; `checkpoint-resume-scope.test.ts` executes authorized resumption and refuses an unreadable caller. | Controller and real executor; no ambient authorization expansion. |
| Amend Goal; preserve original and enforce new requirements | `packages/team-admin/test/goal-lifecycle-db.test.ts` preserves revision one, admits revisions two/three from authenticated source turns, rejects unadmitted objective tampering/stale evidence, and retains effective answer/frequency/safety criteria; `goal-context-archive.test.ts` independently reads superseded revision bytes. `goal-first-use-run.test.ts` closes a superseded running turn without replacing its protected view. | DB services and running worker; no claim that a live model interprets every amendment correctly. |
| Pause/Resume/Stop, including helpers | `goal-first-use-run.test.ts` human Pause→Resume→actual completed answer: one claimed checkpoint, same owner/revision/root, unchanged allowance on Resume, original protected bytes delivered to provider. `goal-lifecycle-db.test.ts` resumes paused helpers once and cancels obsolete helpers; `run-pause.test.ts` executes ordinary Continue/reply and proves Stop precedence. | Positive real-executor completion plus canonical controls. Unknown usage remains non-resumable. |
| Required inputs/approvals prevent completion | Added real-runner `goal-first-use-run.test.ts` case uses independent cases with actual waiting-input and waiting-approval descendants; both complete attempts refuse and leave the owner incomplete until the dependency is resolved. | Structural durable dependency guard; no user-intent heuristics. |
| Every required criterion needs evidence | The same case refuses a missing second criterion, then succeeds with both exact persisted answer references after dependencies resolve. Existing lifecycle cases refuse stale/revoked evidence. | Evidence existence/current authority, not semantic grading of the answer. |
| Useful workers from ordinary requests | `generic-worker-pipeline.test.ts` ordinary Czech request→catalog→durable assignment→real `schedule_task` effect; exactly one reminder persists and the worker returns. No Goal is implicitly created. | Real worker/tool/database flow, with scripted provider tool choice; natural production discovery remains separate. |
| Worker provider/model/effort/context inheritance | The pipeline asserts admitted OpenAI/model/high effort, exact final provider-wire model/effort and managed-context policy. `goal-continuation-pins.test.ts` also preserves subscription/local funding/model/context pins. | Actual local HTTP dispatch plus durable lane pins; provider alias is separate from requested wire identity. |
| Settings cannot mutate an existing assignment | After worker admission, the fixture changes its Agent model/effort/context setting; the dispatched request and final context still match admitted values. Existing checkpoint resumption changes Agent settings and verifies original cloud/local/context pins. | Actual execution after edits, no fallback or repinning. |
| Concise outcomes with evidence references | The worker returns exactly `One reminder persisted.` and its actual physical run reference; the returned receipt includes all measured physical invocation usage and bounded archive references. Graph tests distinguish partial/working/failed from settled completion. | Controlled concise summary, backed by a persisted effect and run receipt. |
| Archived evidence remains independently readable | The pipeline exceeds the sixteen-reference hint, pages the complete directory, retrieves an omitted original and compares it with independently decompressed stored bytes. Lifecycle/context evidence cases recover originals after maintenance and amendments. | Complete original bytes and hashes, rather than a summary's claim. |
| Caller/team/assignment scope on archives | `context-evidence-read.test.ts` denies a peer assignment, forged returned origin, wrong context and revoked/deleted/moved source; the worker pipeline denies wrong selected team, wrong assignment, unknown reference and a prior physical run moved to a sibling team. | Current source/disclosure predicates, not merely possession of an ID. |

## Reproduction and verification

For first-use fixture diagnosis, `turbo run test:goal-first-use --filter=@nessie/worker --concurrency=2`
uses the same dependency-build and exported-database contract. Its resolved-wait
cases persist fresh answer evidence before retrying completion; they do not
re-dispatch an identical recorded tool effect. Continuations preserve original
request/criteria IDs and exact frozen instruction bytes under the canonical
`assignment-instructions` namespace.

Run the final suites sequentially on the dedicated migrated `nessie_managed_context_test` database
with `DATABASE_URL` exported and UTC, through Turbo:

```sh
pnpm exec turbo run test:goals --filter=@nessie/schemas --filter=@nessie/team-admin --filter=@nessie/worker --concurrency=2
pnpm exec turbo run test:generic-workers --filter=@nessie/worker --concurrency=2
pnpm exec turbo run test:context-state --filter=@nessie/worker --concurrency=2
pnpm exec turbo run build lint typecheck --filter=@nessie/worker --filter=@nessie/team-admin --concurrency=2
```

Verified on Windows Minis with the isolated database and zero skipped tests:

| Gate | Tested revision | Result | Log under the Windows checkout `.evidence/` |
| --- | --- | --- | --- |
| `test:goal-first-use` | `40304c70a` | 10/10 | `goals-first-use.log` |
| `test:goals` | `40304c70a` | schemas 5/5; team-admin 19/19; worker 113/113 | `goals-context-goals.log` |
| `test:generic-workers` | `40304c70a` | worker 111/111 | `goals-context-workers.log` |
| `test:context-state` | `c9efd16797cd161e14b29aba0bbff2173b426f6c` | worker 62/62; Turbo 32/32 | `goals-context-context.log` |
| Worker/team-admin build, lint and typecheck | `c9efd1679` | Turbo 96/96 | `goals-context-static.log` |

The only source differences after the first three passes are the Standard
compaction fixture's input budget: it now deliberately crosses the canonical
compaction threshold. The managed rewrite retains its independent budget.
The final context gate proves both strategies; runtime and prompt text did not
change in this acceptance tranche. Earlier fixture/resource failures remain in
`goals-context-40304-infra.log` and
`goals-context-40304-context-diagnostic.log` as diagnostic history, not passing
proof. No test process or server remains active; the disposable database need
not stay alive after evidence is archived.
The context gate includes main's causal span ordering/source-retention changes
and the physical-scope group namespace repair; neither may be dropped when
integrating this evidence tranche. No frontend changed, so existing browser
control proofs remain separate rather than being replayed as new visual evidence.

## Remaining production acceptance

The fixture tier covers the mechanics above. Production must still establish
uncoached worker discovery/useful outcomes and natural amendment/criterion
handling with the admitted live model, plus a successful authorized user Resume
when the original allowance has known headroom. The earlier FullSend root with
unknown usage must remain blocked; the exhausted continuation must not be made
successful by changing limits. A fresh independent run can test a newly saved
context strategy; a continuation deliberately keeps its original strategy.
The existing production evidence separately proves explicit cross-chat Thought
lookup after a natural correction, not spontaneous personal-preference recall.

## Approved bounded local-memory follow-on contract

Local Thoughts and Remember are distinct stores. `memory_save` explicitly saves
local Thoughts (`memory_origin=agent_memory_save`), and local search works with
Remember disconnected and `memoryEnabled` off. The current AgentLearningPane
requires a configured Remember connection before querying records, leaving these
saved personal Thoughts without a review/correct/forget doorway. No connection
or credential repair is required for local Thought access.

Reuse that owning pane and its existing in-context Agent doorway/controller.
Extend its service contract with structurally identified local records, keeping
Remember revision identity/operations intact. Initially show only explicitly
saved records for the exact selected team, authenticated user's personal
audience, actual saving agent and currently readable original source lineage.
List, detail, correction and forget all recheck this same canonical authority;
being an organization owner or knowing a Thought ID adds no permission.

Correction admits new exact bytes with immutable original lineage, an explicit
supersession link and an audit receipt, atomically retiring the old record from
active recall. Forget soft-retires the exact authorized local record. Reuse the
existing lifecycle primitives behind an authorized service wrapper; their SQL
functions alone do not authorize a caller. Superseded/deleted aliases must not
resurrect through capture/dedup/recall. Neither operation erases already posted
conversation copies or grants source access. Keep UOA the human identity and
membership authority; persist no duplicate profile data.

Spontaneous personal recall is a separate bounded admission change: only an
interactive authenticated human's canonical owner-only ordinary private Agent
home may add that same user's personal Thoughts. Require the current selected
team, live room ownership/membership, exact source author/lineage and current
entitlements. Preserve existing project-write and source disclosure floors.
Exclude shared rooms, another participant's private data, foreign teams,
background/configured grants, absent requester and unknown sources. Do not widen
the ordinary shared-agent gate or change explicit `memory_search`, whose exact
cross-chat retrieval already succeeded.

Required follow-on proof: owner list/read/correct/forget while disconnected;
foreign requester/sibling team/source revocation denials on every operation;
immutable correction lineage; no superseded/forgotten recall resurrection;
positive spontaneous private-owner recall with shared-room/background/unknown
source/project-floor exclusions; all seven locales and headless 390/1280-pixel
rendered review/correction/removal. This proposal is approved for a separate
assigned worktree; no memory runtime or UI changes are part of this tranche.
