# Goals lifecycle verification

## Ownership and consolidation

Goals extend the existing `OutcomeJob` and `AgentTicketWork` records. Their existing conversation card and ticket work controls are the home and in-context doorways. Explicit assignment tools and the existing REST controls share the same owner service; ordinary chat does not acquire a Goal. The existing run queue, checkpoint claim, delegation cancellation, ticket teardown and shared run resumer remain authoritative.

Technical root allowance is shared by ordinary runs, helpers and Goals. It does not confer Goal ownership. The same reservation store admits providers and tools, records measured active execution, preserves unknown liabilities and leaves UOA customer-credit authority unchanged. Orchestration waits do not double-count nested work. Existing effect receipts remain authoritative; a reservation replay cannot authorize redispatch.

## Observed Windows results

At `77840dbd0`, normal frozen pnpm installation and Prisma migration/generation succeeded against the isolated `nessie_goals_sol_20261007` database on the existing PostgreSQL service.

`DATABASE_URL=… pnpm exec turbo run test:goals --filter=@nessie/schemas --filter=@nessie/team-admin --filter=@nessie/worker --concurrency=2 --continue`:

- Schemas: 5 passed, no failures or skips.
- Team admin: 16 passed, no failures or skips, including two PostgreSQL tests.
- Worker: 15 passed, six legacy thought-log fixture cases failed at the new context admission boundary. The owning context agent is updating that fixture; this run is not a green combined gate.

The database regressions cover immutable original and amended assignments, stale evidence and revision rejection, actual human versus agent authority, revoked-source safe controls/presentation, inherited helper assignments with exact selected-team/principal constraints, canonical paused-helper checkpoint resume, cancellation of obsolete helpers, unknown allowance blocking Resume, ticket Stop teardown, concurrent root reservations and cross-owner thread uniqueness.

At `014e7ba07`, `NESSIE_API_PORT=5706 NESSIE_ADMIN_PORT=5707 NAV_E2E_ADMIN_MODE=dev pnpm --filter @nessie/admin test:e2e:goals` passed headlessly at 1280 and 390 pixels. It exercises actual `OutcomeJobMessage`, shared Goal controls and the ticket activation control used by the existing ticket work surface. Pause, Resume, revoked-source Stop and explicit ticket activation were observed, with zero page errors and no horizontal overflow. Both screenshots were visually inspected.

- [Desktop](goals-1280.png)
- [Phone](goals-390.png)

The browser fixture uses a bounded fake API, so it proves rendering and client interaction, not authenticated stack persistence. The database tests provide separate persisted lifecycle proof. A full TaskDetail wrapper, real-provider execution, compaction/restart with actual admitted provider bytes, and browser/form session continuity are integrated acceptance items owned by the parent/context/worker tranches; these screenshots do not establish them.

## Review corrections

The original lifecycle migration is byte-identical to its first committed revision; later guards and terminal-reason widening are additive migrations. Assignment lookup validates every frozen revision, exact UTF-8 hashes, effective specification congruence and current source grants. Revoked assignment content is withheld on existing presenters while Stop/Pause remain reachable. Missing usage never becomes zero, and historical roots without an authoritative baseline cannot activate a Goal.

The integrated `014e7ba07` broad check had ten of fourteen tasks pass; remaining worker/API compilation and worker formatting failures were reported to their owners. The missing lifecycle `RunContext` import and the two Goal-service formatting errors are fixed in `c887ddeed` and `a4f56b219`. `c6b3e9621` adds the canonical ordinary-root versus explicit-Goal continuation regression. Final integrated gates remain required before parent delivery.

At `4acbd4378`, the final owner rerun passed all 17 Turbo tasks: schemas 5/5 and team-admin 16/16, zero skips, including both PostgreSQL lifecycle cases and the locked human-Pause versus model-completion regression. Command: `DATABASE_URL=… pnpm exec turbo run test:goals --filter=@nessie/schemas --filter=@nessie/team-admin --concurrency=2 --continue`. Stable host log: `Nessie-artifacts/goals-pause-final-tests.log`.

Human Resume may let the coordinator continue other criteria while an existing helper question or approval remains unresolved. The original child permission/wait state remains intact and the required dependency still gates completion; Resume does not resolve it.

At `63e785a60`, the canonical continuation regressions passed: ordinary human stops retain reply continuation, two queued successor Runs retain the original technical root without Goal ownership, managed policy/provider/window pins survive, and a stale ordinary auto-continuation job cannot bypass newly admitted Goal ownership. Worker focused totals were 17 passed, six failures (the same context-agent-owned legacy thought-log fixtures), zero skips. Team-admin typecheck passed; its sole remaining lint failure was the already-reported worker-owned `run-resume-core.ts:380` formatting line. Stable logs: `Nessie-artifacts/goals-continuation-final-tests.log` and `goals-continuation-owner-checks.log`.

Workers consumed the same `inheritRunContextFields` projection in their canonical resumer commit `bda9bd274`; final parent integration verifies that shared path. No separate model/context copy or allowance reset is intended between the ordinary continuation and resumer.

Goal dispatch now uses the same `inheritRunContextFields` projection as ordinary continuation and the canonical resumer. Explicit owner/revision and authoritative Goal budget root overrides follow the projection. The PostgreSQL successor regression checks durable cloud/local model and context pins, root identity, ownership and duplicate cursor rejection through the actual dispatcher. This checks persisted routing identity without calling a provider.

At `0255c15ed`, Windows `DATABASE_URL=… pnpm exec turbo run test:goals --filter=@nessie/worker --concurrency=2` passed all 32 Turbo tasks and 25 tests, including both actual PostgreSQL dispatch successor cases, with zero skips. Stable log: `Nessie-artifacts/goals-pins-tests-final.log`. Set goal also preserves the canonical structured mention list through the existing composer submission path; the existing recovery harness checks Goal request, principal address, attachment, credit cap and same-key replay together.

At `8ee09bd45`, Windows `NESSIE_API_PORT=5706 NESSIE_ADMIN_PORT=5707 NAV_E2E_ADMIN_MODE=dev pnpm --filter @nessie/admin test:e2e:composer-send-recovery` passed headlessly. The existing composer submits a localized explicit Goal request with the picker-generated agent/principal address, attachment and credit cap; accepted-but-unanswered recovery replays the identical body/key. The test also retains its new-conversation recovery checks and reports zero page errors. The populated [phone doorway screenshot](set-goal-phone.png) was visually inspected. Set goal uses the shared square toolbar shape with a goal icon and localized accessible label/tooltip. The touched component's Windows ESLint check passed with exit 0. Stable logs: `Nessie-artifacts/goals-composer-final.log` and `goals-composer-lint.log`.

The Windows `turbo run build typecheck lint --filter=@nessie/worker --concurrency=2 --continue` check at `0255c15ed` passed 94 of 96 tasks, including worker lint. Worker build and typecheck both failed solely on the parent-base `subtask-tools.test.ts:57` inferred child fixture lacking `task`. The parent reports that correction already integrated through `f487`; final build/typecheck verification belongs to the integrated branch. This owner run does not claim those two checks passed. Stable log: `Nessie-artifacts/goals-pins-checks-final.log`.

Pause regression now tests the durable manifest contract instead of requiring an extra model-authored summary: exact non-ASCII original bytes and meaningful assistant work must survive both canonical Continue and a human reply. The harness records all provider calls, including utilities, so the regression rejects extra checkpoint inference. Continue uses the existing canonical resumer and its actual queue payload/checkpoint claim.

A human reply now uses the existing checkpoint claim to bind its actual predecessor before funding/setup can spend, preserving shared context/model/root pins. Fresh viewer, selected-team/principal and current retained-source authority are revalidated. The checkpoint claim and Run binding are atomic; no Goal ownership is inferred from the technical root. The regression also checks the persisted predecessor and original technical root. Terminal transcript capture is coordinated with the context owner.

Assignment lookup now projects the exact original and latest full effective specification into `admittedBlocks`/`bytes`, retaining intermediate revisions as `archivedBlocks` with immutable hashes and source lineage. Every revision still passes integrity/specification checks; only live assignment blocks participate in current source authorization. Archive retrieval must revalidate its own source grants. The PostgreSQL amendment regression covers three revisions, retained additive criteria, exact archived bytes and revoked obsolete-source exclusion. Context successor reconciliation is coordinated with the context owner.

Inherited archived Goal expansion resolves the same persisted delegation, root owner and fresh caller identity as active assignment admission; it does not clone owner controls or create another archive authority.

Ordinary pause Resume reopens the original technical root only for its same-work continuation chain; delegated child Resume preserves a coordinator pause. Resume tests permit only the existing structurally identified completion review beyond one main provider call, and reject checkpoint-summary inference. Local-install DB fixtures explicitly isolate UOA discovery environment, matching the established outcome-job fixture contract.

The focused team-admin Goal gate uses the same no-isolation Node collection mode as the full package suite. Local authority environment isolation is per test and restored in teardown rather than a process-wide hook.

The create_goal runtime refreshes the live RunContext from its canonical persisted root binding and returned owner kind/id/revision before the next controller boundary, including idempotent creation. Its database regression executes the canonical builtin tool against the same already-created context controller, then verifies protected exact assignment admission on its next model preparation.

A settled or parked Goal owner closes the physical run through the existing loop finish and terminal capture, preserving its owner disposition without fake cancellation. The canonical completion review is skipped after owner settlement; technical budget wind-down retains its existing classified checkpoint path. The first-use mock provider regression covers actual create_goal, answer evidence, complete and helper wait/blocked tool paths.

Historical helper archive reads retain persisted delegation/owner linkage and current source/identity checks after helper cancellation; they grant no active work or controls. Active inherited assignment admission remains restricted to active helper states. A changed owner revision also closes the old physical turn at the existing boundary, preserving its immutable assignment pin.

## CI continuation repair on Windows

The original CI failures exposed legacy fixture assumptions rather than a reason
to release an unresolved liability or admit a stopped run with zero usage.
`b06b078da` makes the drain test distinguish a live in-flight provider call from
an OS process kill: redelivery cannot dispatch while that call owns capacity,
and resumes only after its authoritative receipt settles. The resumed transcript
retains the claimed message, one claim and the same root clock/reservation prefix.
The API paused fixture now supplies explicitly known finite historical usage;
a separate missing-baseline case proves Continue leaves its checkpoint unclaimed.
Windows focused results at that revision: worker 74/74 and API pause 7/7,
zero skips, using the isolated `nessie_goals_sol_20261007` database.

Shared checkpoint fixtures now execute their source through the actual worker,
creating a protected manifest, observed usage and meaningful closed work before
the canonical checkpoint writer runs. A manifest principal is provenance; an
entitled teammate may continue ordinary shared cloud work through the existing
checkpoint claim and persisted predecessor edge. The same predecessor predicate
serves assignment inheritance and evidence lineage. Actual caller identity,
selected team, private/personal/local boundaries, Goal ownership and delegation
identity remain intact. Copied scopes change; original bytes, source receipts
and source manifests do not. Each carried source and evidence read is authorized
for the actual successor. Managed-to-Standard Agent changes retain the old policy.
The additive pending-successor migration was deployed successfully on the
isolated Windows database; ordinary queued-policy immutability remains enforced.

`b26d80617` passed worker Goals 83/83 and context-state 51/51 with zero skips,
32/32 Turbo tasks in each gate. The latter includes actual inherited inline
archive expansion with exact original outer origin, forged-call rejection and
revocation. Archive directory follow-up was transferred to the context owner;
this result does not claim that owner's later listing changes were tested here.

The stricter denied cases exposed a production bypass: setup repeated the
conversation checkpoint claim after early source/Goal refusal. `ef923b8f9` makes
setup read only an already canonical claim. Its real database tests show revoked
and Goal-owned checkpoints remain unconsumed while an ordinary reply may proceed.
Private agents, PA principal pins, subscription/local pin fragments, delegation
roots, malformed predecessor edges and cross-team scopes remain denied.
Windows at this revision: worker lint/typecheck/build 96/96 Turbo tasks and
Goals 85/85, zero skips.

`3113dee66` shares `pinnedRunCloudModelFields` between normal loading and early
reply adoption before funding. Its actual provider request retains the source
cloud model (`gpt-4o-mini`) after the Agent switches to `gpt-4o`, with the original
managed policy, root and exact work. Resume adds no checkpoint or compaction
summary inference; the existing completion review remains permitted. Windows
at this exact revision: lint/typecheck/build 96/96 tasks and Goals 85/85,
zero skips. Stable logs: `Nessie-artifacts/goals-ci-compile-3113.log` and
`Nessie-artifacts/goals-ci-worker-3113.log`.

Final CI repair gate at `986a187a4` on Windows Minis, using the isolated
`nessie_goals_sol_20261007` database with `DATABASE_URL` exported: worker
lint/typecheck/build passed 96/96 Turbo tasks; `test:goals` passed 86/86 tests,
zero failures, cancellations or skips (32/32 Turbo tasks). This includes the
real drained-worker liability settlement, canonical shared-room Continue and
reply source gates, original model/policy/work inheritance, and the organization
budget denial before any provider call on an existing pinned model route. The
budget-denied run uses the existing failed disposition and user notice; no
unknown liability or allowance guard was relaxed. Stable logs:
`Nessie-artifacts/goals-ci-compile-986.log` and
`Nessie-artifacts/goals-ci-worker-986.log`. Provider requests here use the mock
harness; this is durable local database proof, not a real-provider or deployment
claim. API pause proof remains the separate 7/7 Windows gate at `b06b078da`;
the parent owns the combined API/CI verification.
