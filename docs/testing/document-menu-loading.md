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

The provisional UOA human request admission correction checks the session's selected team against the
fresh organisation proof before any route or `me` response runs. Ordinary teams
require their exact external team ID in live membership; stale team roles do
not grant entry. The existing selected-team admission policy preserves the
documented organisation-wide team rule and rejects missing, unbound,
system-managed, or wrong-organisation ordinary teams. Local authentication and
separate delegated/device credential admission are unchanged. The HTTP proof
test covers a successful UOA response with removed team membership, next-request
restoration, organisation-wide entry, and global revocation.

This correction is not accepted for release: the helper's organisation-wide
exception trusts a local flag plus organisation proof without confirming the
selected team's current UOA membership policy. The current provisioning path
does create a real UOA team and stores its external binding; older documentation
saying nothing is written to UOA is stale. Legacy unbound inventory is unknown.
Final delivery is blocked on the authority trace and a reviewed prerequisite plan;
no compatibility exemption or recovery bypass is approved. The ordinary bound
team guard remains provisional while that prerequisite is resolved.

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
