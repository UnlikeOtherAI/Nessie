# T3 source-to-backend boundary review

Do not enable retained T3 visibility from this tuple. The qualified passive
importer remains a useful prerequisite. Two additional generation races need
correction before composition with the physical and original-owner producers.
The physical reader is still unqualified source, and the original-human,
server-publication and user-facing consumers remain unbound. No live
cross-person disclosure or installed native exploit was executed in this review.

## Frozen scope

- Private integration: `426cafa72642f6addd72712779e3da639bb26084`.
- Public integration: `7bfc7da24ecc5908004c367e6f21121ad3c83bd8`.
- Physical-source branch, fetched read-only:
  `4b0bf7dbe34ce57f89553d89ffdb92f017f6bf77`,
  `t3/physical-source-producer`. Later branch pushes are outside this review.
- Original source: `25bf84ab07f53f141c20239c63e383823a9d5ea0`, read through Git
  objects in `C:/Users/ondre/Projects/t3code`.
- Exclusive Maxis worktree:
  `C:/Users/ondre/.t3/worktrees/Nessie/t3-f8346de7`, branch
  `t3/review-t3-source-boundary`. Its initialized public submodule has the same
  task branch and remains at the integrated pin. No owner code or pin changed.

Line references in findings name the frozen public integration unless labelled
physical-source. This review read the supplied/local instructions, Unslop,
overview/protocol/foundation/source-mapping/delivery/parity/review-closure,
testing and executor security guidance, final capture/custody reviews,
currentness correction and historical-value qualification. Earlier findings
are reconciled below rather than presented as new defects.

## F1 — P2: enclosing read leases outlive the last generation check

`src/t3-session/import/reads.ts:20-47` returns the promise from
`withReadonlySource`, which encloses `withReadScope`. Its last
`journal.requirePublished` is at line 45, inside both callbacks. Neither the
outer read nor its three exported wrappers checks publication after those
producer promises finish. The interfaces permit asynchronous final validation.
The physical-source implementation itself awaits the consumer before its final
resource check (`src/t3-session/source/owner.ts:92-95` at the physical checkpoint).

Concrete interleaving:

1. G1 is current and ready. Read projection, history or snapshot window for G1;
   both existing inner generation checks pass.
2. The owner or physical producer receives the successful callback result and
   awaits its final validation before resolving its enclosing promise.
3. Another capture advances the journal to G2. Its physical resource and human
   authority are still valid; a journal generation change need not revoke them.
4. The enclosing producer resolves. The read returns G1 as the current capture.

This violates the documented latest-published-capture contract. It does not
prove another person's access or a live exploitable route: that composition is
not wired yet. It is a distinct placement defect, not a reopening of the fixed
entry/engine-query races. The currentness tests advance during workspace opening;
their owner callback returns `use(...)` directly and the fixture source closes
synchronously. They do not hold the enclosing return after the inner fence.

**Required correction:** arbitrate the captured root and requested generation
after awaiting the complete producer call, as capture/resume already do in
`capture.ts:48-50,86-88`. Preserve fail-closed lease rejection. Do not change this
operation into a historical-generation read implicitly.

**Acceptance:** six authored cases in the adjacent acceptance file run all three
real read wrappers, holding either producer after the inner callback, completing
G2, then releasing it. Every pending G1 read must reject; a fresh G2 read must
succeed. Also exercise unavailable/conflicting G2 and real canonical revocation
at this boundary when those producers land. The six cases have not run here.

## F2 — P2: a late failed opener can invalidate a newer successful capture

`capture.ts:29` and `:67` set `proven` only after entering the snapshot consumer.
Failure before that point takes `journal.unavailable(admittedRootKey)` at
`:54` or `:92`. `state/journal.ts:176-178` updates whichever root the alias
currently identifies, with no generation or attempt predicate. By contrast,
`fail` at `:166-172` explicitly fences an obsolete failure by its generation.

Concrete interleaving: start capture/resume A on a known alias and hold its
source opener before the snapshot callback. Complete capture B on the same
alias, publishing G2. Then let A's opener reject, for example after a stale
manifest or transient helper-start failure. A has no `proven` value and sets
G2's `available` to zero. G2's successful capture is now unreadable until another
successful capture/resume restores it. No source replacement or actual G2
resource revocation is needed.

**Required correction:** associate pre-snapshot failure with the observation or
attempt it can invalidate, and compare that observation transactionally before
changing availability. Preserve genuine current source withdrawal; simply
ignoring every opener failure is not a repair. Keep the late failure evidence.

**Acceptance:** the adjacent file authors capture and resume cases with a delayed
failing opener, a real successful second capture, and actual journal/read checks.
G2 must remain published/readable. Add the corresponding current-failure case
to prove real unavailability still withdraws the affected capture. Neither new
case was executed here.

## Structural privacy edge requiring owner follow-up

`import/questions.ts:103-113` projects attachment context metadata but returns the
original context record when its `name` and `mimeType` already equal the projected
sentinels. That comparison does not include `label`. A structurally correlated
private/unknown attachment with sentinel name/MIME and a different sensitive
context label therefore retains that label. The original
`packages/contracts/src/composerContext.ts:94-111` permits these fields
independently, and the ordinary codec does not reject that combination.

This is a narrow source-derived counterexample to repeated attachment-context
projection, not a claim about permitted question IDs/text/options or arbitrary
prose. Those intentionally retained descriptors are unchanged. A fresh source
normally has a non-sentinel attachment name, so the existing canary fixture takes
the masking branch and does not exercise this equality case.

Owner acceptance should extend the existing historical-question original-codec
fixture with both `[REDACTED]` and unknown-sentinel attachment name/MIME, an
independent synthetic context-label canary, and the same exact attachment ID in
the declared answer. Verify the context label and all destination bytes/exports
are projected, while ordinary unrelated context labels stay exact. No runtime
reproduction was authorized or executed here; this is not a new qualified
privacy result. Redaction should depend on classification, not equality of two
already-projected output fields.

## Physical-source checkpoint

The reviewed branch makes a real machine-only doorway: daemon registration after
claim, a configured manifest, `withReadonlySource`, and process-local
`recognize(physicalSourceRecheck)`. The native command owns the SQLite connection;
the TypeScript side sends closed named operations rather than arbitrary SQL.
Held root/main/WAL/SHM/environment handles, volume-GUID paths, reparse refusal,
directory change signals, handle ACL checks, per-operation rechecks and bounded
MAC-framed private-pipe exchange are present in source. A bad authoritative V2
does not fall back to the legacy neighbour. No replacement engine is added.

These observations are not Windows API, compiler, ACL, signed-package, or
installed-runtime proof. Native tests and the installed producer fixture are
authored but unrun at the fetched checkpoint. Positive native launch evidence
from T03C's separate unintegrated branch does not qualify this command or reader.
I found no additional demonstrated path-replacement or MAC bypass in this source
inspection; that is not a blanket security approval.

The branch correctly reports
`legacyCopyProvenance: 'not_attested_by_original_source'`. The pinned original
`initializeV2Database` supplies no durable authenticated copy receipt. File
ownership, first-seen digest, current schema and a chosen local home do not prove
retrospective copy provenance or the original human. This remains an explicit
admission decision/prerequisite, not a new producer vulnerability. The branch
must not silently promote this value to an attested historical baseline.

`RetainedOriginalOwnerPort.withReadScope` is still only an interface. Its producer
must recognize the exact live physical callback, bind actor/executor/root/
environment/thread/capture and original-owner generation, and check current
same-person admission and revocation. A managed-start receipt or current computer
Admin grant cannot fill that role. No duplicate UOA profile or membership store
was found in the reviewed source additions. No authority producer was invoked.

## Real consumers and handoff contract

Private source search found T3 source models/migrations/tests, but no production
consumer of `captureRetainedT3`, `readRetained*` or `ExecutorT3SessionSource` in
the API/index flow. `admin/src/facades/executors/dev-tasks.ts:41-57` still requests
`/api/executor-sessions`; `api/src/routes/executor-session-views.ts:22-31` calls
the existing `listExecutorHostSessions`. This corroborates the documented missing
T3 flow. It is not an instruction to replace the shared list with a second UI.

| Existing machine operation | Input/result and lifetime | Authority/receipt obligations before tools can expose it |
| --- | --- | --- |
| `manifest` / `withReadonlySource` | Ordered configured aliases; held source/database/recheck callback; finite lease | Local resource policy only. No human grant, server-complete claim or serialized bearer reconstruction. |
| `captureRetainedT3` | Manifest + admitted alias; source/generation/high-water/snapshot digest + local readiness; finite | Real original-owner/physical ports and owned staging. A fresh generation is allocated; it is not a replay-safe external command receipt. |
| `resumeRetainedT3` | Same alias + exact generation; same local receipt; finite | Matching pinned fingerprint/layout/high-water and fresh authority. Changed contents require capture, never guessed resume. |
| `readRetainedProjection` | Alias + generation + exact original thread; original projection; finite | Fresh scope and published generation, including F1. Referenced/inherited threads still require the entitled result projection. |
| `readRetainedHistoryPage` / `readRetainedSnapshotWindow` | Same identity + original history/window arguments; original result/cursor; finite | Preserve original codec/cursor and capture generation. No unbounded tool JSON or synthetic stream contract. |
| Shell/history live subscriptions | Original descriptor schemas exist; implementation unbound | Needs T06/T07/T09 sequence, cancellation, epoch/runtime generation and current audience checks. Passive capture is not a stream. |

No WebMCP or internal/external MCP registration was delivered by this review.
Those owners must call the same admitted operations and preserve their unavailable
state until composition exists. T07 publication must serialize root advancement,
first source insertion and hydration completion, then recheck generation/current
authority before committing and before delivery. The documented two-connection
PostgreSQL race is still unrun; serial migration tests do not close it.

Capture retains exact IDs and ordered source records. `journal.catalog` orders by
thread ID for identity inventory; it is not the original mobile shelf order.
The original group/shelf/archive/settled order must come from the shared source
reducers with matching selection/preferences, not a sort of that journal list.
No complete original-client catalog, native Codex/Claude inventory, independent
native association, all-machine coverage or rendered three-source comparison ran.
Equal source IDs, titles or provider names must never merge app identities.

## Closed findings and verification limits

- The raw-mask-before-codec and `initialAnswer` findings remain closed for the
  qualified structural cases. Unknown historical masks now use the accepted
  withholding representation; they are not an automatic exclusion finding.
- Entry and in-query obsolete-generation fences, fingerprinted resume,
  frozen-V2 legacy divergence refusal and fresh legacy54 ordering retain their
  recorded qualification. F1/F2 cover different callback/failure windows.
- The original 11 build, 15 source and 32 importer passes are inherited recorded
  evidence, not executions by this reviewer. No sibling generated output was used.
- Older original-human/bridge/custody findings retain their recorded ownership
  and status. The unintegrated T03C repair was neither cherry-picked nor reviewed
  as final work here.

Executed on Maxis/Node 24.19.0: immutable Git/source inspection, public submodule
initialization, read-only physical-branch fetch, `git diff --check`, and
`node --max-old-space-size=128 --check` on the authored acceptance module. Syntax
success does not establish import resolution or passing tests. The eight new
acceptance cases remain authored/unrun and intentionally outside package gate
registration; no successful test count is claimed for them.

No dependency installation, compiler, Turbo, database, test suite, server/browser,
native build/install, provider/session mutation or personal source read ran.
ChatterBox tools were unavailable. No resource lane was reserved. Parent messages
reported only concrete scope/findings. No public commit, PR, release or pin change
was made; the private report/tests are the only delivery.

For a repair owner in a granted serial lane: move the adjacent acceptance cases
into the already registered public currentness fixture with imports adjusted;
do not add a public dependency on this private review file. Then run
normal `build typecheck` and `test:t3-session-import` through
`scripts/turbo.public.json`, concurrency one, exported isolated `DATABASE_URL`,
compiler at most 5120 MiB and tests at most 512 MiB. Check >=12 GiB free once at
launch and use only owned dependencies. No heavy window is requested for this
source-only review. Actual canonical producer, signed reader and Dev/WebMCP/MCP
journeys remain separate required evidence. A review of the future integrated
final tuple requires a new task.
