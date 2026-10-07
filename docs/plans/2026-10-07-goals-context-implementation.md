# Goals, context and learning implementation acceptance

Owner: Sol implementation. The [accepted plan](2026-10-07-goals-context-and-learning.md)
and its one completed independent review round remain the scope authority.
This checklist distinguishes source implementation, structural verification,
browser verification and actual model/economics evidence. An unchecked case is
not delivered. Goals and context strategy are independent mechanisms.

## Frozen source baseline

- Nessie accepted-plan base: `7a91373235ee6278a1d38d9f9a7bd4d937441332`.
- Pre-upgrade deep.agent control pin: `9a746c62674ebd429658f7d5873fab714634e098`.
- Integrated immutable dependency pin: `b5b73fecf604efd369b47aa9aa3a40cd74085958`;
  upstream PR 9 merged as `da9a2cb7df3fc92cc000d5cfdaa9d90e4111405b`.
- Shared-core source base: `5b96cfa4236dd07c27f9f2dc653434ab6eb6518a`.
- Dependency diff: 47 files; existing compaction, window arithmetic, prompt layout,
  closed-skill validation, identity/memory packaging and optional learning changed.
  Adding imports does not demonstrate adoption. No economic comparison has completed.
- The pre-upgrade model baseline and post-upgrade Standard control must remain
  separate eval configurations. Actual wire/cache support is still unverified.

## Source and structural acceptance

- [x] Shared manifest protects exact admitted redacted bytes, hashes and ordering.
- [x] Atomic working edits support notes, exact spans, whole-group reordering and
  evidence eviction/retrieval, with server-assigned lineage and revision guards.
- [x] Nessie admission persists immutable bytes and source/version references;
  revocation gates every inference/resume, including dependent notes.
- [x] Tool/image protocols remain whole through edits, compaction and overflow.
- [x] Evidence commits and resolves before truncation/eviction; crash-write failure
  is surfaced and cannot acknowledge a durable managed view.
- [x] Standard/Agent-managed choice propagates through every canonical reader and
  writer, prepared runs, Agent Store and delegation; builtins stay read-only.
- [x] Goal lifecycle/dispatcher has exact owner mapping, consent, criterion-linked
  completion, finite root budget, user-input priority and idempotent continuation.
- [x] Goal card/composer and ticket doorway/control mapping are reachable.
- [x] Technical reservations account for concurrent settled and outstanding usage,
  preserve conservative uncertainty and never create a customer-credit authority.
- [x] Capability directory includes outcome descriptions, instance identities and
  factual missing-metadata discovery for connectors and local programs.
- [x] One generic durable worker inherits resolved route/model/effort/context and
  root allowance; capabilities project discovery without granting authority.
- [x] Questions, resumed assignments, cancellation and result/evidence retrieval
  bind the exact actor/account/assignment; safe local/subscription lanes are covered.
- [x] Wire instrumentation records hashes, cache usage, latency and priced/unpriced
  usage without sensitive payload logging.
- [x] Versioned policy evolution enforces train/dev/heldout and finite budgets,
  rejects failed gates, supports rollback and defaults to inactive.

## User-flow and model proof

- [x] Headless component/API fixtures: Goal controls and ticket activation, composer
  metadata and recovery, Standard/Agent-managed save/redraw, Simple/Advanced,
  built-in/read-only protection and worker result/run doorways at desktop/phone sizes.
- [x] Persisted contract tests and the [thirteen-case acceptance map](2026-10-07-goals-context-delivery.md#acceptance-map)
  identify structural coverage and its remaining empirical limits separately.
- [x] Frozen resettable task fixtures with independent outcomes and source receipts.
- [x] Finite provider allowance, serialized-request instrumentation and unknown-usage
  stopping behavior. Both initial live observations failed before a usable comparison.
- [x] Synthetic heldout rejection, promotion revalidation and rollback exercised;
  background learning remains off.
- [ ] Full authenticated Task Details/browser-form/login/restart journeys and
  live-model ordinary chat, unrelated-question and long-work completion benchmarks.
- [ ] Completed paired Standard/Agent-managed and direct/worker comparisons at the
  same model/route/effort/root allowance, including actual cache and full attempt costs.
- [ ] Policy trained and promoted from real-provider heldout quality/economic evidence.

No quality improvement, measured savings, deployment or live-provider success is
claimed by this checklist. The orchestrator owns integration and final PR delivery.

## Context tranche verification

The deep.agent Windows gate passed 203 tests and a restricted fresh Git consumer
installation. Nessie has source integration for exact assignment/source receipts,
atomic fenced working edits, pre-presentation original evidence, isolated inline
worker state, coherent strategy pins, actual wire metrics and inactive bounded
policy experiments. The focused context acceptance gates are recorded below; broader integrated
acceptance and real-provider evidence remain separate.

The first Nessie context database gate passed 25 cases with five failures and no
skips. Three own fixture/revalidation errors were corrected: strict stored training
hashes, initial isolated-view revision, and required channel team/project seed.
Two controller lifecycle cases needed the parent's explicit mock-provider setup.
The shared authorization fixture now performs a lossless bounded checkpoint write
and checks its readback under the actual execution fence. Original collectors
bound combined nested bytes and remove transient originals after archive writes.
At `f254a3d48`, Windows worker/admin typechecks passed 37 tasks, worker lint passed,
and Goal tests passed 23 cases with zero skips. The context gate passed 32 of 35
cases. Its failures exposed recursive Goal instruction attachments, bloated
maintenance proposal metadata and a giant-input secret-scanner exception; these
were fixed without raising context or evidence bounds.

The `9f95bf1f0` context gate passed 36 of 38 cases with zero skips, including the
Managed 60-turn lifecycle, full policy DB gate/rollback and nested-output bounds.
Two remaining failures were corrected: newly read JSON span sources now enter the
admitted source set, and Standard compaction deduplicates immutable source triples
instead of multiplying the same dependency on every retained group. At
`d58cc70e5`, Windows typecheck/build/context passed 65 Turbo tasks and all 38
context cases with zero skips. Both Standard and Agent-managed completed 60 turns,
maintenance, reload, physical continuation and revocation. Two lint line-length
errors were corrected in later commits.

Production generic admission/discovery hooks were restored in `7b5f8ef6d`, before
funding selection. Pinned workers cannot take a budget-degraded model route.
Temporary outstanding root capacity uses delayed queue redelivery; a reservation
replay never authorizes a repeated effect. Cancellation after admission and unknown
external outcomes retain liability. The image-compaction regression asserts a
whole closed batch and its retained token allowance rather than requiring every
image near a boundary to be removed.

Advanced Settings browser verification passed on Windows at `9f95bf1f0` using
the real components with a fixture API at 1280 and 390 pixels. Both strategy saves,
Simple/Advanced redraw, built-in Standard and read-only guards passed with zero
page errors. Sixteen screenshots are committed in
[e2e/screenshots/agent-setup](../../e2e/screenshots/agent-setup/README.md); the
Working context control was visually inspected on desktop and phone. This proves
fixture writes and redraw, not a durable server Agent update or deployment.

Finite classifier requests now preflight exact native serialization before root
reservation, admit protected requirements and archive the final body under the
current executor/source fence before dispatch. Their physical usage callback
settles the same root, and frozen policy evidence requires an explicit native
`decision` route. Missing usage retains conservative liability. Final integrated
native-call and continuation coverage remain the orchestrator's acceptance gate.

At `3af9f71b2`, Windows worker lint, typecheck, worker build and the focused
context gate passed: 65 Turbo tasks, 39 tests, zero skips. The added canonical
Agent persistence case proves durable strategy save/read and actual queue-trigger
pinning; a later Agent change cannot alter the queued run. Its built-in fixture
respects the existing owner constraint. The raw evidence case also proves
continuation/restart recovery through persisted predecessor scope, denies a
peer sharing only a technical budget root, and recovers inline originals beyond
the latest-reference hint through the bounded directory.

The final archive reuse correction `db49bd539` preserves distinct complete
authority receipts, including versions sharing a source ID. Its Windows rerun
passed worker lint and all 65 typecheck/build/context Turbo tasks, with 39 tests
and zero skips. The archive reuse regression verifies that the original receipt
still reaches the access callback after a newer receipt is appended.

Final commands ran in the isolated Windows verification worktree with
`DATABASE_URL` and `NESSIE_DB_URL` exported for `sol_context_checkpoint`:

```text
pnpm --filter @nessie/worker exec eslint src test/db/context-evidence-read.test.ts \
  test/db/context-strategy-persistence.test.ts test/db/run-context-storage.test.ts --max-warnings 0
pnpm exec turbo run typecheck build test:context-state --filter=@nessie/worker --concurrency=2
```

That context baseline was frozen at the tested commit; later regression integration
and the final source freeze are recorded below. No verification services remained
from that baseline.
The Mac performed source edits and Git operations only.

The evidence tiers above remain the orchestrator's integrated acceptance audit. No worktree-local artifact is the sole record of browser proof:
the sixteen screenshots are committed. Learning remains disabled; synthetic
policy database receipts prove gates and rollback, not provider quality or costs.

The final context regression tranche fixes exact source dependencies during
canonical lead/design delegation, restores the durable own view on executor
takeover, and saves meaningful closed terminal work before pause. New physical
Goal manifests reconcile original/current effective requirements; intermediate
revisions remain exact source-gated evidence outside the active view. The actual
controller/archive database fixture checks active bytes, immutable predecessor
state and current-source revocation. Final targeted proof is recorded below.

At `a385611a5`, the Windows isolated database gate passed 96 compile/lint/type
tasks. Context state passed 49 of 51 tests and existing-path integration passed
36 of 38, with zero skips. Both failures reached the new generic temporary
worker's private placement boundary after successful named delegation; that
separate worker-owned correction is pending. Ticket work, actual crash takeover
without a crash snapshot, completed effect replay, meaningful pause/Continue/reply
work, source-gated archived Goal bytes, disclosure/memory paths and both 60-turn
context strategies passed. Latest exact per-revision/instruction receipt checks
and graceful explicit owner settlement are being verified separately.


## Final context regression proof

At `2b1fb6b88dfebb0354b8efd39f4457b7e087c516`, the isolated Windows verification
worktree passed all 96 worker/team-admin lint, typecheck and build Turbo tasks.
The sequential focused suites passed 65 Goal cases, 51 context-state cases and
38 existing-path integration cases, with zero failures, cancellations or skips.
`DATABASE_URL` and `NESSIE_DB_URL` selected the exclusive `sol_context_checkpoint`
database, `TZ=UTC`, and the deterministic CI encryption fixture was exported.

```text
pnpm exec turbo run lint build typecheck --filter=@nessie/worker --filter=@nessie/team-admin --concurrency=2
pnpm exec turbo run test:goals --filter=@nessie/worker --concurrency=2
pnpm exec turbo run test:context-state --filter=@nessie/worker --concurrency=2
pnpm exec turbo run test:context-integration --filter=@nessie/worker --concurrency=2
```

The actual approved outcome journey now passes through manager design, named
specialist, temporary worker, canonical fan-in and the original chat. Admission
consumes the longest matching prior projection, preventing a shorter raw prompt
prefix from duplicating inherited tool exchanges. Duplicate tool-call validation
remains strict. Component source receipts preserve the raw human task without
parent-only instruction dependencies; new derived exchanges retain all exact
admitted input dependencies, including an archived Goal revision. The isolated
derived-block check denies access after its source is revoked.

The first-use Goal runner cases passed creation, idempotent live binding, native
answer and completion, waiting, blocking, live amendment and text-only provider
Pause. The loop records observed usage and meaningful text before checking
cancellation, pause and settled work, before review or new effects. Terminal
capture retains the old admitted protected assignment during amendment without
injecting the new specification. Pause, Continue, human reply, actual crash
recovery without a crash snapshot, completed effect replay, ticket work,
disclosure/memory gates and both 60-turn context strategies passed.

That verification stage froze runtime source at `fdb038366`. The sibling-effect boundary
contract (`f168b1ba3`) distinguishes a physical helper wait from queued sibling
dispatch; Goal lifecycle forwards it through the same owner reader. Final shared
sibling/fan-in changes are included in that source head. Their exact final combined
verification belongs to the Goal owner and orchestrator, rather than being
represented as part of the earlier `2b1fb6b88` gate. The final own commit changes
only this evidence record. No server or verification job remains owned by this
tranche. All source commits are pushed; PR creation and final integrated CI,
browser and real-provider acceptance remain with the orchestrator.

Learning is inactive. Mock-provider and database execution prove structure and
durability; they do not establish model quality, actual provider caching, economic
savings or deployment.

## Archive retrieval and current source authority follow-up

The single archive reader resolves inline outer receipts through the canonical
admitted predecessor chain and binds the actual physical origin to the immutable
tool-call hash and worker context key. Technical-root peers and forged outer
origins are denied. All three directory routes share one finite page reader:
each returned row and supplied cursor receives current source and hash checks;
`countScope: "page"` counts only validated page rows. A full page's cursor permits
an empty next-page probe, without global counts or unvalidated lookahead.

At `88a07e5551970d91a040f3d661e7a52644cdd881`, Windows passed 96 worker lint,
typecheck and build tasks, 52 context-state tests and 103 generic-worker tests.
All tests had zero failures, cancellations and skips. The actual worker journey
also verified returned archive paging beyond the sixteen-reference compact hint.

The final source correction at `4967d9ec8b4abc53b874dd30961bb5a0d05433bf`
uses the existing selected-team predicate for ordinary message-version reads.
Unchanged public source bytes moved into another team are denied by direct and
inherited evidence reads, successor preparation and root provider admission.
Explicit room sharing retains its separate live grant: the original is readable
with the grant and denied after revocation. This exact revision passed all 96
worker lint/typecheck/build tasks and all five focused `test:context-evidence`
cases, with zero failures, cancellations or skips. The broader 52/103 test counts
belong to the earlier revision and were not rerun for this narrow source change.

Both stages used the isolated Windows `goals-context-sol-verify` worktree,
exclusive `sol_context_checkpoint` database and canonical Turbo routes with
`DATABASE_URL` exported. Logs remain in that mirror's `.artifacts/archive-88-*`
and `.artifacts/archive-496-*`. No emitted source JavaScript, verification job,
server, paid-provider call or new authorization engine was introduced.
