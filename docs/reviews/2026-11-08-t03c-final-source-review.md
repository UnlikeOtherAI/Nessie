# T03C final-checkpoint source review

**Do not qualify or integrate this checkpoint yet.** The original bridge
admission bypass has a substantive source correction, but two independently
identified public-path defects remain: expired authority can reach effects after
awaits, and successful starts can fail their own exact replay at the quota.
Final-source functional, upgrade and installed-host evidence is also missing.
This is a bounded source review, not runtime qualification.

## Scope and preserved evidence

- Reviewer ran only on Maxis in
  `C:\Users\ondre\.t3\worktrees\Nessie\t3-35865628`, branch
  `t3/t03c-source-security-review`, initially clean at
  `ec1201bc3413d1bfbb7929f432dbde343670cb1c`.
- Private source: `a9e3460cc349e0df1b0ea82847ed4375424cf584`; its code parent is
  `07301f44049519b99f874a4a40dfc1af1e0746ad`. Public source:
  `fd8f1d49f9f3887c3e8d0e830e7664b3400d9844`. Both
  `t3/t03c-session-custody` branches were fetched; review reads used these Git
  objects, without integration into the review branch.
- Private integration `25bc5e26e9c92053a2218340c785cb4083e3852d` is an ancestor
  and the comparison merge-base. Recovery merge `b581e90e19` retains the
  interrupted private branch. The private gitlink still names historical public
  `5688c25c2d9cfa90cc9cf0d84de0403e95cbf0ed`; the public comparison starts there.
- Owner checkout `C:/Users/ondre/.t3/worktrees/Nessie/t3-8c00bf26` was read-only.
  Read its qualification record, draft migration
  `20261108004000_original_private_session_custody/migration.sql`, manifest diff
  and existing gate/resource logs. The draft SQL SHA-256 independently matched
  `9a091bbed4f0e8b7a128f84415d9a419be56c758b0735fe9c6663b5a63a0976d`.
  Neither draft nor manifest was modified, committed or frozen by this review.
- Read AGENTS, the fetched Unslop skill, foundation/protocol/parity/review-closure,
  original-custody, organisation-administration, testing/focused-gate,
  build-input and managed-runtime-custody contracts, and the prior source review.
  ChatterBox discovery returned no tools. No delegation or external messaging
  other than the parent report. No dependencies, compilation, suites, database,
  server, binary execution, credential or personal-session reads. Git diff
  whitespace checks passed for both comparisons. No functional pass is claimed.

All private line references below use `a9e3460`; public references use
`fd8f1d4`. SQL references use only the hash-identified draft above.

## Findings

### F1 — P1: public effect paths outlive their admitted execution deadline

Public `src/session-authority-client.ts` limits a successful execute response to
at most five seconds, including request latency. However,
`src/coding-session/managed-bridge.ts:296-327` calls `owned` (which checks expiry
through `requireManagedSessionEvidence`) and then awaits replay lookup, state
read, status derivation and command claim before writing the request and starting
the host. There is no subsequent authority check at either effect.

Concrete scenario: a valid original A0 caller sends to an admitted managed
session. The execute check succeeds, but filesystem/status work stalls beyond
the five-second deadline. When it resumes, lines 324-327 still claim and write
the send and ensure the host. An owner withdrawal during that interval cannot
be repaired by the later publish check: it can withhold the result, but the
request has already reached the host. This needs no forged scope or unadmitted
session. Interrupt and human Close use the same routine.

The same incomplete boundary exists for start: lines 275-281 check before
`writeRequest`, then await it and launch the host without another deadline
check. Answer handling at lines 468-475 passes no authority/consume callback
into `session-answer.ts`; that function performs further awaited reads and can
write a secret destination or answer inbox at lines 149-171 after admission
expires. The existing personal-host gate is independent and does not consume
this session selection/deadline. `session-requests.ts` writes request ID, kind,
text/answer and timestamp; these calls do not carry the finite session authority
to a later host consume.

**Repair:** retain the exact operation/selection and check the current execution
lease after waits, immediately before request/secret writes and host creation.
Where work crosses a queued host boundary, define and consume the same deadline
and revision/epoch reference at that effect owner; publication is not an
execution fence. Preserve already-written intent as uncertain when authority
is lost, rather than deleting it or claiming rejection means nothing happened.
This requires the existing bridge/host authority interface, not an importer or
new gateway. Prove delayed read/claim/request-write/host-launch and answer paths
through actual handlers, with expiry and withdrawal between boundaries. A check
at function entry or a mocked successful owner port does not close this finding.

### F2 — P2: exact managed-start reconciliation is blocked by new-start checks

Public `src/coding-session/managed-bridge.ts:226-251` deliberately skips the old
replay path for bound calls, validates current agent/root/target, scans live
sessions and enforces the quota, and only then calls `claimManagedStart`.
That helper is where the retained immutable outcome is read.

Concrete scenario: a successful start fills `maxLiveSessionsPerOwner`; its
`accepted-starts/<command>.outcome.json` exists, but the bridge/daemon fails before
the result is durably reconciled upstream. An exact authorized retry reaches
the public start handler while that session is live. Lines 244-248 throw quota
exceeded before lines 250-251 can return the original outcome. Removing the
original folder similarly fails target resolution before replay. The record is
preserved but cannot fulfill the documented recovery path.

**Repair:** after current identity/operation/custody admission, resolve a matching
retained start outcome before checks that apply only to a new launch. Keep
conflicting or metadata-only records uncertain. Do not relax current disclosure
authority, change the command identity or start a replacement host. Exercise a
real bridge retry at a full quota and after root removal, plus crashes before
and after outcome persistence. The five public tests currently exercise grammar,
evidence matching and result projection, not this actual start path.

## Corrections supported by source inspection

- **Actual command selection:** private
  `executor-session-command-authority.ts:37-134` derives scope outside tool
  arguments from the original binding/generation, selects at most 32 admitted
  identities and revalidates the original rows instead of choosing a new page.
  `executor-commands.ts` stamps creation and checks delivery. Public
  `mcp-dispatch.ts` and `mcp-session-manager.ts:395-442` validate execute after
  session acquisition and publish before result sinks. Bound bridge dispatch
  routes to managed operations and refuses external Queue/Push/Steer; independent
  persisted managed-start evidence is required. This addresses the prior
  namespace-only bypass in source, subject to F1 and runtime proof.
- **Fresh human admission and locks:** private
  `executor-session-authority-check.ts:24-76` first authenticates the signed
  daemon call, prepares fresh captured human authority outside the effect
  transaction, then re-enters daemon connection locking. Command checks require
  `acceptedAt`, an allowed receipt state, uncancelled/unexpired payload, current
  binding, epoch/revision and exact selection digest. Owner consume locks
  executor/org/user/team/project and current credential references
  (`executor-private-session-owner.ts:128-144`); selected admissions are locked
  by the command verifier. View/action preparation uses the persisted requester,
  not a machine identity converted into human authority. Lock contention and
  deadlock/retry behavior still need the final migrated run.
- **Views and actions:** `executor-session-view-authority.ts` captures a fresh
  origin, exact selection and requested-until value. Reconsume compares the
  retained request and scope; `executor-session-views.ts:137-151` checks frame
  intake against it. `executor-session-actions.ts:121-136` checks the pending
  action, fresh actor, original scope and deadline. Public surface calls have
  both execute and publish guards. F1 is downstream of those real guards.
- **A1 is read-only:** `executor-private-session-owner.ts:89-114` requires exact
  original human/org/team and fresh UOA admission; only control requires the
  current accepted execution credential and retained original proof.
  Thus A0 expiry/collection does not by itself erase A1's read ownership.
  Purpose-bound receipts cannot be used as control receipts. Explicit renewal
  in `executor-owner-renewal.ts:17-70` requires live original or exact non-null
  family/connection/client-domain continuity, not an unrelated same-subject login.
  A1 mobile control still needs T05/T08's original-host/delegation interface.
- **Disclosure and garbage collection:** public
  `session-result-authority.ts` projects only one validated text document, removes
  outer metadata/sidecars and refuses unselected session IDs. Private
  `executor-session-result-authority.ts` validates before encrypted persistence;
  result reads reconsume original authority under locks. Attachment admission
  refuses a scoped coding command, including when its payload has been collected
  but its binding still carries the original generation. Guarded MCP failures
  omit raw error objects; unexpected bridge stderr is fixed text. These checks
  do not establish historical log erasure or arbitrary provider transcript privacy.
- **Start evidence:** `managed-session-start.ts:18-76` retains a separate
  exclusive journal/outcome, refuses metadata-only or conflicting recovery and
  does not read history or restart on a successful replay. The final start
  code requires a newly written request and `spawned`/`live` host result before
  writing the outcome. In `host-spawn.ts`, `spawned` means OS child creation
  succeeded; it does not prove provider readiness, request consumption or an
  installed protected host. F2 prevents some otherwise valid replay consumption.
- **Receipt truth:** private `executor-command-results.ts` keeps ordered receipt
  transitions, terminal digest equality and explicit unknown-outcome reconciliation.
  The signed execute route requires an acceptance receipt even for unknown
  commands. Result admission checks unique command/session evidence and refuses
  older/unknown observations. Neither a structural digest nor a synthetic
  signed daemon result independently proves real local execution.

## Draft SQL and UOA authority

Draft lines 190-203 reject pending/confirmed continuations on a user subject
mutation, including a prepared target with no assignment. This happens at the
mutation, not only at a failed consume; restoring the subject does not clear the
rejection. Lines 249-250 install the subject-change trigger. Owner invalidation
is monotonic; team DELETE and placement/project changes also have explicit
fences. These are source corrections to the prior restoration/DELETE findings,
not a replacement for final migration/concurrency proof.

Lines 431-450 correct the operation-grant trigger: a bound private executor
requires an exact, noninvalidated, subject-pinned product Admin assignment and
same-organisation agent. It neither inserts nor requires an
`organization_members` mirror for that branch. The service writer still uses
`lockExecutorAssignmentAuthority` and `requireManagedExecutor` before writing.
The SQL check is referential defense, not a new UOA membership authority.
The existing non-private/local branch is outside this correction; this review
does not certify a repository-wide UOA cutover. Do not satisfy any failing bound
fixture by seeding duplicate membership rows.

## Windows helper: missing prerequisite versus installed proof

Read-only filesystem checks found neither
`executor/native/target/release/nessie-executor-native.exe` nor the runner's
adjacent `node.exe` in the owner checkout. Existing resource/install records show
source dependency preparation and no native build. No installed credential/state
directories or binaries were inspected or executed.

`src/state-security.ts:43-64` requires the packaged marker and an ordinary helper
beside the running executable; it intentionally has no arbitrary-helper fallback.
`scripts/run-tests.mjs:16-27` documents the local test prerequisite:
`cargo build --release --manifest-path native/Cargo.toml`, then a matching Node
copy beside that output and the packaged marker for the test subprocesses.
This diagnoses the local ACL-helper absence as a missing build product, not
evidence that the ACL implementation is broken. It does not prove that building
it is the only remaining host blocker.

The exact public diff changes real executor runtime and protocol inputs.
`scripts/native-ci-inputs.mjs:31-72` therefore selects Windows packaging through
`runtime`; `native/` itself is unchanged, so the standalone Rust-helper change
flag is not selected. The changed Windows runtime graph warrants its scoped
candidate/installed verification later; it does not warrant unrelated app builds.
This review's explicit SOURCE/TINY restriction overrides that later scope: no
build/install is authorized here.

Next owner step, once Maxis has an allocated heavy lane: use its own exact-source
checkout to build the missing release helper with the locked Cargo inputs
(`native`, its updater/windows-common/windows-provenance dependencies, icon and
build identity), then run real ACL/state and bridge fixtures through the supported
Windows runner. Record source SHA and artifact hash; do not copy an unexplained
sibling binary or treat the packaged environment marker as installed provenance.
For personal-host proof, separately prepare the exact runtime candidate, signed
helper/service/tray and final launch-consumer manifest, verify the existing
publisher/EKU/timestamp and protected installed release, then exercise its real
host/job/custody lifecycle. A development helper or synthetic start cannot supply
that evidence (`managed-runtime-custody.md:153-197`).

## Acceptance blockers and qualification order

Existing logs corroborate private **33/33**, public **5/5** and worker **4/4**,
zero skipped, on intermediate working trees. `focused-5.log` records 25 Turbo
tasks; `worker-focused.log` records 39. They are not this reviewer's runs and do
not qualify the final SHA pair. The final public host-outcome change and private
action/timeout/sidecar changes postdate the relevant evidence. API/old-schema
upgrade, final-source type/lint and focused reruns remain pending. Preserve all
three disposable databases, recovery manifests, failed runs and journals.

1. Repair F1/F2 on the implementation branches and retain exact recovery inputs.
   Add handler-level delayed-effect and retained-outcome cases; do not substitute
   grammar-only checks or authorization-success mocks.
2. When resources permit, record one final private/public/draft-SQL tuple. Run
   registered focused Turbo gates on dedicated migrated targets with exported
   `DATABASE_URL`, UTC and bounded concurrency, including API and old-schema
   upgrade, subject change/restore without an intervening consume, and reference
   contention. Run final scoped types/lint. Freeze SQL only through its owner's
   normal qualification process; keep the historical gitlink until accepted.
3. Complete the own-source Windows helper and real bridge/host checks above:
   admitted start plus unadmitted same-key/external histories; raw MCP and wrapper;
   viewer/A1 read versus action/renewal; expiry/revocation during awaits;
   sidecar/raw-error refusal; crash/receipt/replay and stopped-holder evidence.
4. Close the separate catalog contract before claiming the user's full brief.
   Private `executor-session-command-authority.ts:69-83` orders by session UUID;
   public `managed-session-list.ts` preserves that admitted order. There is no
   legacy/native admission producer. This is secure command selection, **not**
   exact T3 catalog membership/order on each machine. T04/T05 must supply proven
   original-human/generation + native/source/root/capture associations; T07/T08
   must consume original shell ordering/paging and the admitted source mapping.
   Compare original IDs, ties, archived/nested/empty/old sessions and complete
   pagination per machine. Do not weaken custody, expose unadmitted rows, adopt
   inventory or implement a separate importer/gateway inside this repair.

The owning surfaces remain Dev and Computers Sessions plus existing agent tools.
No rendered UI changed in this review and no screenshot or browser qualification
is claimed. The report is the only deliverable; no PR, merge, watch, pin update,
native installation or production cutover is part of this task.
