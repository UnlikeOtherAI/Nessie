# Exact coding-session comparison

Live parity is **not established**. The acceptance target is every authorized
retained session on each individual computer, in the same surface-specific order
as T3, with the same supported history and metadata after documented privacy
redactions. A sample, equal counts, a fixture pass, or a restricted MCP catalog
does not satisfy it. Missing original history is a failure of delivery, not an
acceptable subset. Compare source and destination independently.

The [executable acceptance harness](t3-session-acceptance-harness.md) adds original
HTTP/RPC page adapters, independent native-source/All comparison, API/WebMCP/MCP
read journeys, a DOM filter journey and the canonical capability coverage matrix.
These do not supply the missing production bindings or establish live parity.

## Read-only gate

Run on Maxis in the assigned worktree after the coordinator grants the bounded
qualification window. No install, compiler, database, server, provider, native
build or mutation is needed:

```powershell
node --max-old-space-size=384 --test --test-concurrency=1 scripts/t3-session-acceptance/compare.test.mjs
node --max-old-space-size=384 scripts/t3-session-acceptance/original-order.mjs C:\Users\ondre\Projects\t3code
node --max-old-space-size=384 scripts/t3-session-acceptance/run.mjs
```

The last command deliberately exits 2 (`missing-producer`) until a qualified
adapter is supplied as its sole argument. The adapter run has a 45-second process
deadline and a 16 MiB observation limit per producer. Adapters receive an abort
signal and byte limit and must enforce bounded reads before allocating results;
the CLI also checks returned size. Exit 1 means observed differences;
exit 0 means independent supplied observations match, **not** a live parity or
rendered-flow certification. Adapter errors print only a fixed failure class.
These root checks use Node builtins, not package tests; no Turbo build is needed.

`inventory.mjs` exports `createInventoryProbe(call)`. Inject the existing
authorized tools via `call(name, args)`; it invokes only `t3_environment_read`
and `t3_thread_list`. It asserts the exact environment ID, requests all projects
and subagents, exhausts 100-row pages, rejects duplicate/nonadvancing/incomplete
pages, then repeats the complete ordered read. It permits at most three attempts,
1,000 pages per pass, 16 MiB of JSON per pass and a 45-second deadline checked
between requests. The transport must impose its own per-request timeout; the
probe cannot cancel an already accepted tool request. It never writes files.
Log only `summary`, never its returned `rows` or upstream errors.

Equal consecutive catalogs are only a bounded stability observation. They have
no transactional watermark, cannot detect an ABA change, and say nothing about
unexposed histories. Maxis can legitimately remain `source-changing`; never
stop a running session or remove it from coverage to obtain a passing baseline.

## Independent producer contract

`run.mjs <reviewed-adapter.mjs>` imports `readSource()` and `readTarget()`. This
is a verifier port, not a new production API. No full adapter is supplied yet:
the admitted original-source and Nessie target interfaces are not qualified.
Do not fill the port with fixtures, source-to-source reads, SQL access, a copied
live database, fabricated admission or a second history importer.

Each result supplies `producer`, exact `upstreamRevision`, qualified
`privacyRevision`, and `machines`. Each machine supplies stable `computerId`,
`environmentId`, `physicalSourceId`, `complete`, a source `watermark` binding
capture generation and sequence, and `surfaces`. Target watermark identifies
the original capture it represents, not a coincident target sequence number.
An admission-reviewed manifest must enumerate all installations/physical roots;
an unreachable root remains incomplete. Same wire IDs from divergent roots do
not identify one source. The comparator cannot authenticate producer assertions.

Required surfaces are `retained`, `projects`, `home`, `pinned`, `archived`,
`settled`, `nested`, `filters`, `search`, `transcript`, `attachments`, `requests`,
`events` and `tombstones`. Each contains `contract` (original method/renderer
and revision), `selection` (all explicit filters, ordering, query, locale and
shelf state), `complete`, exhausted `nextCursor: null`, and ordered `rows`.
Flatten multiple selections only with selection/group identity in each row;
preserve group headers and section order. A supported empty result is distinct
from an unavailable surface. The reviewer must check completeness against the
manifest; self-reported `complete: true` is not evidence by itself.

Rows contain `identity: [environmentId, exactAppOrProjectId, exactRowId, ...]`
and `value`. Transcript identity also includes viewing app ID, original source
thread/item IDs and inherited visibility; page-local positions alone are not
identities. Values retain all contract-supported metadata, run/turn/ordinal
boundaries, exact redacted content, original native aliases (driver, canonical
home reference, provider instance/account overlay and exact native ID), project,
lineage, pin/order keys, archive/settlement/snooze state, attachments and pending
request state. Compare every app history separately even when native aliases
converge. Equal titles or folders never establish equality.

Hydrate every original history/detail page using original codecs and reducers;
do not concatenate page-local positions or drop inherited prefixes, deferred
work, omitted command output, reasoning summaries or plan detail. Resolve
attachment **references** and supported metadata without copying credential or
attachment bytes. For incremental events, capture the same source interval,
retain valid sequence gaps, generations, replay/reset and replacement/append
semantics, then compare original reducer results and event identities. Do not
sort sequences to conceal discrepancies. No destructive fault injection against
personal sessions is authorized by this read-only gate.

Privacy classification must precede normalization, with the same independently
qualified redaction manifest on each side. Never persist raw pending-secret
values, masked answers, credentials, titles, transcripts or session IDs in Git,
tool output or public reports. Do not hash/export secrets as evidence either.
Unknown historical values follow the qualified field-level withholding contract
below; conflicting or ambiguous provenance still refuses capture. If protected
local evidence becomes necessary, keep it outside worktrees with verified OS
access controls; this run retained no raw disk evidence.

## Original ordering and coverage

Source inspection and the executable ordering probe use T3
`25bf84ab07f53f141c20239c63e383823a9d5ea0`, not the reference checkout HEAD or
an installed `0.1.7` label. All paths below are relative to that revision.
Installed builds still require independent revision qualification.

| Surface | Original behavior and comparison requirement |
| --- | --- |
| MCP catalog | `apps/server/src/orchestration-v2/ThreadManagementService.ts:listProjectThreads` requests `location: active`, excludes side chats even with subagents included, sorts updated time descending then `right.id.localeCompare(left.id)`. `mcp/OrchestratorMcpService.ts` filters status/settled/snoozed/title before offset pagination. It is not complete retained inventory. |
| Standard thread sort | `packages/client-runtime/src/state/threadSort.ts`: selected created-time or latest-user-message time, descending; plain ID descending for ties. User-message fallback uses updated/created time. |
| Active arrangement | Same module: keyless rows before keyed; keyless uses max(created, unsettled) descending; keys ascending, then ID/environment `localeCompare` ascending. |
| Pinned | Same module: keyed before keyless, ascending key; keyless created time descending; ID then environment `localeCompare` ascending ties. |
| Settled | Same module: settled timestamp, otherwise activity timestamp, descending; **plain ID ascending**, not locale comparison. Original client UTF-16 ordering disagrees with SQLite UTF-8/BINARY for supplementary Unicode ties (A03/G06). The source probe reproduces the distinction; it does not fix it. |
| Home working/inbox/snoozed | `threadInbox.ts` uses observed return state and max created/unsettled/requested/completed for inbox; working uses created/latest-user-authored-send with legacy requested fallback. Both tie by ID/environment locale order. Mobile `threadListV2.ts` uses snooze wake ascending with stable input ties, separate shelf expansion/selected-row exceptions, tag/lineage filters and pending local arrangement. Record those client inputs, not only server rows. |
| Archive | Mobile `features/archive/archivedThreadList.ts` groups by environment/project. Threads use archived time (fallback updated) in selected newest/oldest direction, then title/ID; groups use first thread time, project title, scoped key. It filters environment/query and drops empty groups. Capture unfiltered retained inventory separately. |
| Projects/grouping | Record exact selected environment/project, source project iteration, grouping and local manual order. MCP projects and Home's client project scopes are distinct interfaces. Exact Home project ordering across all saved client preferences remains unexecuted; do not infer it from project names. |
| Search | `ThreadSearch.ts` ranks titles before message hits, reserving up to one fifth for messages; defaults to 50 results. Message search caps 2,000 hits, 10,000 candidates, 20,000 fallback scan rows and filters hidden children. Client picks/use, selected project and query affect results. Search is intentionally bounded, never the coverage oracle. No private queries were issued in this run. |
| History | `threadHistoryPaging.ts` uses opaque cursors containing snapshot sequence, source thread/item and position, with inclusive deferred cursors. Initial policy: 10 user turns, 75 items or 500 turn items, 1 MiB; older pages widen turns and targeted reads. Page-local positions are renumbered. Full original history, detail and inherited-row reduction must precede comparison. |

## Live evidence: 8 November 2026

Host: Maxis, Node 24.19.0. Assigned tool-created worktree:
`C:\Users\ondre\.t3\worktrees\Nessie\t3-cae221de`, branch
`t3/t3-session-parity-verification`, base
`25bc5e26e9c92053a2218340c785cb4083e3852d`. About 15.9 GiB free physical memory
was observed before work; the later CPU sample was 43%. Only serial small reads
and builtin checks ran. ChatterBox tool discovery returned no board tools.

The durable `inventory.mjs` was read verbatim from this worktree and invoked
through the existing linked T3 tools, with only its export declaration removed
to load the factory in the tool sandbox. Responses stayed in memory; only
aggregates were emitted. Environment identity checks passed for three servers,
each advertising `0.1.7` (not proof of the pinned source revision).

| Computer | Source observation | Nessie comparison |
| --- | --- | --- |
| Maxis | First pass: 250 visible threads in 3 pages, 28 settled, 214 nested, no duplicate IDs. Both verifier runs exhausted three two-pass attempts without establishing unchanged ordered metadata (`source-changing`). | Blocked; no qualified target adapter/route supplied. |
| Minis | 70 visible threads in 1 page, 9 settled, 55 nested. Two full consecutive ordered catalog reads matched on first attempt. | Blocked; no qualified target adapter/route supplied. |
| Mac | 174 visible threads in 2 pages, 158 settled, 16 nested. Two full consecutive ordered catalog reads matched on first attempt. | Blocked; no qualified target adapter/route supplied. |
| Ubuntu | No existing T3 link. Bounded SSH inventory timed out via both DNS and IPv4. Installation and session presence remain unknown. | Unverified; absence of a connection is not absence of history. |

The 97 builtin comparator/collector fixture cases passed, zero skipped. Five
checks executed the actual original `threadSort.ts` using Node type erasure,
SHA-256 `52a7ff2bc25fad376b67dc84bdda5bc01536230aa58eef5f264f202550c2b805`.
The no-adapter CLI printed `missing-producer` and returned exit 2 as intended.
No live transcript, archive, side-chat, native-alias, attachment, request, event,
search or rendered comparison is claimed. No live mismatch count is available.

## Blocking producer handoff

The [currentness correction](../reviews/2026-11-08-t04-currentness-correction.md)
supersedes the prior tuple's read/refresh contract. The registered public
`test:t3-session-import` gate includes real projection/history/window generation
fences, unchanged-sequence resume rejection, V2 frozen-legacy mutation refusal
and fresh legacy-54 backdated/equal-timestamp ordering. Its execution status is
recorded separately; prior green counts do not qualify new source. Historical
question codecs that erased mask markers now have a synthetically qualified
[explicit unknown-value representation](../reviews/2026-11-08-t04-historical-privacy.md);
real source admission and all-machine coverage remain open.

Independent [T04 qualification](../reviews/2026-11-08-t04-retained-qualification.md)
now passes the real synthetic original-engine capture/privacy/replay/refresh
gate and the normal generated package on Node 22. Public delivery is
`0ec63c9d23ae44e12210d372ab200333ff1e9dca`; the private historical pin remains
unchanged pending coordinator acceptance. This closes the tested passive
mask-projection defect, not the original-human/physical-source or gateway
producer requirements below. No live machine comparison is established.

T04's historical mask-marker defect is superseded by the accepted public
`7bfc7da24ecc5908004c367e6f21121ad3c83bd8` qualification: 11 build/type tasks,
15 source cases and 32 original-engine importer cases passed. Physical-source,
original-human and server publication bindings remain required. Capture's source
descriptor carries `physicalRootKey`, `environmentId`, admitted root and layout/role;
its watermark carries generation
and captured source sequence. A future reviewed adapter maps the admitted
physical root to `physicalSourceId` and retains that exact watermark on the target.
Layout/version labels do not establish `upstreamRevision`; the physical-source
producer must prove the actual revision independently. Unknown historical values
use the qualified explicit withholding projection while retaining permitted
descriptors and exact IDs. Conflicting provenance still refuses capture. That
qualification does not bind a live producer or gateway.

T07–T09 must provide the actual selected-team admitted Nessie mount and existing
authorized read transport for `GET /api/orchestration/shell`, original archived
and older-settled/family RPC reads, thread bounded/history/detail reads, turn-item
and output detail, and snapshot/replay event watermarks. The inspected integration
base has no `api/src/routes/t3-*` gateway or executor-manage `t3-session` directory;
no qualified target endpoint or identity mapping was supplied. Do not probe a
guessed endpoint with unrelated credentials or manufacture ownership.

The exposed `t3_thread_read` tool says that reading a child's final result marks
it delivered. It was therefore not used for this no-mutation inventory. Supply a
supported read path with no delivery/visited side effects and qualified privacy
before traversing all personal transcripts. No new pairing, secret access,
provider start/stop, message send or local DB copy was attempted. Full P03–P05,
P08–P09, P15–P17, P19, P22–P25, P28 and P36–P38 acceptance remains open.

## Three-source user-flow verification

The original comparator verifies T3 observations only. The additional
`compareThreeSources` compares independent native inventories and All/filter
observations; neither result proves live coverage without real producers. Follow the
[three-source acceptance criteria](../plans/2026-11-07-t3-coding-sessions/parity.md#three-source-acceptance)
from Dev and computer Sessions at desktop and phone sizes. Compare the T3 filter
against the original mobile selection without adding native rows or sorting
either observation to hide differences. Independently verify native inventories
through their admitted read interfaces, and verify All retains the same source
identities in labelled sections.

Include collisions across sources/computers, a T3 thread with Codex and Claude
associations, unlinked native conversations, unavailable sources, pagination,
refresh, deep links and revocation of one associated conversation. Switching a
provider must not move a T3 row to a native source. The source filter and linked
details are not yet implemented or manually verified.

## Historical privacy comparison candidate

The [historical-question correction](../../executor/docs/historical-question-privacy.md)
passed the registered original-engine gate (32/32) and source gate (15/15),
zero failures/skips, on Maxis/Node 22.23.1. This does not establish live admission. Compare exact
session identities, catalog/item/question ordering and graph edges first. Allow
only its enumerated field-level privacy differences, distinguishing explicit
`[REDACTED]` from `[WITHHELD:UNKNOWN_QUESTION_PRIVACY]`. Neither marker authorizes
skipping a session or declaring full-fidelity history. Permitted question IDs, headers/text and option labels/descriptions stay exact,
including Claude IDs equal to question text; no wording concealment is claimed.
The typed known-public question/answer values remain exact; mixed opaque tool/message copies have the
documented aggregate redaction. Inert attachment IDs/types/sizes/order remain,
with byte delivery still independently unbound.

The registered public importer gate adds `historical-questions.test.mjs` to its
existing actual-engine destination/replay/cache/export/refresh cases. The [qualification receipt](../reviews/2026-11-08-t04-historical-privacy.md)
binds executed tests and exact source/output hashes; parser checks alone are not
qualification. Currentness,
source fingerprints, frozen-legacy behavior and original-human/physical-source
admission requirements remain unchanged.
