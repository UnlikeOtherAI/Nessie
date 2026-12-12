# T04 final tuple source review

Do not accept this tuple as full retained-session delivery. The generated package
and tested passive capture are credible prerequisites, and the previous
codec-before-privacy defect is closed for the tested structural cases. A current
read-generation defect remains. Integrate only as an explicitly inert prerequisite
if the coordinator accepts that limitation and schedules the correction; do not
advertise current history, live ownership, or all-machine parity from this tuple.

## Scope and evidence

- Private: `c19741083092f1f640a241f5c20f3f26e5ec88f0`.
- Public: `0ec63c9d23ae44e12210d372ab200333ff1e9dca`; code/test checkpoint
  `c1f4556b251af2d88cd3ef6b179a830257486c7d`. Their difference is one documentation file.
- Historical integrated public: `5688c25c2d9cfa90cc9cf0d84de0403e95cbf0ed`.
- Reviewed on Maxis, in tool-created review worktree
  `C:/Users/ondre/.t3/worktrees/Nessie/t3-231ba5bc`, branch
  `t3/review-t04-final-tuple`, based on private `9848a0a9b77e15c87a28a79d6e8d65ebf04ab73f`.
- Owner worktree `C:/Users/ondre/.t3/worktrees/Nessie/t3-27e962ac` and its executor
  were read-only throughout. No pin change, integration, PR, subagent or PRIMARY
  reservation. All owner artifacts remain intact.

Read the supplied/local AGENTS instructions, Unslop, session foundation, testing
standard, package contract, prior capture review, qualification report and input
receipt. ChatterBox tools were absent from discovery. This review used Git object
reads, source/log inspection and an independent Node builtins-only hash audit with
`--max-old-space-size=384`. It did not execute sibling scripts or generated modules,
install dependencies, compile, open databases, run qualification suites, start
services or read personal history. Runtime results below are inspected retained
evidence, not new executions by this reviewer.

## F1 — P2: obsolete and unavailable generations pass the page read guard

Public `src/t3-session/import/reads.ts:27` accepts any ready generation for the
physical root. Line 30 checks environment and conflict but neither availability
nor that the requested generation is the current published generation. Line 45
only compares the root observed before and after this read with itself.

Concrete sequence: capture G1, then complete G2 with an additional message. Call
`readRetainedProjection` or either page wrapper with G1 while the root remains G2.
G1 is still ready, the current catalog contains the thread, and G2 equals G2 at
the final check. The function opens G1's stage and returns stale history. The same
guard permits a prior ready stage while a replacement capture is incomplete or
the root has been marked unavailable. Owner and physical rechecks do not fix this
local generation mismatch; the owner contract does not promise journal arbitration.

This is a source-demonstrated currentness defect, not evidence of cross-person
authorization bypass. It contradicts the wrapper's obsolete-page fence and can
silently omit newly captured history. Require the requested generation to match
the available, published catalog/hydrated generation at entry and immediately
before return. If historical-generation reads are needed, expose that as an
explicit snapshot contract instead. Add regressions for an old generation after
successful refresh, during failed/in-progress refresh, and advancement during a
read. Existing journal completion tests do not exercise this page-wrapper case.

## Backdated legacy insertion: real failure, narrower original-client reach

The failure is real. `src/t3-session/import/privacy.ts:141` resets the imported
marker; `materialize.ts:41` copies existing V2 rows/positions, then
`materialize.ts:82` calls the original importer. In original T3
`25bf84ab07f53f141c20239c63e383823a9d5ea0`,
`apps/server/src/orchestration-v2/legacy/LegacyV1ThreadImporter.ts:355` assigns
`ROW_NUMBER` by `(created_at, message_id)`. Lines 700–727 skip already imported
message event IDs and insert only missing positions. Conflict handling covers
`(thread_id, turn_item_id)`, not the unique `(thread_id, ordinal)` constraint in
`persistence/Migrations/OrchestrationV2/Foundation.ts:128`.

Thus a newly inserted earlier timestamp, or an equal timestamp with an earlier
message ID, takes an occupied ordinal. The retained failure is consistent with
that source. It prevents the generation from completing; it does not prove that
a successful capture silently drops the new row. The date change at
`test/t3-session-import/engine.test.mjs:53` removes this case from the green gate.
It qualifies append-only refresh, not arbitrary chronological insertion.

Original-client reach matters here. The pinned client's
`apps/server/src/persistence/initializeV2Database.ts:48` copies `state.sqlite`
once into the separate V2 destination, returning immediately when that destination
already exists. Its legacy tables are the fixed lazy-import source.
`LegacyV1ThreadImporter.ts:680` explicitly assumes the transcript marker never
resets. A production-source search for `projection_thread_messages` at the exact
commit found the legacy importer's reads, not a live legacy-table writer outside
migrations. Ordinary V2 client/provider sync and replay therefore do not establish
a supported path that appends delayed messages into this copied legacy table.
The fixture itself performs raw SQL insertion after original hydration.

For a sole legacy-54 source, each fresh capture starts a new destination without
copied V2 positions; original timestamp sorting can place late-arriving rows
correctly on fresh hydration. A pinned transaction also prevents a row arriving
halfway through one capture. These are concrete reasons this specific failure is
not demonstrated as a normal pinned V2-client regression. They are not permission
to exclude histories from the user's requirement.

Classification: P2 supported-input/refresh gap if admission permits mutable
already-hydrated legacy tables; not a proven normal pinned-client failure. Before
claiming broader source compatibility, either prove the physical producer admits
only the original frozen-copy semantics, with an explicit refusal for divergence,
or repair the original importer refresh semantics to reconcile chronological
positions and existing event/projection identity atomically. Restore a backdated
and equal-timestamp regression. Do not renumber only the new row, rewrite source
timestamps, drop history or call the original importer's failure a waiver.

## Prior privacy finding and remaining completeness limit

The previous F1 is closed at the source boundary: `privacy.ts:53` passes raw stored
payload to `CaptureQuestions` before `storedPayload` at line 59; line 62 requires
complete classification. A second full projection pass precedes all session
inserts, and insertion repeats projection before original-codec encoding at line
137. `questions.ts:15` keys masks by source-thread scope, request and question.
An absent marker can borrow only an exact occurrence in that snapshot; conflicts,
unknown markers, orphans and exhausted bounds fail rather than evicting evidence.
Options and embedded answers are handled; masked attachments fail in the second
pass. The shared projector now includes `initialAnswer`, closing prior F2.

The retained destination test exercises answers before questions in both table
and event order, repeated question IDs across requests/threads, defaults/options,
ordinary controls, original replay, repeated service-cache reads, bounded exports,
resume and refresh. Its helper scans synthetic destination main/WAL/journal bytes
and every SQLite table's logical export; failure cases assert empty session tables.
Console and caught-error assertions cover those executions. Source exceptions are
normalized at capture/materialization boundaries. This supports closing the
specific earlier leak, not a claim that arbitrary secret-looking prose is detected
or every possible diagnostic/sink has been exercised.

Full-history acceptance still has a material gap: the original
`packages/contracts/src/orchestrationV2.ts:1340` question schema has no `isSecret`
field. Ordinary codec-persisted historical questions can therefore have no explicit
classification anywhere in the snapshot. `questions.ts:35` correctly refuses that
capture, even for a question that happened to be ordinary. The fixtures inject raw
markers and test refusal when missing; they do not establish that real retained
histories carry recoverable markers. Do not weaken this privacy rule or silently
skip affected sessions. The responsible source/privacy owners must supply justified
classification or an explicit safe historical representation before ALL sessions
can be claimed. That acceptance condition remains open even after F1 is fixed.

## Source leases, snapshots and identity

The source handle uses a pinned read transaction, fixed admitted tables and ordered
rows, migration checks, physical rechecks and per-thread owner callbacks. Both
callback lifetimes cover materialization and post-commit hydration. The journal
retains source identities, sticky divergent-root conflicts, tombstones and native
alias multiplicity; it does not elect a live writer. Hydration invokes actual
original reconcile/ensure services and checks zero pending transcripts.

Resume compares the original event high-water, not destination hydration events.
This is useful for V2 event advancement but is not a content version for all source
tables: legacy-54 always has high-water zero (`snapshot.ts:70`), and external legacy
table edits need not advance V2 events. The producer must define whether resuming
an older captured snapshot is intentional; the receipt cannot prove unchanged
current legacy contents from that sequence alone. No physical-source or
original-human producer is bound here. Synthetic expiry/revocation and native-home
callbacks prove mechanics only. Gateway entitlement, canonical vault delivery,
publication races and per-machine installation/history-home coverage remain open.

## Package and independent hash audit

No evidence mismatch was found. Independently recomputed against exact committed
Git bytes: all 49 receipt source entries, four runtime and four type entries, and
21 producer entries (78 checks); all 316 original-source provenance entries against
original T3 Git objects; the 52,121,600-byte capsule digest; engine provenance,
module and declaration map digests. Rehashed all 396 producer distribution files
and all 396 installed consumer files, and both packed archives. The receipt's
source-map digest is `c3870990c3908ea2f9622d21740a6e1b81a7d148b3cced4a823dc53c62a178db`;
distribution map is `e1a03d84639d83cf25b104681aed44b0fe7312a3d1b0ea0e52ac42ff049071b6`;
both packs match `353561ffa84a805888f47158befafaa561592c62b58f3503554cba29a57adfc4`.
The audit script remains in this review worktree's ignored
`.artifacts/t04-review/verify.mjs`. No sibling output was executed.

`typecheck.mjs:85` checks options, globals, syntax and semantics before emission;
line 101 invokes real per-source declaration emit and rejects emit diagnostics.
Strictness and library checks remain enabled. Only shared contract schemas retain
the documented checked source-type form; engine implementation files now emit
declarations. `declarations.mjs:37` resolves synthesized relative directory imports
through TypeScript's checked host before relocation. Both entry families target
the same contract sources, preserving brands/schema type identity. Authored input
admission includes erased imports before emit. The final provenance records 922
checked source files; source review found no diagnostic suppression or exclusion
of the formerly problematic engine implementation closure in this change.

The packed strict consumer and runtime identity checks substantiate this boundary
for the exact artifact. The hash audit establishes byte identity, not a second
independent compiler or runtime pass, nor a complete fresh dependency-integrity
audit. Older hash tables and stale future-tense qualification text remain in
`docs/session-engine-package.md`; use the final tuple receipt and retained-capture
qualification section, not those historical tables, for this delivery.

## What the green counts establish

- Importer 12/12: five engine cases and seven destination privacy/refusal cases.
  The final record-comparison run checks all 5,007 catalog identities/states and
  ordered thread/message/turn-item payloads; it does not compare every admitted
  table's full records or exercise a live source producer.
- Source 11/11: five question metadata cases and six source/journal/alias/manifest
  cases. These cover synthetic leases and completion races, not F1's page fence.
- Engine 6/6: normal package identity, strict consumers, inert construction,
  browser isolation and real synthetic SQLite history machinery. The successful
  retained log is `engine-contained-types.log`; `engine-final.log` is an earlier
  preserved 5/6 failure. Fresh packed consumer logs supply the final contained runs.
- Requests 14 source plus 27 fixtures: overlapping gates, not 41 independent
  importer scenarios. They support shared privacy behavior; they do not create
  historical marker provenance or current human authority.

The replay-envelope and valid attachment-ID fixture corrections match the actual
contracts. The backdated date change narrows demonstrated refresh behavior as
described above. No further heavy execution is needed to identify F1. Its repair
needs focused real page-wrapper regressions in the existing synthetic importer
fixture, and broader history acceptance needs a source-producer contract and
original-client evidence. The parent owns those changes and integration. This
report changes no product behavior and needs no UI, native build or screenshots.
