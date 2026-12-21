# Admitted working context

The Standard and Agent-managed strategies share one run admission, source gate,
evidence store and provider-neutral manifest. The agent's existing Advanced
settings own the choice; its contextual doorway is the configuration editor.
Built-in agents stay Standard and read-only. Agent Store snapshots carry the
choice. Queue admission pins strategy and policy revision; later configuration
edits do not change an admitted run or its continuation.

The controller admits exact redacted requests, ordered authorized amendments,
Goal assignment blocks and server instructions as protected blocks. They cannot
be summarized, silently trimmed or edited by the model. Canonical Goal ownership
and assignment lookup remain [the Goal service](goals.md), not a parallel store.
Continuations and generic workers inherit the parent's admitted requirements;
source snapshots never become grants. Capacity failure stops execution instead
of shortening protected material. Generic worker discovery remains a capability
projection of the actual actor's existing access.

New conversation-group IDs include the exact physical context scope (principal,
selected team and run or inline-work key), content hash, revision and offset.
Continuations keep inherited IDs, protected bytes and original source lineage;
repeated history is admitted under the successor's namespace instead of colliding
with its parent's blocks. Existing manifests and evidence IDs are not rewritten.
Duplicate IDs and inconsistent scopes remain integrity failures. Switching an
agent's setting affects fresh work only and cannot reset a continuation's strategy,
policy, model pins or spent root allowance.

The model-facing `context_view` operation is the machine-only home for the run's
plan and work log ([below](#work-log-and-plan)), inspecting working block
IDs/revisions, retrieving retained evidence, and (only in Agent-managed)
proposing broad edits: whole group retention/reordering, bounded notes and exact
spans. It is always active in a run that has a working view and is never
released to make room in the schema room (`CONTEXT_VIEW_TOOL_ID` in
`packages/runtime/src/tool-catalog.ts`), whatever the to-do switch says. The
harness assigns roles and source dependencies. It
preserves complete call/result/image groups, required interactions and protected
ordering. Standard compaction uses the existing shared compactor with Nessie's
canonical grouping and image estimator; it has no independent authority path.
A page size above its bound (16 entries for `inspect` and `evidence_directory`,
4,000 characters for `evidence`) is read at the bound, and `nextOffset` or
`nextCursor` continues it; it is not an error.

Each working view commits through the current run executor fence and revision
CAS. A lost fence, changed revision or failed crash checkpoint throws before
continuing; the tool never acknowledges durable success on a failed write. The
working view has no byte cap: its live blocks are what the model sees, which
compaction keeps inside the real context window, and its receipts and source
graph are the run's disclosure basis, which is never cut to fit a number.
Available complete redacted tool outputs and original admitted groups are
archived before the loop's truncation/eviction boundary in run-owned
`run_context_evidence`, separately from crash/model state. Decoded evidence has a
concurrent, aggregate 32 MB run allowance. A result already shortened inside an
upstream reader cannot be reconstructed by this boundary; reader-level evidence
retention must be verified separately.

The allowance bounds what a run keeps, never how much work it does. When a new
original would pass it, the same transaction retires the run's oldest retained
originals until it fits (`retireOldestContextEvidence`): payload emptied, bytes
zeroed, `retired_at` set. A retired row keeps its id, content hash and source
receipts, so the run's disclosure basis and every working view's receipts are
unchanged, and its receipts no longer count against the allowance. Never retired:
what a current working view of the run can still expand — the archives of the
groups still in its blocks, and evidence reads the model asked for (`format:
'json'` spans) — the originals its open plan steps name and those its work log
touched in the current or the just-closed condensation epoch
(`workEvidenceInUse`), and originals younger than ten minutes, which the model
has just been handed. A `block:` span outlives its block once compaction or an edit evicts
it, and the edit validator rejects it from then on, so it protects nothing
(`isExpandableSpan`); without this, every group a long run ever admitted would stay
protected and the run would still stop. Reading a retired original still checks its sources first, then
answers `ContextEvidenceRetiredError` — an ordinary tool answer saying the original
is no longer kept and the shortened copy in the conversation is what remains; the
same bytes arriving again are retained again. The evidence directory and worker
receipts list retained originals only. The allowance never ends a run. Retirement
is all or nothing: when the candidates cannot release enough, none is retired.
A tool's complete result (`retirable: true`) that still does not fit — one
original larger than the allowance, or only referenced and recent originals
left — is kept as its receipts only, retired on arrival, so a read of it answers
`ContextEvidenceRetiredError` like any retired original. Everything else (the
archive of a group in the live view, a decision request, a Goal revision) backs
the working view or an audit record and is kept even past the allowance; the
live view it backs is bounded by the model's window. Within one call, a tool's
originals above the same 32 MB keep the newest and drop the oldest
(`tool-original-output.ts`); an original that cannot be safely redacted still
ends the call, because it must never reach storage unredacted.
`context_evidence_capacity` is never produced; the notice key stays only so
that older messages still render.

Tool-result preview caps include their generated truncation notice. A literal
notice inside source text grants no exemption: every oversized result is cut,
including a previously shortened result passed through a smaller cap. The
omitted-character count is calculated from the current cut, never parsed from
source content. Complete redacted originals remain in the existing evidence
collector before shortening. Reapplying the same or a larger cap is stable
because the whole preview already fits.

Before every main, utility or worker provider call, source authority is resolved
again with live selected-team/UOA entitlement predicates. Exact immutable document
versions, conversation snapshots and room-share grants are rechecked. A revoked
required source parks/fails the run; deleting it from a summary is not permission
to continue. Derived notes and exact spans retain server-assigned dependencies.
Evidence retrieval checks its own source lineage before decompression.
Knowledge-version rechecks use the same canonical principal as the original KB
read: the authorized effective person from the run's actor context when present,
otherwise the autonomous agent. The source receipt grants nothing; current UOA
membership, selected team, document entitlement, exact version/hash and retained
basis must still pass. A person's permitted private document must not be
misreported as revoked merely because the bot does not own that space.

Context source checks renew the same captured human through the worker's existing
authority admission before consuming its bounded entitlement receipt. A long
provider or native tool call cannot turn receipt expiry into a false revocation.
The loop checkpoints each completed tool exchange, including its persisted audit
IDs, before the next working-view admission. If that admission commits but a
later read or checkpoint fails, recovery uses the same closed exchange rather
than replaying it with new audit IDs. The transcript hash guard, current-source
checks, executor fence and revision compare-and-swap still apply.

Final provider serialization records a content-free receipt in the existing
invocation/usage metadata: exact serialized payload hash/UTF-8 size, actual message
ordering, tool schema, system prefix and cache-hint hashes. OpenAI chat receipts
are taken after dialect transformation; Messages and subscription Responses
receipts are taken after their native mapping. No message text, image bytes,
headers or credentials enter receipts. Provider usage, cache reads/writes, latency
and existing priced/unpriced ledger fields remain the accounting authority.
Receipt existence is transport evidence, not proof of savings or outcome quality.

Policy evolution remains inactive until finite, frozen paired evaluation and
heldout gates pass with whole learning costs included. Source tests, database
proof, browser proof and live-provider economics are separate acceptance tiers in
[the delivery ledger](../plans/2026-10-07-goals-context-delivery.md).

A worker reporting `needs_capability` closes and durably admits its report
exchange before parking with `{workerAssignmentId}`. The owning parent may extend
its permitted discovery through the one existing suspension/resume service. It
gets no new grants, model or budget. The wait writes a bounded machine-owned note
without a paid utility call; source-gated working state remains in the manifest.

Queue admission captures a coherent strategy and policy revision for ordinary runs, restarts, continuations and delegated children. Later agent setting changes do not alter this pair. Kimi transport streaming does not change the resolved reasoning effort. Goal children read the canonical assignment through persisted delegation authority, without owner controls.

The bounded policy research API is deliberately machine-only:
`@nessie/worker/context-policy`. Importing it starts no worker. Explicit agent edit
authority and selected-team access govern enabling, proposals, experiments,
activation and rollback; `contextLearningEnabled` defaults to false. Registered
server-owned train/dev/heldout fixture programs reset fresh product runs and judge
outcomes independently. The proposer receives training run references only, and
can return bounded prompt/note/block policy fields; revision and ancestry are
server-assigned. No generated code, grant or executable policy is accepted.

An experiment declares repeated pairs, frozen reset/oracle hashes, configuration,
accounting mode and a finite trial count before starting. Trial slots commit
before execution and remain spent on uncertain failures. Every run uses the
existing runner and shares one ordinary root of the agent, which needs no call,
token or time limit. Ledger receipts must include physical
retries, exact wire evidence, cache usage, latency and comparable full provider or
configured customer bills. Unknown usage never holds a proposal or trial back,
but it leaves the bill open, so it cannot promote a policy: the savings verdict
waits for a complete bill.
Training admission requires exact registered train-fixture reset provenance and
complete physical ledger receipts from the same root; development and
heldout traces cannot be supplied as training. The development gate freezes its
actual spending scope before heldout execution and revalidates those receipts
after restart. The final heldout gate charges every root proposal, training,
development, heldout, retry and auxiliary call. Future heldout bills are never
retroactively assigned to the development gate. Configuration, training bindings
and the frozen development spending scope are immutable in the database. Candidate activation is an explicit compare-and-swap; rollback selects
its immutable ancestor for subsequent runs. Existing runs retain admitted pins.
Interrupted experiments retain evidence/liability and require a fresh bounded
experiment rather than replaying an uncertain trial. No live economics is claimed
by these source contracts or structural tests.

Paused and wound-down runs with a durable manifest write a bounded machine-owned
checkpoint doorway without another paid note call. The exact assignment, view
and evidence remain authoritative; the note never becomes their replacement.
Explicit direct prompts preserve admitted whitespace instead of trimming it.

Ordinary roots initialize their resolved finite run envelope before setup effects
through the same root budget service used by Goal work. A new physical run can
use a zero baseline only when its prior status is pending and it has no durable
usage, physical tool calls or checkpoint. A child or recovered root with no
authoritative allowance refuses further dispatch. Main tools and inline helpers
share the root's pre-effect reservations. This is a technical envelope, not a
second customer credit authority.

### Recalled memories

A Standard run carries its recalled memory as one block, which the compactor
shortens with the rest of the view. The asking person's standing facts are
thoughts in that block, after the ranked ones
([agent memories](agent-memories.md#standing-facts-about-the-person-asking)). An Agent-managed run carries the same
entries as one group per memory (`renderMemoryBlocks`,
`worker/src/run/execute/memory-budget.ts`), because its edits retain whole
groups: with one block the agent could keep every memory or none. The card
slots stay one group. No model call is added: the agent's own edit is the list
of what it keeps.

A memory group's id ends in `:memory:<id>`, or in `:memory-index:<id>` when
keeping it records nothing: a line that only points at a body the agent reads
with `memory_read` (a procedure index line, a saved procedure shown by its
opening), or a learned entry, which has no recall-ledger row of its own.
`inspect` and the maintenance prompt therefore name the memory each group
holds, and the tool description says so in one sentence. Memory groups are editable like any
exchange: one the agent leaves out is archived as evidence and is not sent
again in that run.

An accepted edit that retains a `:memory:` group, or takes an exact span of
one, records that memory as applied (`recordKeptMemories`,
`worker/src/run/execute/context-memory-blocks.ts`, through `markRecallApplied`,
once per run and thought) after the view commits. Keeping a pointer records
nothing, and neither does leaving a memory out. The mark is best effort: a
failure is logged and the edit stands. The memory budget is still measured on
the one-block form; one group per memory adds a few words of lead-in per
entry. `test:context-evidence` covers the controller, the tool and the ledger
together (`worker/test/db/context-memory-keep.test.ts`).

### Execution ownership

`run-job.ts` owns claim, heartbeat, drain, failure and final cleanup, through its
phase modules `run-job-admission.ts` (pre-claim admission and reply placement),
`run-job-claim.ts` (the fenced claim and start) and `run-job-dispositions.ts`
(failure, hand-back and every exit). Its funding
admission and claimed execution modules call the existing funding services,
setup, shared inference, agent loop and outcome handlers. These are boundaries
inside the same executor, not additional runners or fallback implementations.

Disposable delegate and history workers use the same controller with a stable
outer-tool-call storage key. Their manifest and resumable closed/pending protocol
checkpoint are separate from the parent view, fenced by the parent's executor.
They inherit exact parent requirements and retain their own initial assignment;
context evidence retrieval is restricted to that work key. Working views and
inline checkpoints are metered (`viewBytes`, `crashBytes`) and never capped: a
worker's checkpoint is what keeps a resumed worker from repeating its calls, and
its transcript is bounded by its model's window. Full nested results commit
before truncation. A broad edit resolves
each omitted group's original archive before acknowledging eviction. Goal source
instructions are copied from the source run's immutable admitted protected blocks,
with current source gates; mutable agent/document settings are never substituted.

A policy experiment freezes the actual provider/model/reasoning/transport tuple.
Content-free final wire receipts expose that resolved tuple for comparison; a
trial on another route fails the gate. Accounting explicitly distinguishes an
observed provider charge, a configured customer tariff on actual usage, and
unpriced subscription/local quota tokens. They cannot be mixed or relabelled as
one another, and a known priced route cannot use a quota-only gate.

The shared technical root identifier is propagated in memory and durably by root
admission. Its presence alone does not mean Goal mode: assignment lookup reads
the root's actual owner mapping before requiring inherited Goal authority.
Kimi's K3 and kimi-for-coding transports preserve explicit supported effort in
both streamed and non-streamed requests.

Context commits compare canonical JSON structure, independent of PostgreSQL
JSONB key ordering, and seal the persisted representation after assigning archive
references. Inline worker maintenance inference uses the child controller's
returned admitted messages, including exact child requirements on retry.

Main and inline tool execution use one shared root reservation/deadline/settlement
helper. Completed work records measured active time; cancellation or an uncertain
effect retains liability and prevents further root spending. A reservation replay
alone cannot re-execute an effect; the effect ledger returns durable cached
outcomes before admission. Delegate/history orchestration records zero outer
active time while nested inference and tools spend the same root. Remote MCP
receives the bounded abort signal and ordinary executor commands receive a
matching durable expiry. First-party handlers, builtins and coding-session
transport retain their existing cancellation contracts; an aborted wait for these
paths remains unknown, never reported as proved external cancellation.

Available original text is captured at existing builtin/content/HTTP and executor
presentation cuts before shortening. A bounded per-effect collector carries it
transiently to the same source-gated root or isolated-work evidence writer; it is
not model context, a second audit store or a claim to unseen paginated bytes.
Binary response bodies and credential envelopes are not collected.

Temporary root reservation contention uses the existing delayed queue/lease
retry without consuming failure attempts or completing the owner. Tool batches
preserve this control signal. Cancellation during admission is rechecked after
the reservation lock, before any effect. Evidence that retirement cannot fit in its finite
durable allowance is a fatal execution condition; it cannot become an ordinary tool error.
Policy training revalidation compares frozen hashes against newly admitted exact
fixture receipts, without treating stored audit hashes as caller input.

`pnpm --filter @nessie/admin test:e2e:context-strategy` verifies the existing
Advanced Settings at desktop and phone widths: both choices, canonical fixture
write/read, and disabled built-in/reader controls. It is browser fixture proof;
database durability and provider behavior require the separate worker gates.
Transient original-output fields are removed after archive retention, before
tool exchanges or crash checkpoints receive the presentation result.

Generic worker admission resolves its saved assignment/model snapshot while
loading the run, before funding-lane selection. Both permitted tool sets omit
nested worker creation; capability discovery uses the exact assignment projection
while retaining the intrinsic worker report operation.
An organization degradation budget blocks a pinned generic worker rather than
changing its resolved parent model route.

Frozen experiment configuration may pin one exact route per server-assigned
auxiliary purpose (utility, reviewer or follow-up review). Untagged main work
must use the main route; unknown purposes or changed model/effort/protocol fail
closed. Every auxiliary bill remains in full learning costs. Nested collectors
also enforce the aggregate original-byte allowance after combining their results.
Image compaction keeps or removes the complete closed tool exchange with its
image turn. A valid whole batch may fit near a note boundary; the invariant is
no orphan image/result plus the actual retained-group allowance.

Evidence reads return at most 4,000 characters of the exact archived JSON, with
`start`, `end`, `totalLength` and `nextOffset`; callers can reach later originals
without the loop silently truncating a whole-archive response. Reading registers
that exact source for span edits. Every range and subsequent span resolves the
same archive and current source authority. Inline workers expose at most sixteen
source-validated archive references in their compact completion receipt.

Maintenance proposals use a compact inventory of complete editable group IDs and
explicitly retrieved evidence spans. Full receipts and archived-source audit
metadata stay server-side; omission never changes validation or authority.
Assignment instruction snapshots never recursively copy an already attached
snapshot. Original-output redaction failure is fatal and cannot be acknowledged
as a successfully retained result.

Finite Jev decisions use their native `jev_evaluate` route, declared separately
as the frozen `decision` auxiliary purpose. Policy receipts require the actual
request model, effort, protocol, request ID and final-body hash/UTF-8 size; they
count that physical call's full usage and bill. A chat receipt cannot substitute
for a native classifier request.

The native classifier dispatch callback archives the exact serialized request body
in the same run/work evidence store before HTTP dispatch, with its model,
protocol and request ID. Current source authority and the ordinary executor
fence apply. Credentials and HTTP headers are never part of this archive.

Parents expand generic worker archives using the exact returned `assignmentId`
and `evidenceId`; live saved delegation/person/team lineage and source access
are rechecked. Inline expansion instead names the outer canonical result's
`parentEvidenceId` and the platform receipt’s exact completed-work scope. That receipt
must name the same physical run and the storage key derived from the outer call
ID. A caller cannot supply an arbitrary run or context key. Expanded JSON sources
can supply exact spans through the same managed-edit validator.

For evidence pages, start at zero and follow the returned `nextOffset` for that
specific original. An exact-end offset is a successful empty page. Past the end,
an authorized read returns `success: false` with `evidence_range_past_end` and
the serialized length. This result supplies no text or end marker and changes
no working view. Choose a single route for a page or a directory. An invalid
request can be corrected in the same run. Source, integrity and lease checks
still apply before any bytes or length are released.

Context inspection also paginates: `offset` selects complete group metadata and
`sourceOffset` selects exact span-source metadata, with at most sixteen of each
per response. `nextOffset` and `nextSourceOffset` expose the remaining inventory.
Source dependency audit data remains server-side, so inspection JSON stays usable
through the loop's presentation bound during a long run.

`evidence_directory` pages sixteen source-validated archive IDs using a stable
UUID cursor. The returned platform receipt fixes a completed generic worker's
physical root view or an inline worker's exact key; full retrieval can resolve
any archive in that fixed scope, including older originals absent from the
compact latest-reference hint. IDs, runs and keys outside that scope fail closed.
Each page and full read rechecks current source authority.

Compaction and note edits deduplicate exact source identities (ID, immutable
version and hash). Repeated maintenance retains the same authority dependency
without multiplying duplicate receipt references on each condensed group.
Reusing archived bytes merges complete distinct authority receipts. A later
receipt with the same source ID cannot replace an earlier version or weaken its
live access dependencies; every retained receipt is revalidated on retrieval.
Conversation admission also records each turn's own receipt beside the complete
run accumulator. Redaction and image transformations preserve that private adapter
metadata. A carried original task therefore depends on its exact message lineage,
not on another prompt component's private agent instructions. Delegation selects
only the receipts of carried blocks, resolving exact span dependencies transitively;
generated working material retains its full admitted dependencies. Access checks
and live source-version validation apply unchanged to every selected receipt.
An unresolved dependency leaf or cyclic span lineage fails closed before inherited
blocks or evidence can be admitted; absence never becomes an empty access basis.

The database acceptance gate exercises the existing canonical Agent record writer
and reader, then the actual `run.execute` queue admission trigger: an Agent mode
save persists, later Agent changes do not alter the queued run's strategy/revision,
and built-in projections remain Standard with edits rejected. This is separate
from browser fixture persistence.

Ordinary and Goal physical continuations/restarts can inspect and recover archives
from their persisted predecessor chain. Each predecessor must have an admitted
manifest with the same principal/team and shared technical root. Cycles, missing
manifests and changed scope fail closed. A technical root marker alone never
exposes sibling runs, and inline worker keys do not inherit the parent's archive
directory. Every returned archive still passes its own current source/hash gate.

Published skill metadata is a retained source separately from a document read.
`platform_skill_release` receipts bind the visible metadata projection to the
admitted release and current agent policy. They are rechecked at provider and
resume boundaries through the same source gate. They do not claim that a body
was read or that its guidance was applied; body/reference receipts remain
`platform_skill_version`.

A reclaimed running physical turn without a crash snapshot restores its own
validated durable working view through the explicit executor takeover path.
Rebuilt prompts cannot replace admitted history; an ordinary transcript mismatch
still fails closed. Canonical tool-effect claims continue to answer repeated
call identities. Every normal terminal boundary saves the closed interaction
view and meaningful final assistant work before pause or completion, without
utility inference. Calls awaiting approval or not dispatched remain in their
separate prepared-action/effect state; they never become invented tool results.

## Work log and plan

A run's own record of what it did, kept on `runs.context_view` beside the
manifest (`StoredContextView.work`; `worker/src/run/execute/run-work-state.ts`),
not in `run_tool_effects`, which never records reads and is cleared when a run
settles. It survives every condensation, so the agent knows it has already been
somewhere.

- **Typed receipts, never parsed text.** Each entry is `kind` (created, changed,
  read, not found), `targetKey`, `runId` and `evidenceId`, recorded by the
  evidence wrapper (`context-tool-evidence.ts`). A read's key comes from its own
  arguments (`worker/src/run/work-receipts.ts`: `web_fetch`, `web_search`
  without `present`, `kb_page_read` at an exact `versionId`, `skill_read`); a
  write's from the structured result its tool declares (`workReceipts`:
  `clients_message_prepare` and `clients_message_revise` name their Outbox
  items); a catalog search that matched no granted operation is a not-found
  receipt. Each kind of touch is kept once per target, remembering the epoch its
  target was first reached in; 2,000 entries are kept, oldest reads folding away
  first, writes never.
- **The plan** is `context_view` action `plan`: steps added by text and changed
  by id (`open`, `done`, `dropped`, and up to eight `evidenceIds` a step still
  needs), plus up to 2,000 characters of working rules. Long text is shortened,
  never refused; a plan of 100 steps folds finished steps away first.
- **The block.** A condensation places one block right after the last protected
  block: the work log (writes, then what is not available, then reads, newest
  first, each with its handle) and the plan, open steps first. It is rebuilt only
  then, so requests between condensations only append and the cached prefix
  holds. It is bounded to the smaller of about 4,500 tokens (12% of the
  condensation target) for the log and about 3,000 (8%) for the plan; what does
  not fit is counted and left to action `work_log`, which pages the whole log
  newest first, sixteen at a time.
- **Handles.** `[Retained evidence: id]` is the first line of a tool result, so a
  condensation's 2,000-character preview of the result still shows it.
- **Saved copies.** A repeat of a read in the same run answers from its saved
  copy, with when it was fetched; `fresh: true` fetches again, and the worker
  strips it before the tool runs. The copy is read through the same evidence
  reader as `context_view` action `evidence`, so its sources are rechecked; a
  retired original or a failed read runs the tool again. Nothing is refused.
- **A catalog search that finds nothing** answers that the operation is not
  granted, so other words will not find it, names the plan action, and the
  first time in a run lists the capabilities the run has.
- **Continuations.** `inheritProtectedRunContext` clears each block's
  `evidenceRef`; the log keeps every receipt's own run and evidence id, which
  the predecessor-chain reader resolves, and a continuation or restart copies
  the log and plan on. A delegated child starts its own. Receipts recorded since
  the last commit ride on the next one; a crash in between loses only those
  entries, never the evidence.

## Which context window a run plans with

`worker/src/run/context-window.ts` plans every run against one window. The
transcript budget that sizes a condensation's target is discounted to 85% for
the character-based estimate; when a run saves and condenses is decided on the
whole measured request against the real window, as
[context capacity](context-capacity.md#saving-and-condensing) states. The window
is, in order:

1. what the run's own lane reports: a local model's, a personal plan's
   ([capacity](tech-and-run-budgets.md#personal-plan-context-capacity)), or, on
   the organisation's models, the `max_input_tokens` Ledger publishes for the
   exact service and model;
2. the worker's table. `gpt-6.1-sol` is 1,050,000, matched by that exact id
   (`UnlikeOtherAI/nessie-computer` `src/chatgpt-models.ts`, verified
   2026-10-13); the other entries match a model-name prefix. A sibling or alias
   never borrows an exact entry;
3. 128,000, the smallest window of any model in use.

Ledger's figure is read when an organisation-paid run is admitted
(`admitOrganisationModelWindow`), is held for that execution only, and is
advisory: a missing, malformed, failed or slower-than-two-seconds answer falls
through to the table, and the two-second deadline aborts a request still in
flight. Inline workers run on the run's model and plan with the
same window.

## Existing-path integration gate

`DATABASE_URL=… TZ=UTC pnpm exec turbo run test:context-integration --filter=@nessie/worker --concurrency=2`
runs the existing disclosure, memory, paused work, effect recovery, named-specialist,
outcome-team and ticket-work database journeys against the shared context engine.
Use an isolated migrated database and the deterministic encryption fixture values
from the CI test environment, as required by the testing standard. A focused
manifest pass does not replace these existing-runner integration checks.

When the Goal owner advances its effective specification, a new physical manifest
carries the original assignment and the current effective amendment only. Older
Goal-specific protected revisions remain immutable in the owner's admitted
revision archive and their previous physical manifests, outside the new prompt.
Ordinary human steering amendments and source-derived working evidence retain
their existing selection and live source gates.

Intermediate Goal revisions are also retained in the current physical run's
existing evidence archive. Their receipts bind the exact owner, revision, byte
hash and frozen source lineage; every expansion calls the canonical owner/source
reader with the current actor. These copies never enter the active working view
or its source accumulator. Revoking an obsolete amendment denies its retrieval
without reintroducing it into the original/current provider projection.
Active Goal blocks use the same exact per-revision receipts, independently of
agent instruction and working-output dependencies. Attached instructions keep
their own frozen source checks; a task's source receipt cannot acquire unrelated
private prompt dependencies merely by sharing a run accumulator.
Frozen instruction attachments deduplicate complete receipt identities rather
than source ID alone; distinct immutable hashes and access dependencies with
the same source ID remain individually traceable and revalidated.

An explicit work-owner disposition also ends the current physical loop through
its existing terminal capture. The loop checks before maintenance/provider work
and after closed tool batches; this exit preserves completed work without
inventing a cancellation, pause or budget exhaustion. The owner lifecycle
suppresses further completion-review inference once that work is settled.
For queued ordered tools, a strong owner-state probe refuses remaining effects
with an explicit undispatched-work notice. Read failures fail closed. Already
admitted parallel effects retain their measured or uncertain liabilities; this
probe does not pretend to undo an effect already in flight.

Terminal capture is a separate operation on the existing admitted view. It
retains that physical turn's pinned protected blocks after an owner amendment
and appends only the already-closed work. Canonical per-revision archive readers
revalidate the exact older sources; no current specification is injected into
the older view. Normal preparation and every provider admission still require
the live effective revision, and successors reconcile into a new manifest.
A stop before first preparation uses the same canonical initial-input admission
without provider work; there is no prior manifest to replace in that case.
