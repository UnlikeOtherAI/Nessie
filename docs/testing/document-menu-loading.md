# Documents menu loading

The existing Documents Finder and Project Docs share their provider and tree.
The Finder reads `GET /api/knowledge-base/spaces/:id/page-summaries`, parsed by
`KnowledgePageSummarySchema`, under `knowledgeKeys.pageSummaries(id)`. Its key
nests beneath the existing pages family, so saves, shares, moves and realtime
invalidations still reach the tree. Navigation prewarming uses the same read.
Full page/editor/history and worker listing receipts keep their existing APIs.

The native summary reader fetches no ordinary version bodies. It batch-loads
every historical version's basis and private-source metadata before admitting
unversioned page metadata. When a viewer may read only a published body, the
exact caption still comes from that published text: those exceptional bodies
are loaded in a batch, the existing projection removes private draft metadata,
and all bodies, storage refs and version comments are removed from the response.
Reviewed project-body releases retain their live grant/source checks. Latest
uses the same batched authority read without duplicating its row enrichment.
Neither endpoint adds document bodies or identity data to browser persistence.
The finite root and summary GETs reuse admission's request-bound canonical UOA
proof in their viewer assembly. Writes, body/history reads and other unflagged
routes retain fresh reads. Publisher/source grant authority remains independent;
the request proof is retired at the response and never enters a DTO or queue.

The request-receipt maps in `services/request-uoa-read.ts` and runtime's
`uoa-org-me.ts` are private lifetime bookkeeping for an explicitly admitted
request, not module-owned cross-request authority. Their keys are the exact
actor object and an opaque scope object; neither supports identity lookup or
enumeration. The actor binding includes effective user, organisation, selected
local team and delegated identity, while the runtime binding also checks the
subject, external organisation/team, credential epoch and transport. Only
opted-in finite GET/HEAD requests create a scope; upgrades, writes and streams
do not. Admission failures retire it immediately, and `onResponse` retires
successes and downstream failures, including directory-response failures.
Retained scopes refuse reuse after retirement. The existing in-flight read
coalescer still removes its entry when the live request settles; no TTL or
durable identity/membership store was added. This classification follows the
API architecture standard's prohibition on module-scope mutable authority.
Selected-team filtering remains explicit in the space/disclosure viewers:
canonical organisation-wide entitlement resolution does not accept a local
team parameter.

Root reads batch-load existing project Documents spaces with membership facts.
Only missing folders use the existing advisory-locked ensure, so first-use and
concurrent reads still produce a reachable folder. My Documents keeps its
locked ensure. The bounded legacy agent-core repair uses the canonical agent
entitlement predicate in one id-only query for missing/incomplete migration
markers. A completed team never hydrates the agent catalogue, profiles, runs
or tool calls. Incomplete agents keep the same idempotent synchronous repair;
a storage failure remains incomplete and the next doorway retries it.

Queries keep the destination's own cache while refreshing. A different space,
page or history has no previous-target placeholder. Loading, empty and retry
states remain the shared Finder states.
Scoped initial reads use the same loading/error component before their space
resolves, including on phones whose footer is hidden. Their footer follows the
scoped read, never the disabled organisation root query. Loaded spaces remain
visible while a background read fetches. A successful empty read still shows
the normal zero-item count on desktop. The targeted Project Docs regression is
`PROJECT_DOCS_CASES=status node admin/e2e/project-docs/run.mjs`: it holds the
initial ensure, releases an empty result, then checks error and retry at both
widths. Pending/error states must not claim zero items.
Successful empty trees show the existing empty label in the reading pane.
Writable empty folders name the actual translated New action.

## Verification

Organisation owners and admins can read project-visible folders of the selected
team even without a project membership. The root, direct space read, paginated
space listing and search use the same live-role entitlement. This does not grant
write access, reveal private spaces or agent homes, or cross the selected team.
The `test:menu-loading` gate includes `project-documents-access.test.ts` and
`project-documents-access-db.test.ts`: a non-member manager opens a folder that
the root lists, list/search agree, and demotion or revoked proof removes access.
The PostgreSQL fixture also checks sibling-team/private exclusions and confirms
that reading creates no project membership.

Browser reload now restores narrow Documents navigation projections before live
root, space, project Docs, agent Docs, Latest and Shared reads finish. Canonical permissions,
memberships, versions and bodies remain live. Cached trees cannot enable write
actions. The shared-root summary patcher recognizes both the current
`summaries/shared` key and the existing full-list spelling, including saved trees.
Transient directory failures retry without another event. Reconnect/foreground
reconciliation keeps rows mounted, and native pull-to-refresh uses the selected
team's QueryClient rather than the outer session client.

Run `test:channel-doc-cache` and `test:ui:channel-doc-cache` through Turbo with
`--filter=@nessie/admin`, then local headless `test:e2e:channel-doc-cache` on this
worktree's ports. These admin tests use controlled HTTP/WebSocket data and need
no database. They prove restoration during held reads at 1280/390 px, mutation
snapshot safety, narrow refusal retirement, exact-read recovery, gap catch-up
and iOS/Android bridge touch refresh. They do not prove installed native binaries
or real API entitlement behavior. Matching screenshots and the exercised base
are recorded in [cache evidence](../evidence/channel-doc-cache/README.md).

Run the focused `test:menu-loading` Turbo task with `--filter=@nessie/knowledge`
and a migrated `DATABASE_URL`; the root and listing tests create isolated rows
and clean up their own organisation. The listing regression compares the old
provider/full-history path against the summary read over 28 pages, 197 versions
and 32 KiB ordinary bodies, checks exact entitled row IDs and safe published
captions, and records timings, SQL count and wire size. Query counts drain the
Prisma event stream through a marker query. The API gate includes
`knowledge-base-routes.test.ts`, which checks the space gate and typed summary
route without full-history calls. `knowledge-root-agent-repair.test.ts` verifies
the one-query completed path, exact selected-team/private-agent boundaries,
first-use interruption, successful retry, a one-agent budget after complete
markers are filtered, no restaging after completion, and the existing staged
update path for a pending zero-count cutover.

Both ordinary and shared-root summary responses use `parseOutput` from
`api/src/lib/api.ts`, preserving the strict summary DTO while classifying invalid
server output as an internal 500. The primitive matches canonical commit
`93a5c5b26`; its ordinary error retains the Zod cause for server diagnostics.
The route regression uses the real API error handler to distinguish invalid
provider output (500) from malformed caller query input (400).

UOA selected-team admission now requires the exact bound external team in a fresh
UOA roster, including locally flagged organisation-wide teams. Local role projections
and flags grant no content access. Typed organisation/identity recovery admission
cannot mint a product read receipt or a normal `me` response for a denied team.
The completed bounded repair and source-credential recovery contract are documented
in [selected-team admission](selected-team-admission.md), with focused and rendered
proof under `docs/evidence/2026-10-16-menu-loading/SELECTED-TEAM/`. The earlier
provisional exception and migration hold are superseded; broader identity debt
remains separate from this strict admission correction.

The project dashboard's bounded five-row `recent-pages` consumer is unchanged.
It still uses its full page/history access path and integrity contract; moving
its metadata authority read onto this projection is an adjacent follow-up with
no latency improvement claimed by this tranche.

Run local headless `node admin/e2e/document-menu-loading/run.mjs` with this
worktree's fixed `NESSIE_API_PORT` and `NESSIE_ADMIN_PORT` and
`NESSIE_DOCUMENT_MENU_ARTIFACTS_DIR` for durable output. The real app uses the
document-reader's deterministic HTTP fixture; PostgreSQL/disclosure claims come
from the separate service tests. Capture cold loading, settled Finder, opened
body, destination loading, Project Docs reload, error and retry at 1280 and
390 px. The existing document-reader and project-docs journeys cover further
navigation and creation regressions. Browser tests run locally, never in CI.

The document-reader fixture supplies an empty mandatory-app list, a chosen
user time zone for the selected team and an empty ticket group for each
known document. The reader checks those requests at both widths. The
project sidebar also reads an unlocked, empty DeepTest project list.
Only a GET without query parameters matches that fixture route. Unknown
documents, broader relationship queries and attempts to overwrite the
chosen time zone must still fail the unexpected-request check.

Return from the report to Laundry using its breadcrumb at 1280 px and
Back to folder at 390 px. The report row must be visible again. Neither
folder on the path may trigger a page body, presence or linked-ticket
request, even briefly while the address changes.

In the document-reader journey, tap citation 12 in the first paragraph at
390 px and click it at 1280 px. The phone’s Sources dialog and the desktop
sidebar must each show only the laundry guide, with the exact URL as both
the link name and destination. Check that the link is reachable within the
viewport without opening the external site. Close the sheet before checking
the last reference in the report.

The archive-documents journey opens a view-only ZIP from Shared with me
at both widths. The initial page lookup fails on desktop and returns no
saved version on the phone. Retry must fetch the file, the exact version
and draft revision, then the requested text entry. The owner’s folder
must remain unread. No extraction action or write is permitted.
