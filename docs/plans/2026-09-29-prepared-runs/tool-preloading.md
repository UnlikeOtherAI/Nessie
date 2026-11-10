# Bounded retained tool selections

This replaces the September full sticky-set, pinned-preload and Jev-first
proposal. It defines R2 and the R3 integration contract; it is not implemented.
Use the existing catalogue and execution lifecycle. No upstream pin bump,
conversation-compaction generation or skills picker is a prerequisite.

## Scope and authority

Initial R2 retention covers ordinary interactive fresh turns. Unattended wakes,
handoffs and independent durable worker admissions prepare without optional
retention until their own ordered scope contract is explicitly integrated.
Their existing required operations and continuation checkpoints still work.

The retention key includes the actual effective principal, selected team,
agent, conversation thread/reply root and admitted work kind. An isolated
assignment/inline-work identity additionally separates helpers. Organisation
alone, agent alone, destination alone or a shared Personal Assistant identity
is insufficient. Do not share hints between two people using that assistant.

Persist only stable operation/source references, exact descriptor revisions,
selection/use recency and bounded receipt metadata. No credentials, copied human
profiles, guide bodies or cached authorization decisions belong in the hints.
Resource binding/installation/consent epochs are validation inputs, not grants.

On every admission, rebuild the permitted catalogue from current policy and
selected-team/principal access. Validate each hinted operation's identity,
schema/description revision, source and current binding independently. An
unrelated catalogue change must not discard every valid selection; a changed
operation must not silently keep its former descriptor. Record bounded drop
reasons. Do not copy `ToolCatalog` mutable state from a previous run or parent.

Current action authorization, source admission and disclosure checks still run
at their existing boundaries. A connector or personal/lease-bound program may
contribute a hint only when its current scope is valid for this requester and
reply. A source that would expand reply disclosure stays behind explicit model
selection unless the existing admission contract permits it. Never resurrect
consumed-source stamps or consent from the prior receipt.

## Local program reconstruction

Retain reviewed source identities alongside selected IDs: executor binding,
program/server, original tool identity and exact schema/description digest.
For a bound computer, resolve the current binding rather than treating an omitted
executor ID as globally interchangeable.

Before offering a retained program operation, validate current machine/program
grants, binding/host/consent epochs and availability. Inspect that reviewed source
through the existing authorized catalogue read, rebuild its operation and dispatch
mapping, and compare its digest. An unchanged operation may be retained; changed,
missing, revoked or unavailable operations are omitted with a receipt. Cache
inspection only behind a bounded validity rule with live authority checks; the
cached catalogue is never an authority. A catalogue refresh is real work and
must appear in timings even if it requires no model-issued discovery call.

Inspect only previously reviewed sources within the admitted projection. Do not
enumerate other computers or programs to improve recall. A failed refresh leaves
the normal explicit discovery path available, without a cloud/model fallback or
fabricated successfully loaded descriptor.

## Budget and release

For ordinary R2 retention, let B be the main catalogue limits: 24,000 serialized
UTF-8 schema bytes and 6,000 estimated schema tokens. Capability workers retain
their adapter's separate schema budget and actual provider-capacity checks;
R2 does not replace that group-loading envelope. Count the gateway and every required intrinsic
operation first, including context/report/feedback/capability-helper operations
when their owning changes require them. Required launched-operation schemas
also count. Directory and instruction text have a separate context reserve in
[prompt-layout.md](prompt-layout.md), and are not free schema capacity.

> **2026-11-10:** the main catalogue limits are now 64,000 bytes and 16,000
> estimated tokens, capped at a quarter of the run's model context window and
> never below the former 6,000 tokens (`mainCatalogSchemaBudget` in
> `packages/runtime/src/tool-catalog.ts`). Loaded schemas sit ahead of the
> conversation in every request, so each load or release voids the provider's
> cached prefix. Over 21 days half of all uncached input tokens went to the step
> right after such a change; the old ceiling caused 38 `schema_budget` refusals
> (5.8k–8.5k tokens needed) and 51 `release` calls made only to free room. The
> capability-worker budget (96,000 / 24,000) and the 24 KB directory guard are
> unchanged.

For the first implementation, mandatory schemas plus optional retained schemas
must fit **half of B in both dimensions**. This leaves the other half for an
explicit later load. If mandatory schemas alone exceed that envelope, retain no
optional schemas and report the actual remaining capacity; do not promise the
half-budget guarantee. A single optional operation exceeding the envelope is
skipped and remains discoverable.

Keep operations actually used most recently first, with deterministic identity
tie-breaking; selected-but-unused operations rank below used ones. Evict optional
retained selections on every fresh seed until both limits fit. Do not wait for a
conversation checkpoint or fill the whole budget with a sticky set first.
Snapshots continue sorting descriptor IDs for stable serialization.

Retained operations are **releasable**. A model may release an unnecessary retained
selection and load another. Only operations already required by the execution
contract remain intrinsic. Refusals expose the active/required/optional counts,
remaining capacity and bounded suggestions to release or use a helper. There is
no promise that every possible whole group will fit.

## Explicit lifecycle and receipts

Seeding takes an explicit mode: fresh turn or crash continuation. Existing active
IDs do not indicate a resume: intrinsic operations may already be active on a
fresh turn. A continuation revalidates its checkpointed sources and restores
valid selections under the same authority and actual capacity; it does not apply
a new predictor or silently change admitted requirements.

Persist immutable, bounded per-run retention receipts in the existing run
persistence domain at the fenced terminal transition. **The terminal receipt and
fresh-turn predecessor pin are new R2 work.** The existing thread-run lock in
`packages/db/src/thread-run-claim.ts` serializes claim/drain, but it does not
record normal-completion tool receipts or a retention predecessor.

Extend the canonical locked admission/terminal transactions with bounded receipt
storage, a server-assigned monotonic order within the exact retention scope and
an immutable successor predecessor reference. The atomic admission/fence and
stored reference are authoritative; timestamps may support lookup, never decide
which late finisher wins. The existing scheduling lock's nullable
`principalUserId` is not the complete retention identity: validate the actual
requester, reply root and selected team/current channel through existing live
predicates, including `channelInTeamWhere`.

Do not reuse `admitReplyCheckpoint` as a normal-completion receipt reader. It
claims stopped/paused/approval checkpoints for eligible interactive replies;
ordinary completion creates none. If no completed valid receipt exists for the
pinned predecessor, prepare without retention. Do not add an unfenced shared
mutable conversation cache or a second checkpoint resumer.

A receipt records seed mode, predecessor/run references, admitted scope identity,
per-operation source/revision, selected/used/dropped counts, drop reasons,
schema sizes and refresh time. Storage is bounded before write; it contains no
tool arguments, secret envelopes or raw user text. Crash persistence and terminal
retention are distinct contracts even if they share typed serialization helpers.

## Helpers and dynamic groups

R3 extends PR #1212's adapter. The parent supplies a self-contained task through
`capability_use`; a group-load request alone does not define that task. Relevance
and task decomposition remain model decisions, not keyword routing or automatic
intent inference in catalogue code.

Construct the helper's catalogue from its current permitted capability/group
projection, including dynamically inspected sources validated as above. Retain
source identities and reconstruct a private mapping; never copy the parent's
mutable catalogue/call map. The child must not inspect another program/group
through broad parent executor wrappers. Intrinsic context, report and feedback
operations required by their owners survive the projection; nested worker
creation remains disabled. Guides and purpose metadata use the same source gates.

PR #1212 extracts `runCatalogMembers`, while the frozen feedback PR adds intrinsic
exceptions in `createRunToolCatalog`. Whichever integration lands second must
reconcile the shared member builder, constructor and capability-worker filter:
append required intrinsic membership after capability/group restriction, include
its schemas in the measured budget, and prove feedback survives each path. An
exception only in the old constructor is insufficient after that extraction.

`capability_use` sessions are per run, with its durable working view surviving a
crash; a later call can continue that view, while the crashed call's own loop is
not resumed. They do not continue across ordinary turns. Use `spawn_subtask` for
durable work that needs clarification, login, approval, restart or continuation;
pass an explicit narrow capability projection rather than relying on broad
defaults. Extensions through `needs_capability` widen discovery within existing
grants through the canonical resume service, never authorize new resources.

Neither helpers nor retained schemas are automatically cheaper. Include the
parent, child, discovery, review and retry costs in [R4](delivery.md).
