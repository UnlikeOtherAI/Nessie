# Interface loading performance implementation plan

Status: implementation started on 16 October 2026 with the user's authorization.
The frozen product baseline is `95fa0a3860ed4042a13acb3bb8db8541eb920fee`.
Harness-only evaluator commits are recorded separately from the product tree.
Measured checkpoints and their proof limits are recorded in the
[verification notes](../evidence/2026-10-16-interface-performance/checkpoints.md).

An active `Nessie menu` run owns Channels sidebar summaries/UOA request proof,
Clients menu loading, Documents metadata/disclosure batching (MENU-C), and the
UOA-safe saved-read lifecycle (MENU-D). Adopt and independently evaluate those
integrated changes before assigning PERF-04/06 follow-ups. PERF-06 was held
before any edits. Remaining criteria stay open until measured; another run's
ownership does not count as completion. The user authorized direct coordination
of ownership and shared Maxis build/test slots.

The separately authorized [menu-loading run](2026-10-16-menu-loading.md) supplies
the reviewed Channels/UOA precursor integrated at `64ba603b1`. Its reported
checks passed; this run's personal rendered acceptance remains open. The same
run owns Clients, Projects reloads and Documents listing. Reviewed Clients
`4787c020c` and Documents `02b7769af` are integrated at `1f4a2be71` and
`3ef734d02`. Their isolated checks are recorded with their source revisions;
this run's combined checks and personal rendered acceptance remain open.
Projects saved-read adoption is still blocked on the mutation/refusal regression.
Dispatch PERF-04's remaining caption/index evaluation and PERF-09's complete
team-owned-space filter from this adopted Documents base; do not duplicate owners.

Improve cold loading, warm navigation and background efficiency without
changing product capabilities, weakening authorization or introducing a second
client cache. Include inexpensive improvements even when their individual
latency gains are small. Require evidence before adopting substantial changes
whose benefit is uncertain.

The owning surfaces remain Channels, Threads, project boards, Documents,
Agents, Apps, News and the existing shell. Their current navigation entries
are the doorways. No new product UI or performance dashboard is required.

## Starting evidence

The source audit used commit `54cc76b27d24f6646d4ee2bfd28772564bfbe940`.
The public deployment's entry asset measured 3,047,171 gzip bytes and 9,657,929
decoded bytes on 16 October 2026; its deployment SHA was not established.
Those asset measurements are context, not a substitute for a same-host,
same-revision baseline. The source imported 357 locale JSON files totaling
6,534,179 source bytes. A cold 25-row Threads page was statically calculated
to issue 52 activity/message GETs, excluding other shell work. The frozen
browser fixture measured 51: its owning activity read deduplicates, followed
by 25 root and 25 history reads. That observation supersedes the static count;
authenticated latency acceptance remains open.

Existing foundations must be retained: React Query, bounded saved reads,
prewarming, exact team content generations, shared realtime transport, and
explicit replay-gap recovery. The [previous cache audit](../done/2026-09-26-loading-and-cache-audit.md)
describes completed work, not a backlog to repeat.

## Delivery and dispatch

Use **Sol `gpt-6.1-sol`, reasoning effort `xhigh`**, for every worker below.
The ten ticket assignments below can reuse workers from the audits; PERF-00
returns for final evaluation. Ten distinct workers is the repository's ceiling,
not a dispatch target.
Keep at most three workers active beside the orchestrator. Do not create
additional workers for individual small edits or for every test.

The orchestrator uses its own integration worktree:

- Windows: `C:\Users\ondre\Projects\Nessie\.worktrees\perf-20261016-integration`
- Branch: `perf/20261016-integration`

Each row below defines one exclusive worker worktree and branch. The Windows
path is `C:\Users\ondre\Projects\Nessie\.worktrees\` plus the directory in
the table. An allocated Maxis checkout uses that same absolute path on Maxis;
a Fedora mirror uses `/home/ondre/Projects/Nessie/.worktrees/` plus the same
directory. Source moves through pushed Git commits. No worker writes in the
primary checkout, another worker's directory, or the integration worktree.

| Ticket | Directory | Branch | Required integrated predecessors |
| --- | --- | --- | --- |
| PERF-00 | `perf-20261016-00-evals` | `perf/20261016-00-evals` | None; final return requires all implementation tickets |
| PERF-01 | `perf-20261016-01-startup` | `perf/20261016-01-startup` | PERF-00 |
| PERF-02 | `perf-20261016-02-shell` | `perf/20261016-02-shell` | PERF-00, PERF-01, PERF-06 |
| PERF-03 | `perf-20261016-03-threads` | `perf/20261016-03-threads` | PERF-00, PERF-06 |
| PERF-04 | `perf-20261016-04-documents` | `perf/20261016-04-documents` | PERF-00 |
| PERF-05 | `perf-20261016-05-directory-boards` | `perf/20261016-05-directory-boards` | PERF-00 |
| PERF-06 | `perf-20261016-06-snapshots` | `perf/20261016-06-snapshots` | PERF-00 |
| PERF-07 | `perf-20261016-07-realtime-boards` | `perf/20261016-07-realtime-boards` | PERF-01 through PERF-06 |
| PERF-08 | `perf-20261016-08-incremental-readers` | `perf/20261016-08-incremental-readers` | PERF-03, PERF-04, PERF-06, PERF-07 |
| PERF-09 | `perf-20261016-09-pagination` | `perf/20261016-09-pagination` | PERF-00, PERF-04; coordinate shared contracts with PERF-02/03 |

Suggested waves are PERF-00; then 01/04/06; then 02/03/05; then 07/09; then 08;
then PERF-00's final evaluation. These are execution stages within one
implementation run, not separate implementation PRs. The orchestrator reviews
and integrates every completed branch before dispatching its dependants from
the updated integration SHA. Reuse PERF-00 only after checking its worktree is
clean and advancing it to that integrated base. Never reset an active worker.

Independent product work may start from the frozen baseline while PERF-00
captures it in a separate worktree. This overlaps implementation with baseline
measurement without changing the measured product. Before a worker's final
evaluation, integrate the published harness contract and any real product
predecessors. Record its actual base and evaluator revisions in the handoff.

Current follow-ups reuse existing workers. The API auditor owns PERF-04 in
`perf-20261016-04-documents` from `4f9eb3a32`, using 6014/6015 and the exclusive
`nessie_interface_perf_20261016_04` database. Its contract/materialization
checkpoint `865ac70b8` is integrated at `9e2b05486`; follow-up `3c806445f`
is integrated at `5c5f153db`. Subtree reads now have one cohesive API service;
the project-recency authority and temporary index investigators are prepared.
Index, database, caption exception and rendered acceptance remain open. The Threads worker moved to
`perf-20261016-07-realtime-boards` from `688a1d2d5`, using 6054/6055 and
`nessie_interface_perf_20261016_07`. It may prepare evals and implement the
independent bounded replay expiry/reset correction. Cache/retained-screen/board
consumer edits wait for the accepted MENU-D predecessor; the board delta pilot
still needs its measured cost gate. No generic delta protocol is admitted by
this dispatch. Both databases and evidence remain outside worktrees.

Before each dispatch, resolve and include the exact base SHA, execution host,
absolute worktree path, branch, assigned fixed port pair and evidence location.
Do not send unresolved placeholders. If a reserved name already belongs to
another run, allocate a unique name and update this registry before dispatch.

Send the following common prompt followed by the ticket's prompt. Together
they form the complete worker assignment; the ticket eval is part of the task.

```text
You are the Sol worker for the ticket named below. Use the exact worktree,
branch, integrated base SHA, host and ports supplied in your dispatch envelope.
Read AGENTS.md, docs/architecture.md, docs/standards/testing.md and the routed
standards for your changes. API work must also follow
docs/standards/api/architecture.md, including dependency direction and narrow
collaborator types. Read this plan's ticket, common eval protocol and
finding ledger before implementing. For UI work read skills/ui-design/SKILL.md;
use the repository's Unslop skill for copy. Preserve the navigation framework,
shared facades, shared schemas, selected-team isolation and UOA authority.

Implement only your ownership area, its focused tests, documentation and evals.
Do not delegate, create a PR, merge main, add unrelated UI or modify another
worktree. Coordinate shared-file changes with the orchestrator before editing.
Do not change shared harness contracts or package/CI scripts independently.
Propose necessary wiring changes in your handoff; the orchestrator owns them.

Register once on ChatterBox and use its peer/resource board when available.
Read pending messages at start, after long steps and before handoff. If it is
unavailable, report that and use the session's collaboration channel; do not
use files as an agent message board. Check combined Maxis/Fedora activity and
reserve resources before heavy work. Run portable builds/tests on Maxis or
Fedora as appropriate; never send remote heavy work to Minis. Reuse suitable
existing services only when their source revision and scope match the eval.

Use a task-owned isolated database/fixture namespace and the assigned ports.
Durable databases, uploads and evidence live outside worktrees. Never change
production data, purge shared data, kill another server or hand-edit a stuck
item. Export DATABASE_URL for focused package tests through Turbo. Keep UI and
browser evals local and headless, outside CI. Verify any server you start.

Run your ticket's before/after eval and regression cases. Report exact counts,
bytes, timings, SQL plans where required, sample sizes, revisions, test commands
and evidence paths. Do not report mock HTTP timing as database performance.
Keep a blocked mandatory criterion open. A conditional optimization can be
deferred only with the measured reason and orchestrator review; never silently
drop it or lower a target to obtain a pass. Self-review the diff for scope,
authorization, correctness, architecture and added maintenance cost.

Commit only your scoped changes and push every commit immediately. Return
branch/SHA, files changed, affected documentation, eval results, omissions and
remaining risks. Do not modify another ticket's status or the shared ledger.
```

The orchestrator owns this plan's status/ledger, shared package scripts,
`turbo.json`, shared harness registration and
`docs/testing/focused-gates.md`. Workers own ticket-specific tests and scenarios;
proposed additions to shared wiring are integrated sequentially. Every worker
must finish its evals and self-review, not merely hand over implementation.

### Cost and adoption decisions

These are relative implementation costs, not delivery-time promises. Establish
the baseline once, then prefer removing unnecessary work with existing contracts.

| Work | Expected cost | Decision before expanding scope |
| --- | --- | --- |
| Bell enablement, compact reads, duplicate requests, feed/date derivation and selector completeness | Small to medium | Include cheap exact work reductions even below timing noise; fix correctness gaps regardless |
| Locale/editor boundaries, Threads projection, Docs authorization batching and board/channel SQL | Medium | Deliver the bounded refactor and prove the ticket budgets; investigate any larger rewrite separately |
| Snapshot authority migration | Medium | Mandatory correctness work; do not defer because its speed gain is small |
| New indexes, deeper bundle splitting, virtualization and local contact cursor migration | Conditional | Measure the existing/reworked path first; add only changes whose benefit earns their cost |
| Board delta pilot, then Docs deltas | Largest | Measure after scoped invalidation; admit a small protocol pilot only if representative savings clear the common threshold and justify its storage/migration/maintenance cost |

The orchestrator records the decision before expanding a conditional change.
For deltas, include the writers covered, expected transfer/read savings and
the smallest correct protocol. If the pilot cannot earn that cost, retain the
cheap coherence fixes, record measured deferral and do not build a general
synchronization platform. PERF-08's delta extension requires an admitted,
successful pilot. Targeted in-memory message updates remain a separate option.
Replay recovery and authorization corrections are never optional.

## Common eval protocol

PERF-00 establishes a small reusable harness under
`admin/e2e/interface-performance/`, with a shared `harness/` and separate
`scenarios/perf-01/` through `scenarios/perf-09/`. These paths and commands are
planned additions, not tools that exist today. Existing browser fixtures and
focused suites remain the starting point. Server regression files stay in
their packages' already-discovered test directories.

PERF-00 proposes and the orchestrator registers these command interfaces before
dependent workers start. They are planned commands, not claims of existing
scripts; use real resolved values in the eventual dispatch envelope:

```sh
# Local headless browser eval; API/admin ports come from the normal resolver.
pnpm --filter @nessie/admin test:e2e:interface-performance --ticket PERF-01 --mode compare
# All ticket scenarios for the final integrated tree.
pnpm --filter @nessie/admin test:e2e:interface-performance --ticket all --mode compare
# Focused non-UI package gates, with DATABASE_URL exported for the allocated DB.
pnpm exec turbo run test:interface-performance --filter=@nessie/api --filter=@nessie/runtime --filter=@nessie/team-admin --filter=@nessie/knowledge --filter=@nessie/schemas --filter=@nessie/admin --concurrency=1
```

Narrow package filters to the current ticket's changed components. The proposed
server/unit gate must include its prerequisite builds and strict-environment
inputs; it must not invoke browser or React-rendering tests. Deterministic
contract/count regressions can run in CI. Host-sensitive latency comparisons
remain local evaluations, not flaky CI timing gates. PERF-00 documents the
baseline/candidate revision and evidence arguments in the harness guide.

Use real authenticated API/database runs for backend measurements. Controlled
HTTP/browser fixtures prove client request budgets, races and rendering only.
Use a production candidate bundle for transfer/parse comparisons, and the
ordinary hot-reload dev loop for visual verification. Build only changed
components and their prerequisites; unchanged native installers are out of scope.

For each before/after pair, record Git SHA/tree, build mode, host/load, browser,
viewport, CPU/network profile, database fixture/row counts and cache condition.
Cold means a fresh browser context without saved queries or HTTP assets; warm
navigation and reload with saved reads are separate scenarios. Record requests
that start and those that complete, retries/cancellations, response bytes,
background polling and websocket/SSE traffic separately. Do not use generic
network-idle as readiness on polling pages: each scenario asserts the actual
content and controls a person needs are usable.

Run five warm-ups and at least 30 alternating measured runs per main latency
comparison on the same host/profile. Report median and p95 with sample counts;
repeat near-threshold results and extend to 100 samples when tail latency
decides adoption. Use an idle 60-second window plus deterministic clock tests
for polling. Capture a supported desktop and phone viewport, and one explicitly
recorded constrained CPU/network profile. Fixtures must include ordinary
members, admins, two independent teams, restricted content and a UOA-backed
identity path. Do not persist fixture credentials or real customer content.

Required scale cases:

| Area | Fixture sizes and events |
| --- | --- |
| Threads | 1 and 25 inbox rows; long follow histories; 1/5/20 loaded history pages; hidden newest replies; timestamp ties |
| Documents | 100 and 1,000 page metadata records; 1 and 20 revisions per page; draft/published differences; shared/restricted roots |
| Boards | 50 and 500 cards; ordinary and run-derived cards; default/explicit/sprint boards; epics; single edit and 100-event burst |
| Shell | 1 and 20 products; agents with long prompts; 1 and 100 large news articles; bell closed/open; 60 seconds idle |
| Cache and navigation | Reload; Back; three covered layers; team/account switch; denied reads; reconnect before and beyond replay retention |
| Pagination | More than 100 workflows/installations and 200 spaces; empty/final pages; filter changes; forward/backward traversal; tied sort keys; concurrent insert/delete; opaque provider tokens |

Percentages below are proposed acceptance targets, not measured gains. An
inexpensive deletion of unnecessary work can pass on an exact byte/query/work
budget even when latency change is below noise. Substantial optional work
needs a demonstrated improvement: at least 10% in relevant median/p95 latency,
or at least 25% in transferred bytes, database work or main-thread CPU at the
representative scale, with no material user-visible regression. The orchestrator
reviews borderline results rather than letting a worker redefine the target.
Authorization/correctness fixes are mandatory regardless of speed.

Every ticket must pass its structural criteria and preserve behavior. As a
common regression trigger, a repeated latency increase exceeding both 5% and
50 ms, or input/scroll blocking newly exceeding 50 ms, requires investigation
and a written disposition. This is not permission to trade away accessibility,
revocation, translations, drafts, ordering or an existing capability.

For explicitly conditional subwork, implementation budgets apply if the change
is admitted. A deferral instead needs the specified baseline investigation,
cost/benefit evidence and orchestrator disposition; it is not a failed test
relabeled as passed. Mandatory corrections and the ticket's other work remain
required. Record delta-specific evals as deferred, never passed, when the pilot
or its extension is not admitted.

Keep durable redacted evidence outside all worktrees, for example in an
orchestrator-resolved directory under `C:\Users\ondre\Projects\Nessie-evidence\`
or `/home/ondre/Projects/Nessie-evidence/`. No database URL or credentials go
into reports. Commit small reproducible fixture definitions, assertions and
sanitized result summaries; retain larger traces/HARs/screenshots/SQL plans at
the resolved durable location and reference their SHA and path in the summary.

Each handoff has this result table, with actual values replacing the examples:

| Criterion | Baseline and candidate | Method and sample count | Result | Evidence |
| --- | --- | --- | --- | --- |
| Ticket-specific budget | Exact before/after numbers and units | Command, fixture, host and revision | Pass/fail/deferred with reason | Durable path or committed summary |
| Correctness | Expected and observed state | Named cases | Pass/fail | Test output and relevant screenshot |
| Cost of change | Files/contracts/migrations introduced | Diff and self-review | Adopt/defer | Reason and limitations |

## PERF-00 Baseline and independent final evaluation

Ownership: shared performance harness, fixture contract, baseline summaries and
the proposed `docs/testing/interface-performance.md` guide. This worker does
not implement product optimizations or edit another worker's scenario files.

```text
Implement PERF-00 in the assigned perf-20261016-00-evals worktree.
Create the smallest reusable measurement harness that supports this plan's
request, bundle, rendering and SQL evaluations. Reuse existing browser and DB
fixtures. Establish baseline runs at the admitted integration base before any
optimization lands. Distinguish mocked browser proofs from real API/database
measurements, and label public bundle observations separately from this baseline.

Cover cold launch, saved-read reload, warm navigation, idle shell traffic,
Threads, channel directory, boards, Documents, Agents, Apps and Settings. Include
the common scale and authorization fixtures. Define exact readiness assertions
and request classification so canceled duplicates cannot disappear from counts.
Expose a simple reusable scenario interface; avoid building a telemetry product.
Propose local-only script wiring and focused server/static gates to the parent.
Publish the fixture IDs, methodology, baseline results and evidence locations.

Run your own eval below. After all tickets are integrated, return on the exact
final integrated SHA and independently run the final evaluation prompt. Do not
declare other workers' changes passed from their reports alone.
```

Eval:

- All listed surfaces produce repeatable request/byte/readiness measurements;
  all SQL claims include a real DB run and relevant query/work counts.
- A deliberately repeated request is counted; a delayed required response delays
  readiness; a canceled request remains visible in attempted-request counts.
- Baseline captures the current Threads per-card requests, closed bell traffic,
  eager locale/editor assets and Docs version hydration, or records why current
  code no longer exhibits a reported finding. Do not force historical counts.
- Harness adds no product UI and no browser/React-rendering execution to CI.
  The methodology and fixture setup are reproducible from committed instructions.

## PERF-01 Startup assets and inexpensive rendering improvements

Ownership: locale loading, lazy ticket/editor boundaries, chat feed derivation
and scenario `perf-01`. Coordinate shell import edits before PERF-02 starts.
Read [localization](../standards/localization.md) and
[navigation](../navigation/overview.md).

```text
Implement PERF-01 in the assigned perf-20261016-01-startup worktree.
Start at admin/src/i18n/catalogs.ts, i18n.ts, main.tsx, SidebarDialogs.tsx,
TicketDialogOverChat.tsx, TaskDescriptionField.tsx and
channels/workspace/useChannelMessageSurface.ts. Load only the selected locale
and required fallback during startup. Load the next locale before switching;
retain the typed catalogue contract, translation lint, account/UOA preference
precedence, native locale bridge and offline/error behavior already supported.
Keep one i18n instance. Start with language chunks rather than dozens of new
route/namespace loading boundaries.

Find every eager path to the shared ticket dialog/editor and make unused editing
code load on demand. Preserve every existing entry point and share one loader;
prewarm only on deliberate intent. Preserve first-error reporting.
Memoize message-feed derivation by actual messages and locale. Format a date
heading once per group and reuse date/time formatters where that removes work.
Profile row updates before adding broader memoization or virtualization.

Measure unsupported-browser-language startup with GeoJS delayed/failed. Preserve
the documented country suggestion and explicit user selection. Make a cheap
pending-paint improvement if useful; record a measured deferral if changing this
rare path or further namespace splitting is not worth its cost. No new shell UI.
Update localization/navigation documentation and run your eval and visual checks.
```

Eval:

- Cold startup fetches at most the selected locale and required fallback; all
  seven languages work when chosen, with no raw keys or wrong-language flash.
  Translation lint and existing locale/native-bridge regression cases pass.
- First-usable-content JavaScript gzip transfer falls by at least 30% against
  the PERF-00 baseline on the controlled production build. Count all downloaded
  chunks, not just the renamed entry file. Record decoded size and parse work.
- Ticket editor chunks are absent until intent/open. Shell and chat entry points
  still create/edit tickets and retain expected upload/draft behavior.
- With 20 loaded history pages, 100 composer edits do not rebuild the unchanged
  feed/date grouping 100 times. Message edits, locale changes and new-day
  boundaries still recompute the required output. Capture typing CPU/latency.
- GeoJS blocked for 1.5 seconds, rejected, and answered after a person selects
  a language does not overwrite their choice or break the sign-in flow.

## PERF-02 Compact shell reads and unnecessary requests

Ownership: shell agent/product directories, bell row fetching, news projections,
cold channel-detail coordination, their API/shared contracts and `perf-02`.
Thread/DM badge contracts belong to PERF-03. Navigation activity belongs to 07.

```text
Implement PERF-02 in the assigned perf-20261016-02-shell worktree.
Review useAdminShell.ts, AlertsBell.tsx, facades/announcements/hooks.ts,
NewsNotificationBridge.tsx, platform-announcements.ts, agent queries/records,
useProductSurfaces.ts and useChannelWorkspaceScope.ts.

Fetch notification rows only when the bell opens, with optional intent prewarm;
keep the existing attention summary current. Give global news notifications a
small newest-publication/unread/mute projection. Make archive reads bounded and
load article bodies on the existing News surface.

Use one entitled compact agent directory for shell identity/placement, deriving
ordinary/all views from structural fields. Keep prompts/policies on owning
configuration reads. Preserve team and agent visibility. Remove the per-product
manifest waterfall using compact surface declarations in an appropriate existing
catalogue or one small registry response. Do not create a giant bootstrap API.

Measure the cold channel directory/detail race. Coordinate cache reuse if it
reduces work without delaying useful conversation content. Preserve direct links
to integrated channels omitted from the directory; waiting for the directory is
not automatically an improvement. Record evidence if the parallel read wins.
Measure remaining shell polling after compact projections and existing event
updates. Change a cadence only if it removes useful work without extending the
documented freshness/recovery window; otherwise record the retained reason.
Update contracts/docs and run the ticket eval without changing auth polling.
```

Eval:

- Closed bell: zero alert-row GETs during a 60-second foreground window. Opening
  shows fresh rows; incoming alerts, mark-read, badge and keyboard actions work.
- Outside News: zero article bodies in responses; growing the archive from 1 to
  100 large articles does not grow the summary payload. The News page paginates
  and can still reach every article; publication/read/mute behavior is preserved.
- Cold shell: one compact agent-directory request, with zero prompts/tool policy
  fields. Directory payload is independent of prompt length; all prior identity,
  mention and configuration doorways work. Same-key observers remain deduplicated.
- Product surface discovery takes at most two requests in total, independent of
  whether there are 1 or 20 products; requirements and enabled-state gates match.
- Compare cold listed-channel and omitted-integrated-channel links. Retain a
  change only when request/byte savings do not create a material readiness
  regression. Verify missing/forbidden routes never fall back to another room.

## PERF-03 Threads previews and viewer-safe unread summaries

Ownership: thread activity service/routes, activity and unread-DM facade reads,
Threads cards, their shell badge consumers and `perf-03`. Shared message-change
handling belongs to PERF-08. Read [reply threads](../standards/reply-threads.md).

```text
Implement PERF-03 in the assigned perf-20261016-03-threads worktree.
Review api/src/services/thread-activity.ts, message-read-access.ts,
admin/src/facades/threads/activity-hooks.ts, unread-direct-messages.ts,
ThreadsPage.tsx and pages/channels/ThreadInboxCard.tsx.

Replace the list-then-two-requests-per-card pattern with one bounded inbox-page
projection carrying each card's entitled rich root and three recent entitled
replies. Full history loads only when requested. Supply small viewer-safe thread
and unread-DM summaries for badges, using the existing attention owner where
its scope fits. Preserve read/mute/follow behavior and all card controls.

Move activity pagination to a bounded database/read-model strategy and batch
disclosure/grant work. Avoid loading full histories to serve a page or badge.
Preserve ordering by latest readable activity: naively limiting raw newest
replies before filtering can reorder or omit visible results. Unread counts and
hasMore must remain correct when newest replies are hidden. Do not substitute
raw replyCount/lastReplyAt or cache UOA permissions as durable authority.

Use representative SQL plans/counts to choose the smallest effective design.
Do not introduce a broad denormalized inbox platform merely to meet a timing
number. Deliver real DB coverage, consumer evals, docs and an explicit report
of any mandatory criterion that needs a follow-on design decision.
```

Eval:

- A cold 25-row inbox uses at most three activity/summary GETs and zero per-card
  root/history GETs before interaction. Each card receives at most three reply
  previews. Opening a card can load its full entitled history normally.
- Badge responses contain no message bodies and never return whole inbox rows.
  Changing message body sizes does not change badge payload size.
- Compare against an independent exhaustive disclosure-aware oracle on long
  histories, hidden newest replies/roots, deleted messages, own replies, read
  cursors, timestamp ties and later pages. Counts, ordering and pagination match.
- SQL evidence shows bounded page materialization and batched permission reads,
  with no per-reply grant query chain. Explain unavoidable unread aggregation
  separately; do not claim its total work is constant without evidence.
- Large-history database work/bytes or latency clears the common adoption
  threshold. Posting/replying, read markers, follow state and team switch pass
  real server checks plus local headless rendered flows.

## PERF-04 Document directory projection and batched authorization

Ownership: shared knowledge listing/readable-version projection, tree/Latest
routes and consumers, optional Latest index, and `perf-04`. Deltas belong to 08.
Read [document body sharing](../standards/document-body-sharing.md) and the
knowledge disclosure/provider standards reached from the touched files.

```text
Implement PERF-04 in the assigned perf-20261016-04-documents worktree.
Trace knowledge/native-provider.ts, native-mappers.ts, readable-page.ts,
api knowledge-page-reads.ts, knowledge-base-access.ts and knowledge-finder.ts.
Replace per-page full version-history hydration with a shared batch projection
of the metadata needed for authorization and directory presentation. Do not
load or serialize latest, published or historical bodies for tree/Latest reads.
Preserve published-content-derived captions and the rule that hidden draft
metadata cannot supply a reader's title or preview. Handle external providers
through the existing provider contract without inventing inconsistent fallbacks.

Give directory and detail records explicit shared schemas. Update all tree and
Latest consumers/prewarm paths; document bodies remain entitled detail reads.
Consider bounded listing pagination while preserving search, folder traversal
and reachability. Prepare a metadata-only interface PERF-08 can synchronize.

After query changes, EXPLAIN global and project Latest. Compare the existing
project-leading indexes with organization_id, updated_at DESC, id DESC and a
justified partial variant. Adopt only an index that earns its write/storage cost.
Use a new immutable migration and evaluate the locking/upgrade path if adopted.
Update the relevant provider/disclosure docs and run the complete ticket eval.
```

Eval:

- Directory responses and listing authorization reads contain zero version body
  bytes, including published and fallback versions. Increasing revisions from
  1 to 20 per page must not reintroduce body transfer.
- For 100 and 1,000 pages, version-authorization SQL follows a documented bounded
  batch formula, not two calls per page. Record batch size, fixed overhead,
  round trips, rows and bytes; increasing revisions does not increase round trips.
- Tree and Latest results match the prior authorized behavior for draft-only,
  published, shared, denied and restricted pages. Every entitled page remains
  reachable; body/detail opens still work and unauthorized metadata never leaks.
- Capture local headless knowledge-tree/document/disclosure journeys, cold and
  warm. Explain and compare any new index on global/project/sparse-access data;
  retain no index without demonstrated benefit and migration verification.

## PERF-05 Channel queries and board authorization

Ownership: channel directory SQL, shared unread/recency readers, task/run
disclosure batching, board ordering indexes and `perf-05`. Keep public endpoint
semantics stable for PERF-07; Docs and Threads inbox SQL belong to 04 and 03.

```text
Implement PERF-05 in the assigned perf-20261016-05-directory-boards worktree.
Review api/src/services/channels.ts and tasks.ts, team-admin/message-unread.ts,
channel-records.ts, board-placement.ts, task-hierarchy-reads.ts, and runtime
run-disclosure.ts/disclosure-access.ts. Read the routed disclosure standards.

Use index-backed latest-row reads instead of grouping every channel's entire
history for recency. Restrict unread work using the correct conversation/root
read cursor and timestamp/id ties. Share the same reader for directory/detail;
only parallelize remaining independent queries when it actually helps.

Batch distinct run IDs, basis/trigger metadata and viewer/granter resolution
for board cards, task lists, epics and progress children. Promise.all over one
query per card is not batching. Keep exact team/source authorization and live
UOA authority. Reuse results only within their valid request scope.

After those changes, compare tasks(project_id, updated_at DESC, id DESC),
tasks(board_id, updated_at DESC, id DESC) and justified alternatives against
default boards including NULL board IDs, explicit boards and sprint filters.
Existing message keyset indexes already exist: inspect raw migrations too.
Choose only useful indexes, add deterministic ordering where required, and
verify new immutable migrations, locking and write costs. Run all ticket evals.
```

Eval:

- Mostly-read channel histories at increasing scale return identical unread
  counts and recency with substantially fewer historical rows/buffer reads.
  Test root overrides, equal timestamps, deleted/system/own messages and access.
- On 50/500 run-derived cards, authorization queries follow bounded batches over
  distinct run IDs rather than per-card lookups. Duplicate run references reuse
  a request result; native cards still short-circuit. Record pool wait and bytes.
- Cards, epics and children match an independent authorization oracle for mixed
  source grants, revoked grants, member/admin roles and another selected team.
- Every adopted index has before/after EXPLAIN ANALYZE BUFFERS evidence, size and
  representative write cost. Index-only alternatives may be explicitly deferred
  if rewritten queries are already cheap. New migration and upgrade checks pass.

## PERF-06 UOA-safe snapshots and efficient persistence

Ownership: `read-cache-policy.ts`, `read-query-cache.ts`, snapshot lifecycle
tests, corresponding cache documentation and `perf-06`. This is required before
new persistent projections. It does not change UOA-owned records server-side.

```text
Implement PERF-06 in the assigned perf-20261016-06-snapshots worktree.
Correct the existing persistence conflict with UOA authority. Inspect every
allowlisted record recursively, including embedded people in channels/boards,
not only user/organization/team top-level keys. Remove durable UOA-owned profile,
hierarchy, membership and permission copies, including the membership hierarchy
serialized into the scope string. Retain stable references and eligible product
fields. Resolve identity through live APIs and bounded memory caches.

Version and migrate/invalidate existing saved reads. Do not retain a legacy
reader that restores prohibited fields. Preserve permitted device preferences,
live authentication, selected-team generations and retirement fences. Use a
live-derived opaque scope comparison where needed rather than storing the
membership tree. Restored product data must retain its entitlement contract.

Avoid resaving unchanged snapshots on unrelated query events. Track relevant
projection changes/removals and retain denial cleanup, mutation fencing,
throttling, size/age limits and final flush behavior. Keep the existing canonical
React Query cache; do not build a generic second storage engine. Update the
contradictory saved-read documentation and run migration, race and browser evals.
```

Eval:

- Seed a legacy snapshot containing distinctive profile, organization/team and
  membership sentinel values. After upgrade no forbidden value remains anywhere
  in saved reads or scope keys, and no prohibited field is restored to the UI.
  Stable IDs and eligible product data remain usable. Test nested projections.
- Late reads, mutations and queued flushes from the old account/team cannot
  repopulate storage or the replacement generation. Cover logout, revocation,
  401/403/404, blocked storage, corrupt/oversized data and schema/expiry mismatch.
- A burst of 1,000 updates to nonpersisted queries produces zero snapshot writes
  after baseline settling. An unchanged eligible projection produces zero writes;
  changed/removal/denial projections persist or clear within the documented policy.
- Saved-read reload and team-content headless journeys pass. Report serialize/
  validation CPU and storage write counts. Keep current caps unless evidence and
  an explicit reviewed requirement justify changing them.

## PERF-07 Navigation activity, realtime coherence and board deltas

Ownership: retained-layer activity contract, shared invalidation ownership,
replay expiry detection, board synchronization protocol/consumer and `perf-07`.
This follows the earlier shell, cache and query changes to avoid parallel edits.
Read [navigation content lifetime](../navigation/content-and-drafts.md),
[native shell](../navigation/native-shell.md) and realtime/disclosure standards.

```text
Implement PERF-07 in the assigned perf-20261016-07-realtime-boards worktree.
Use the existing navigation framework to distinguish visible from covered
retained screens. Pause page-specific refresh work while covered, mark stale
as appropriate, and reconcile once on reveal. Preserve DOM/drafts/scroll and
essential global unread, session and revocation listeners. Pull-to-refresh must
refresh the intended visible content, not every retained observer accidentally.
Measure abandoned GET/page requests on navigation. Add AbortSignal plumbing only
if it removes meaningful work with a small change; preserve generation fencing
and never cancel shared reads still needed by another consumer.

Reproduce duplicate cache handling across shell/dashboard realtime subscribers.
Give confirmed shared invalidation one owner without removing legitimate
subscriptions. Narrow and coalesce task/board invalidations to affected keys.
Do not drop events or use a longer staleTime as a substitute for coherence.

Apply the cost/adoption gate before building the board delta pilot. If admitted,
use the canonical query cache. Define the
smallest domain-owned committed-change protocol: consistent snapshot/watermark,
scoped cursor, ordered idempotent application, upserts/removals, pagination,
atomic snapshot/cursor storage and explicit reset on incompatible/expired state.
Do not assume global increasing SSE IDs prove commit order or collection
coverage. Detect expired replay cursors as well as overflow; recover with a
fresh entitled snapshot. Reuse existing transport/storage where it can prove
these properties; document any narrowly necessary new revision/change storage.

Replay must also reuse the current delivery authority. Source review found a
held user connection can retain a private channel ID after membership removal:
live delivery denies it after its bounded freshness window, while LISTEN
recovery previously wrote stored previews directly. Apply the existing
canonical delivery gates to backlog and pending replay. Proven global session
and revocation events must still arrive; uncertain legacy scope gets one
coalesced gap and entitled REST reconciliation. Do not infer authority from
message text, introduce another policy or perform an authority HTTP request for
every replayed event. Measure gate/query counts and preserve old gap consumers.

Preserve board pool/sprint/filter/order semantics, moves and access revocation.
Use content-free hints and currently entitled reads. On access loss remove data
even when a detail request can no longer return it. Publish the contract for
PERF-08, update docs, and run the protocol and rendered board/navigation evals.
```

Eval:

- With three covered layers, their page-specific polls stop; global badges,
  session validity and revocation continue. Reveal reconciles once, preserves
  drafts/scroll, and shows current data. Pull-to-refresh scope is verified.
- One broadcast event reaches all legitimate subscribers but causes at most
  one shared cache-refresh action per affected key. If duplicate work cannot be
  reproduced, record that finding as disproven rather than refactoring blindly.
- If abandoned-read cancellation is adopted, rapid navigation aborts obsolete
  work while same-key surviving observers still complete. Late results cannot
  repaint a retired team; canceled attempts remain in the request report.
- One card edit on a 50- and 500-card board transfers only changed data plus
  bounded protocol metadata, with no full-board refresh while the cursor is
  valid. A same-tick 100-event burst is coalesced; additional reads are justified
  only by delta pagination or new events, not subscriber/card count.
- After each operation compare the complete client state to a fresh authorized
  snapshot: create/edit/delete, cross-board moves, order changes, sprint/filter
  exits, epics, source changes, grant loss and two simultaneous writers.
- Cover duplicate/out-of-order frames, connection loss during bootstrap, a crash
  between pages, overflow, retention expiry, empty retained history, team switch
  and mixed old/new clients. No advance past unapplied changes; uncertain cursors
  reset explicitly. Replay fallback remains bounded and cannot leak content.

## PERF-08 Document tree deltas and incremental message updates

Ownership: document metadata snapshots/delta routes and consumers, targeted
conversation cache updates and `perf-08`. Reuse PERF-04 projections and PERF-07
protocol primitives; do not reopen their authorization or navigation contracts.

```text
Implement PERF-08 in the assigned perf-20261016-08-incremental-readers worktree.
If the board pilot is admitted and passes, extend its proven collection protocol
to the metadata-only Documents tree and
project Docs. Include create/edit/move/order/archive/delete and shared-root or
disclosure access loss. Reuse the existing tree component and canonical query
keys. Add only eligible metadata to saved reads; bodies and UOA identity fields
must remain off disk. Cover every writer, including provider/worker mutations,
or explicitly use safe full reconciliation for unsupported paths rather than
claiming complete delta coverage.

For conversation history, replace avoidable whole-infinite-query refreshes with
targeted entitled message reads and memory-cache updates. Handle new and old
message edits, deletes, reactions, restricted-message changes and loss of access.
Preserve page boundaries, chronological order, reply/root behavior, optimistic
sends and read markers. Existing before/after-createdAt history parameters are
pagination, not change cursors; do not use them to infer complete synchronization.

Evaluate with 1/5/20 loaded message pages and 100/1,000 document records. Reuse
explicit reset/reconciliation when event history is insufficient. Keep private
message, document and mail bodies out of persistent snapshots. Update the
reader/cache contracts and run the ticket's real API and headless evals.
```

Eval:

- A one-page metadata edit transfers changed metadata/removals, not the whole
  100/1,000-page tree; valid-cursor refreshes contain no document bodies. Reload
  restores eligible tree state and revalidates under the live entitlement scope.
- Moves, order changes, archive/delete and shared-root/disclosure loss converge
  exactly to a fresh authorized tree. Test API, worker and provider write paths,
  concurrent edits, reconnect, cursor expiry and project/team navigation.
- Updating one message in histories with 1/5/20 loaded pages causes a bounded
  targeted read/update, not one history request per loaded page. Older edits,
  deletes/reactions and grants changing are included in this test.
- Message/reply order, root previews, optimistic sends, loaded-history cursors
  and read markers match the reference state after duplicate/out-of-order events.
  A denied or retired-generation response cannot leave or restore stale content.
- Assert saved storage contains zero message/document/mail bodies and zero
  forbidden UOA fields after all these flows. Verify rendered chat, Docs and
  project Docs on desktop and phone, including Back and fresh deep links.

## PERF-09 Bounded selectors and continuation correctness

The additional Sol audit found that ordinary lists already share
[`PaginationParamsSchema`/`PaginationMetaSchema`](../../packages/schemas/src/api.ts),
[`buildPage`](../../packages/schemas/src/pagination.ts),
[`usePagedList`](../../admin/src/facades/pagination/usePagedList.ts) and
[`PaginationFooter`](../../admin/src/components/shared/PaginationFooter.tsx).
Normal backward construction and stale-empty-page recovery already exist.
There is no justification for replacing this framework or making every cursor
use one encoding. Consolidate behavior in consumers that currently lose it.

| Pagination family | Decision |
| --- | --- |
| Ordinary owning lists | Reuse shared envelope, 25 default/100 cap, page identity, server Previous or URL cursor trails, and page-size preferences |
| Knowledge provider reads | Retain the existing envelope adapter and supported 200-row contract; coordinate server changes with PERF-04 |
| Conversation history | Preserve older-message windows, chronological display and its distinct limits; history cursors are not change cursors |
| Connected Mail, CRM and Remember | Keep opaque provider continuations and truthful estimated totals; use cursor trails when providers cannot fetch Previous |
| Disclosure-filtered Research/Communications | Preserve bounded candidate scans, viewer/search binding and empty pages with continuation; do not scan indefinitely to fill visible rows |
| Catalogue shelves and ranked operational search | Keep bounded offset/page-number reads unless their measured cost or behavior warrants migration |
| Board/Docs changes and realtime sequences | Keep synchronization protocols with PERF-07/08; do not feed change tokens into list pagination |

Ownership: workflow selectors and test-run lookup, channel Automations,
Saved Replies space-selector consumers, task-set pagination service/presentation,
small continuation checks in the named whole-set readers, and `perf-09`.
Knowledge server/projection changes remain with PERF-04. The owning surfaces
are the existing Designer test-run action, channel Automations panel, Saved
Replies page/composer picker and Task Sets page; preserve those doorways.

```text
Implement PERF-09 in the assigned perf-20261016-09-pagination worktree.
Use the existing pagination models; fix bounded selector and continuation
correctness, not every envelope, hook or cursor format.

Inspect facades/workflows/hooks.ts, workflow-designer/useWorkflowTestRun.ts and
channels/ChannelAutomationsPanel.tsx. The whole-set hooks currently discard
metadata and stop at 100. Narrow Designer installation lookup to the saved
workflowTemplateId using the existing API filter; follow bounded continuation
when required. Never infer that no installation exists from an incomplete page.
Page channel Automations and resolve names only for displayed references instead
of draining every workflow template. Keep every entitled option reachable.

The follow-up source review also found that every displayed installation row
calls useWorkflowInstallationRuns only to display the latest run's status and
creation time. Reproduce this list-plus-N history fan-out at 25 visible rows.
If the canonical installation/run read entitlements match, add the smallest
shared last-run summary to the bounded installation projection, using the
existing run status vocabulary and deterministic newest ordering. Select only
the latest needed fields, not run inputs/outputs or whole histories. Reuse
the current installation/list facade and controls; fetch history at its owning
detail doorway. Keep run-start/completion/retry invalidation coherent, and
do not add a new background query, controller or cache framework. Measure
the database shape so an apparent HTTP saving does not hide full-history
materialization. Report a concrete cost/authority reason if this small
projection is not suitable.

Inspect facades/comms-saved-replies/hooks.ts, CommsSavedRepliesPage.tsx and
SavedReplyPicker.tsx. Replace the eager drain of all 200-row space pages with
incremental bounded selection using existing controls. Keep options beyond 200
reachable and preserve selected-team and disclosure boundaries on the server.
Coordinate any Knowledge server contract changes with PERF-04; do not edit its
owned files independently or lower a provider limit just for uniformity.

Inspect packages/team-admin/src/task-set-read.ts and TaskSetsPage.tsx. Metadata
is currently built before revoked-source rows are removed. Use truthful
page-local labels/cursor trails and retain continuation through empty candidate
pages. Do not scan all source permissions to manufacture a total. For filtered
task-set items, count the matching admitted set or omit an inaccurate total;
do not report the unfiltered set.totalItems as the filtered total.

Harden touched intentional drains in saved-reply import and platform-skills
hooks/agent-hooks. Add a small continuation validator only for concrete reuse.
Reject repeated tokens and hasMore without a nonempty token. Require the
documented pagination metadata for whole-set reads; propagate incomplete-read
errors rather than return a partial complete inventory. An empty page with a
valid continuation must still advance. Validate inventory before import writes.

Retain shared schemas, buildPage, usePagedList, PaginationFooter and existing
cursor encodings. Preserve domain-specific dedupe and authorization, query
identity, page-size preferences, Back/Previous and old URLs. Measure equivalent
filter-object key duplication before considering cheap canonicalization.

Evaluate local Contacts offset pagination at representative depth and under
concurrent insert/delete. Migrate only with a demonstrated cost or user-flow
defect and a bounded reviewed design for aggregate/nullable sorts, Previous and
old cursor URLs. Otherwise record measured deferral; stable ID ties already
exist. Do not rewrite provider, message-history or collection-change protocols.
Update affected docs, propose focused-gate wiring, and run the ticket evals.
```

Eval:

- With 137 installations and the matching one outside the old first 100,
  Designer reuses its ID with zero installation-create calls. Lookup requests
  include the saved-template filter and bounded database `take`.
- With 137 entitled channel automations, every row and correct template label
  is reachable. First render reads one bounded page, without fetching the full
  template catalogue. Another channel/team's rows remain absent.
- With 237 authorized spaces plus foreign-team/unreadable fixtures, the initial
  Saved Replies selector reads at most one bounded page and option 237 remains
  selectable. Test both the owning page and composer; no foreign/unreadable
  option or count appears. Server eligibility remains authoritative.
- A revoked-source task-set candidate page followed by a visible one retains
  working continuation, discloses no revoked title and uses truthful page-local
  labels. Previous, browser Back and reload work. Filtered item totals equal
  the matching query or are explicitly absent; static-fixture traversal covers
  every matching ID once.
- Cover tied sort keys, first/middle/last pages, deleted boundaries, size/filter
  resets and a retired-team response. Same resolved page/filter reads deduplicate;
  distinct scopes cannot share results. Preserve existing URL cursor contracts.
- A continuing empty page advances. A repeated token or missing required
  continuation fails after bounded requests, and import performs zero writes
  after an incomplete inventory. Missing metadata cannot silently mean complete.
- Record requested limits, query predicates, DB work, bytes and reachable IDs.
  For Contacts, measure deep-page work and concurrent mutation behavior; an
  adopted migration must pass nullable/aggregate sort, reverse traversal and old
  cursor compatibility cases. Timing is supporting evidence, not an invented gain.
- Local headless rendered flows and scoped server/schema regressions pass.
  Reuse existing backward-pagination tests; do not rewrite their semantics.
- Channel Automations' owning list has zero per-row run-history requests before
  interaction after an admitted summary change. Latest status/time/never-run
  values match the entitled history for ties and empty histories; run-now and
  subsequent run updates remain current. Real database evidence shows bounded
  newest-run projection at 25 rows with long histories, and no input/output text.

## Final return prompt for PERF-00

```text
Return as PERF-00 on the exact integrated SHA supplied by the orchestrator after
PERF-01 through PERF-09 are integrated or have an accepted conditional disposition.
Do not start from your old baseline
branch state. Check your worktree before advancing it to the supplied base.

Run the common before/after matrix independently using the original fixture
definitions and conditions. Check each ticket's structural budget, quantitative
target, correctness cases and evidence. Inspect the combined diff for missing
requirements, extra UI, weakened team/disclosure/UOA boundaries, inconsistent
schemas and redundant caches. Verify that UI/browser tests remain local only.

Audit every finding row below. Conditional deferrals need measurements and a
cost/benefit reason; mandatory gaps stay open. Trace each shipped finding to
code, test/eval, docs, integrated commits and final evidence. Recheck combined
effects: cold startup after cache migration, badges after realtime changes,
Docs after batched authorization plus deltas, and loaded histories on reveal.
Verify selectors still reach late-page options and test-run installation reuse
after the API projection and pagination changes have been integrated together.

Report failures to the orchestrator for the owning worker to repair. Do not
silently lower targets or repair production data to make the eval pass. Produce
a final concise before/after report with limitations and exact revisions. Do
not create or merge the PR; the orchestrator owns final delivery.
```

## Complete finding ledger

The orchestrator fills disposition, commit and eval evidence as work lands.
Mandatory findings cannot be closed as deferred. Conditional rows require
the bounded investigation described above; a small benefit is sufficient when
the change is simple and introduces no material maintenance burden.

| ID | Finding | Owner | Admission | Disposition and evidence |
| --- | --- | --- | --- | --- |
| F01 | All locales eager in startup | PERF-01 | Implement | First production captures at 74a6dfeec transfer 57.72% less startup JavaScript on desktop/phone; N1 structural proof only, paired latency/final integrated acceptance pending |
| F02 | Ticket/editor eager through shell and chat | PERF-01 | Implement | Lead personally drove all four board/chat desktop/phone edit-save-reopen flows at 74a6dfeec; clean integrated repeat pending |
| F03 | GeoJS blocks unsupported-language startup | PERF-01 | Measure; retain language semantics | Planned |
| F04 | Feed/date derivation repeats on composer updates | PERF-01 | Implement cheap stable derivation | Implementation pushed in 246e64eb4; real-flow CPU evaluation pending |
| F05 | Long histories may need row memoization/virtualization | PERF-01 | Profile after F04; avoid broad rewrite without gain | 1,000-row typing remains materially slow; small full-shallow row memo/stable-prop change pushed at 4a6c6c59d, real edit/reaction regressions passed; paired CPU/latency acceptance pending |
| F06 | Snapshot rewrites on unrelated query activity | PERF-06 | Implement dirty projection writes | MENU-D source has concrete dirty projections and 1,000-event tests; independent Astra source review passed that design, execution/adoption pending |
| F07 | Persistent UOA profiles/hierarchy/permissions and scope | PERF-06 | Mandatory authority correction and migration | MENU-D recursive migration/source design reviewed; same-generation failed mutation can revive refused data, blocking adoption until actual callback and immediate-reload regression pass |
| F08 | Threads list then two reads per card | PERF-03 | Implement | Source checkpoint 7f43964e3 pushed; DB, browser and performance acceptance pending |
| F09 | Full thread/DM payloads for global badges | PERF-03 | Implement | Body-free summaries and fresh request-scoped UOA proof implemented; canonical card unread tie rule retained with named old-activity discrepancy regression; DB acceptance pending |
| F10 | Entire followed reply history before activity pagination | PERF-03 | Implement correct bounded/batched strategy | Bounded rich hydration/grant exceptions and independent oracle implemented at 7f43964e3; exact disclosure/DB evidence pending |
| F11 | Overlapping full agent directories with prompts/policies | PERF-02 | Implement | Compact directory plus intent-loaded full configuration integrated from 45cbaa8230; editing, avatar and entitlement acceptance pending |
| F12 | Full news archive repeatedly read by global notification | PERF-02 | Implement | Compact attention and one bounded owning page integrated; per-row body waterfall removed in review, legacy unpaged contract retained for open bundles; acceptance pending |
| F13 | Closed bell polls rows | PERF-02 | Implement | Open-only row read in source review; idle/open/freshness acceptance pending |
| F14 | Product catalogue to per-product manifest waterfall | PERF-02 | Implement compact projection | One compact canonical registry in source review; exact gate/byte acceptance pending |
| F15 | Cold channel directory/detail request race | PERF-02 | Measure; preserve fast direct/integrated links | Assigned with shell tranche; measured disposition pending |
| F16 | Docs listing hydrates per-page full revision bodies | PERF-04 | Implement | Reviewed MENU-C metadata projection integrated at 3ef734d02; exact-caption body-read exception still requires measured rows/bytes, fidelity and maintenance disposition; combined/lead rendered checks pending |
| F17 | Latest documents index/order mismatch | PERF-04 | EXPLAIN and adopt only if worthwhile | Planned |
| F18 | Channel unread and recency history-wide scans | PERF-05 | Implement improved query shape | Source 43643c05c integrated at dcd2f060f uses indexed recency and disjoint unread tails; exact semantics/real DB evidence pending |
| F19 | Run-derived card/epic authorization query fan-out | PERF-05 | Implement batching | Canonical batch grant/read boundary integrated; API re-export shim removed at 1d62a9511, collision/search/team regressions prepared; real DB acceptance pending |
| F20 | Board task ordering index mismatch | PERF-05 | EXPLAIN competing indexes after query fixes | Deterministic ID ties implemented; competing-index/write-cost evaluation pending, no index admitted |
| F21 | Covered retained screens refresh as active observers | PERF-07 | Implement navigation-aware activity | Planned |
| F22 | Duplicate realtime invalidation across subscribers | PERF-07 | Reproduce; fix only confirmed duplication | Planned |
| F23 | Broad board/task invalidation and event bursts | PERF-07 | Implement scoped/coalesced refresh | Planned |
| F24 | Board snapshots still replace full collections | PERF-07 | Admit bounded delta pilot after measured cost/benefit gate | Planned |
| F25 | SSE expiry floor missing; cursor not collection proof | PERF-07 | Mandatory protocol correctness | Minimal existing-owner replay expiry/reset tranche admitted after source audit; future cursor, empty history, live handoff and old-client checks required; no collection/delta proof claimed |
| F26 | Docs tree lacks safe metadata snapshot/delta contract | PERF-08 | Extend admitted successful pilot after PERF-04/06/07 | Planned |
| F27 | Messages invalidate all loaded history pages | PERF-08 | Implement targeted memory updates | Planned |
| F28 | Further namespace/support-library splitting | PERF-01 | Measure remaining bundle; preserve early diagnostics | Planned |
| F29 | Remaining polling cadence | PERF-02/07 | Measure after projections/events; preserve recovery | Planned |
| F30 | Workflow selectors truncate at 100; Designer can duplicate an existing installation | PERF-09 | Mandatory complete lookup and bounded selector correction | Complete source 02f6517ea integrated at 93b03a35d; all real/runtime/rendered evals pending |
| F31 | Saved Replies drains all spaces before showing options | PERF-09/04 | Implement incremental selection; preserve all entitled options | Bounded page/composer/save-as-reply selector and canonical teamOwnedOnly server/provider intersection integrated; focused five-package gate prepared; signed membership-removal proof waits accepted central admission fix |
| F32 | Task-set disclosure filtering makes positional labels/empty states misleading | PERF-09 | Mandatory truthful continuation and page-local presentation | Source preserves server reverse URLs and separates page-local labels from traversal; runtime/navigation acceptance pending |
| F33 | Filtered task-set item total reports unfiltered set size | PERF-09 | Mandatory matching total or explicit omission | Source omits inaccurate filtered total; matching-set traversal proof pending |
| F34 | Intentional whole-set drains lack continuation validation | PERF-09 | Implement small validator for named concrete consumers | Concrete shared validator and guarded consumers in source checkpoint; incomplete-inventory and empty-continuation evals pending |
| F35 | Contacts hides offset paging behind opaque tokens | PERF-09 | Measure depth/mutation behavior; migrate only if justified | Planned |
| F36 | Other cursor formats and provider envelopes differ | PERF-09 | Retain intentional protocols/adapters; no generic rewrite | Planned decision |
| F37 | Equivalent filter objects may create different serialized query keys | PERF-09 | Reproduce duplicate work; canonicalize only if cheap and useful | Planned |
| F38 | Abandoned GET/page reads cannot pass an AbortSignal | PERF-07 | Measure; add small transport plumbing only if useful | Planned |
| F39 | Channel Automations reads a run-history page per visible installation for one status/time | PERF-09 | Reproduce; adopt small entitled latest-run projection if coherent | Lead source review found useWorkflowInstallationRuns in every row; runtime count, authority equivalence, SQL shape and maintenance review pending |
| F40 | LISTEN recovery can replay stored channel previews past the live delivery gate | PERF-07 | Mandatory canonical authorization correction | Source counterexample confirmed; small existing-owner replay/pending gate reuse admitted, with revocation/global-event/gap/coalescing and cost regressions required |

## Integration and completion

The orchestrator reviews each pushed commit, integrates it, checks the complete
file/requirement list and resolves conflicts in its own worktree. It updates
the ledger and the affected documentation in the same implementation run.
Workers start dependent work only from an admitted integrated base. Reuse the
same workers for their fixes rather than exceeding the ten-worker ceiling.

Before the single final implementation PR:

1. Every mandatory row has implementation, focused tests, passing eval and
   documentation. Every conditional row has either the same evidence or an
   explicit measured disposition. All delegated commits are accounted for.
2. The independent PERF-00 final comparison passes on the integrated tree.
   Required server/package checks run through Turbo with `DATABASE_URL` and the
   normal prerequisite chain. UI/Playwright checks run locally and headlessly;
   their screenshots are inspected. Relevant gates are registered in the
   [focused gate catalogue](../testing/focused-gates.md).
3. New shared contracts and schemas agree; old browser clients and upgrade paths
   remain correct during rollout. Cache/schema versioning cannot revive forbidden
   identity data. Delta failure takes the explicit entitled reconciliation path.
4. Any user-visible strings have all supported translations and translation lint
   passes. There is no extra UI, duplicated provider/cache, skipped capability
   doorway or weakened authorization hidden inside a speed improvement.
5. Evidence is outside worktrees. The final PR states before/after metrics,
   hosts actually tested, conditional deferrals and remaining limits. Open it
   only after the brief/evals pass, then follow required CI checks and merge
   when green under the repository workflow. Never push directly to main.

Each tranche receives an explicit architecture review before integration and
the final PR repeats that review over the combined diff: existing owners and
patterns reused; new contracts or abstractions justified; imports follow the
frontend layers; selected-team, disclosure and UOA authority preserved; no
parallel cache, provider, navigation or pagination framework introduced. A new
concept requires a concrete current need and the smallest owning boundary.

The orchestrator personally loads affected rendered flows, interacts with their
controls and inspects desktop/phone screenshots. Automated assertions and a
worker's report support this review; they do not replace it. Record the inspected
screenshots, steps, revisions and any repaired visual defects beside each
ticket's before/after measurements. No ticket is visually verified until that
inspection has happened.

After merge, update the clean main checkout by fast-forward, remove completed
worktrees and safely delete their local/remote branches. Preserve and report
anything still unmerged or containing work. Archive this plan under `docs/done/`
only when the completed ledger and final evidence are recorded; otherwise it
remains an active implementation plan.
