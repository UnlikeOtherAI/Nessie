# Documents menu loading

The existing Documents Finder and Project Docs share their provider and tree.
The Finder reads `GET /api/knowledge-base/spaces/:id/page-summaries`, parsed by
`KnowledgePageSummarySchema`, under `knowledgeKeys.pageSummaries(id)`. Its key
nests beneath the existing pages family, so saves, shares, moves and realtime
invalidations still reach the tree. Navigation prewarming uses the same read.
Full page/editor/history and worker listing receipts keep their existing APIs.

The native summary reader fetches no ordinary version bodies. It batch-loads
every historical version carrying basis or private-source metadata before admitting
unversioned page metadata. When a viewer may read only a published body, the
exact caption still comes from that published text: those exceptional bodies
are loaded in a batch, the existing projection removes private draft metadata,
and all bodies, storage refs and version comments are removed from the response.
Versions whose basis and private-source relations are both empty do not cross
the history-proof query boundary: the existing version predicate admits empty
basis for every non-denied viewer. Current/published metadata still uses its
existing projections, and every retained authority-carrying revision still runs
through that same canonical predicate. This is structural row pruning, not a
second permission rule. The ordinary scale matrix asserts zero returned history
rows and stable materialized rows/bytes from one to twenty unrestricted revisions;
database existence checks and required row-fact calculations remain separate work.
Reviewed project-body releases retain their live grant/source checks. Their
captions use the release proof's freshly validated subject,
avoiding a second copy of that published body in the ordinary caption batch.
The public worker/email prepared read still returns only the release receipt.
Latest uses the same batched authority read without duplicating its row enrichment.
Neither endpoint adds document bodies or identity data to browser persistence.
Shared-subtree summaries load only the root's id, space, project and lifecycle
facts before checking its existing share. A shared document root must not cause
a full-page body read merely to authorize the subtree. The legacy full-page
endpoint retains its existing provider read.
The shared-subtree read belongs to `services/knowledge-shared-subtree.ts`;
the share routes keep HTTP parsing and mutation orchestration. The page-read
route calls that same operation for legacy bodies and summaries.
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

Summary HTTP adapters validate the shared output contract with `parseOutput`;
an invalid server projection is a server failure, not a 400 input refusal.

Root reads batch-load existing project Documents spaces with membership facts.
Only missing folders use the existing advisory-locked ensure, so first-use and
concurrent reads still produce a reachable folder. My Documents keeps its
locked ensure. The bounded legacy agent-core repair uses the canonical agent
entitlement predicate in one id-only query for missing/incomplete migration
markers. A completed team never hydrates the agent catalogue, profiles, runs
or tool calls. Incomplete agents keep the same idempotent synchronous repair;
a storage failure remains incomplete and the next doorway retries it.

The project dashboard's bounded Recent Documents read also uses
`listPageSummaries` for the returned IDs, with published projection and row-fact
enrichment disabled. It requires complete retained-history authority for the
existing unversioned titles, exactly as Latest does; it does not substitute a
published caption into that list. The response and project access gate are
unchanged. Detail and per-page history reads no longer run to authorize those
five rows. Verify this follow-up through `test:document-directory-performance`
on the API and knowledge packages; its combined database/rendered acceptance
is recorded separately from the original menu tranche.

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

The PERF-04 follow-up adds four distinct database proofs. The ordinary scale
matrix covers 100 and 1,000 pages at one and twenty revisions; the literal
caption oracle covers retained historical basis, known and unknown source
authors, safe published captions and denied viewers; the release-cost fixture
counts exact published-body materialization and exercises revoked/changed grant
pins and lost publisher standing; the API shared-root fixture refuses full-page
hydration while checking historical-source denial and share revocation.
Their test files are `page-summaries-scale-db.test.ts`,
`page-summary-caption-db.test.ts`, `page-summary-releases-db.test.ts` and
`knowledge-shared-summaries-db.test.ts`. The scoped Turbo gate at `437ef16fc6`
passed 17 knowledge, 34 API and six worker tests on Maxis against the allocated
migrated database, with zero skips. Rendered and quiet-window latency acceptance
remain separate.
`recent-summary-authority-db.test.ts` separately exercises the project
dashboard's exact provider read chain with an older restricted revision under
an unrestricted latest revision, and counts its body-free history proof.

The instrumentation drains Prisma's query events and counts actual string body
values in returned Prisma results. Materialized result bytes mean JSON-encoded
Prisma values, not PostgreSQL protocol bytes or physical reads. Response bytes
include the established null body/reference/comment placeholders. Ordinary rows
must materialize zero version text. Required size/indexing queries may compute
`octet_length(body)` inside PostgreSQL; that is separate database work and must
not be described as zero body storage access. The orchestrator accepted the
published-only caption exception after the measured fidelity/cost comparison
and personal real-API browser review below. No caption is persisted as another authority.

The literal oracle records the frozen reference revision and expected outcomes
without invoking the candidate projection to decide those expectations. The
older diagnostic compares algorithms under the current authority functions;
it is not an execution of the entire historical product or an authenticated HTTP
baseline. N1 count diagnostics make no latency improvement claim.
The local standalone `release-cost.js` compares all-released one/four-page
fixtures at one revision, plus four pages with twenty restricted revisions.
Its baseline executes the provider, readable-page and published-release
projection algorithms directly from blob-pinned `95fa` Git source. Canonical
authority, mappers and enrichment imports remain current and are identified in
the provenance; this is not a whole historical module graph or HTTP baseline.
The comparison records actual materialized bodies/rows/bytes, query counts and
matching captions. It never substitutes ordinary-page query counts for release
cost. Run with the same private allocated database and absolute `--evidence`.

At `8390063ff6` on Maxis, this frozen-algorithm/current-authority comparison
preserved exact literal captions and ids. One released page at one revision
went from 39 to 34 SQL calls and four to one materialized bodies
(139,408 to 34,852 body bytes). Four pages at one revision went from 117 to 100
calls and sixteen to four bodies (557,632 to 139,408 bytes). Four pages at twenty
restricted revisions retained 117 versus 100 calls, while body materialization
fell from 92 to four rows (650,224 to 139,408 bytes). Candidate summary responses
contained no body text. The earlier same-path candidate measured two bodies per
exception; returning the already verified subject from the canonical proof
removed its extra read. The public receipt-only wrapper stayed unchanged.

The remaining local cost is twelve fixed queries plus twenty-two per released
page, versus fourteen fixed queries for the ordinary scale fixture. Current
grant/publisher/source facts are checked by their canonical owners. Reusing
their request-scoped facts would require a separate freshness design; this
change does not add one. For an all-released directory the bound is linear in
the qualifying page count, with one full published body per page. Hiding those
captions would change fidelity; storing another caption would introduce a new
durable projection and invalidation burden. The accepted exception preserves
the prior published caption using the same fresh proof, with no persisted copy.
This exception is limited to freshly verified published-only subjects; it does
not permit hydrating ordinary history or weakening current authority checks.

The ordinary 100/1,000-page by 1/20-revision matrix at `437ef16fc6` made fourteen
SQL calls and materialized zero body text in all four cells. One thousand pages
returned 2,500 Prisma result rows at both revision counts (1,392,401 versus
1,393,401 JSON bytes), replacing the earlier 3,500/22,500-row history projection.
Only history carrying basis or disclosure-source authority is materialized;
older restricted-history denial tests remain in the same gate. This does not
claim that PostgreSQL avoids inspecting historical rows or body storage.

The standalone `row-facts.js` compares the actual captured scalar-size query
against an evaluation-only selector at 1,000 pages with one/twenty revisions.
It records full warm `EXPLAIN (ANALYZE, BUFFERS)` plans and checks published,
NULL-body publication, no-version and foreign-pointer fallback behavior. Its
candidate chooses an own-page publication id before a newest-version id, then
computes `octet_length` only for that selected row. A missing publication row
cannot be persisted under the existing foreign key. This is a physical-work
proposal; no production rewrite is implied until reviewed.
At `8060ba55c6`, the actual warm scalar-size query returned 1,000 rows with
56 shared buffer hits at one revision and 533 at twenty. Its sort processed
1,000 versus 20,000 joined version rows. The proposed scalar subqueries returned
identical values but used 9,056 and 6,533 hits, so that rewrite was rejected.
The canonical batch scan remains. This measured residual database work is
explicitly deferred; application text materialization stays zero. The warm
plans do not prove zero TOAST/disk work or a latency regression. The existing
foreign key prevents a persisted missing publication row; NULL and foreign
pointer fallback cases passed against real PostgreSQL.

The local-only `admin/e2e/interface-performance/scenarios/perf-04/latest-indexes.js`
investigation uses the allocated `nessie_interface_perf_20261016_04` database.
Run it with `node --import tsx` and an absolute `--evidence` directory after the
Maxis build/database slot is granted. It seeds 10,000 target-organisation pages
across twenty projects and 40,000 pages in four independent organisations. It
captures the canonical global, project and sparse-access SQL and its bound
`EXPLAIN (ANALYZE, BUFFERS)` plans under the existing indexes and temporary full
and partial organisation/recency indexes. It verifies identical ordered ids and
records required body-size query plans, index storage, observed concurrent-build
locks and rolled-back update WAL/buffer work. Temporary indexes and fixture rows
are scoped to this evaluation and cleaned by their owner. N1 physical-work
evidence cannot establish a latency gain; any timing acceptance needs the common
separate quiet sampling window. A production index or migration requires the
orchestrator's review of the measurements first.
Read comparisons run existing/full/existing/partial/existing before any update
probe changes the heap. Separate build-cost probes hold a real old snapshot,
observe the concurrent build's table lock, complete one owned-row write while
that barrier remains held, then release it. Sequential rolled-back updates still
leave physical work behind: their WAL numbers are descriptive, not isolated
causal write-cost deltas between indexes.
The driver refuses a pre-existing candidate index, bounds lock/statement waits,
and owns cleanup before starting each concurrent build so a failed build's
invalid index is also removed. Fixture cleanup is registered before seeding;
organisation identifiers are owned before their create writes. Cleanup clears
only that organisation's project/team links and deletes it in one transaction,
avoiding the owning-team restriction on the project/team cascade. The recent,
release and shared-root database fixtures use the same scoped teardown order
and attempt disconnection even if cleanup fails. Each owned organisation in the
index fixture is attempted even if another deletion fails. Index,
fixture and client cleanup run independently. The driver preserves the primary
operation error, records structured secondary/cleanup failures and remaining
owned identifiers, and attempts evidence persistence after disconnection. It
does not persist raw driver messages or stacks. A persistence failure is also
reported on stderr without replacing the original fault.
Failure-path execution uses a
real separate PostgreSQL transaction holding an old snapshot to force bounded
concurrent-index lock failure; keep the snapshot held through the failed index
cleanup attempt. Verify that fixture cleanup, evidence persistence and every
disconnect still complete, then release that evaluation-owned blocker and remove
only the reported remaining evaluation index. This exercises the actual driver
and PostgreSQL failure paths, not a copied cleanup algorithm. Record the primary
SQL error code, cleanup outcomes and absence of the owned fixture rows; it is
failure-recovery evidence, not a latency sample.
The standalone `latest-index-failure.js` drives this exact blocked-build/drop
case against the real investigator. It checks the primary PostgreSQL error,
the independent failed index drop, completed fixture/disconnect outcomes, no
remaining driver connections and absence of the exact owned organisations.
It then releases its own snapshot and removes only the reported owned index.
At `8390063ff6`, this probe passed on Maxis: the primary concurrent build and
its independent cleanup drop both returned PostgreSQL `55P03`, while fixture
cleanup and all three disconnects completed. The observer confirmed zero driver
connections and zero of the five exact owned organisations after cleanup. The
probe then released its own snapshot and removed the reported residual index.
The standalone `latest-fixture-faults.js` driver also interrupts the actual seed
after a committed organisation insert and after its twenty project/team links.
It uses Prisma's extension to reject the response after the real write, then
calls the actual fixture cleanup and verifies only those owned rows are gone.
Run it with the same private database and absolute `--evidence` arguments.

The controlled index read sequence at `660a337abe` preserved the same fifty
ordered rows in every case. All three existing-index controls used 311 shared
buffer hits for the global page query and 313 for sparse project access; the
partial candidate used 127 and 90. Project-only work stayed at 304. These are
root plan totals, not endpoint totals; body-size enrichment remained separate.
The partial index occupied 2,441,216 bytes versus 2,973,696 for the full candidate
on the 50,000-page fixture. Both separate held-snapshot probes observed the
concurrent build's granted table lock and a successful one-row write. Sequential
rolled-back thousand-row update WAL was descriptive because physical states
changed; it does not isolate a causal write-cost delta.

The orchestrator admitted the additive `knowledge_pages_active_updated_idx`
implementation after those work/storage measurements and the cleanup-failure
proof. Migration `20261016180000_knowledge_pages_active_updated_index` contains
one `CREATE INDEX CONCURRENTLY`, with the exact active/nonfolder predicate from
Latest. Its organisation/recency prefix serves global and sparse access; the
existing project-leading index remains. Active edits update this index and
archive/delete/folder predicate crossings change membership, across all tenants.
Prisma's schema records it as a SQL-only partial index, not an inaccurate full
index declaration. The standalone `latest-migration.js` upgrades only the
allocated database, checks the deployed valid/ready definition, ordered results
and all three predicate crossings.
At `8060ba55c6`, dedicated-database `migrate deploy` and this verifier passed:
the permanent index was valid/ready with the exact definition, fifty ordered ids
matched before/after, and archive/delete/folder transitions excluded and restored
the owned row. Fixtures and clients were cleaned. This verifies an upgrade from
the immediately prior schema; it does not replace CI's supported-window restore
smoke.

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

The project dashboard's bounded five-row `recent-pages` follow-up uses the
same metadata authority projection. Its endpoint and response stay unchanged;
the focused `test:document-directory-performance` gate proves that refused
history cannot supply a title and that no detail/history reads authorize the
rows. Real database and rendered evidence must be recorded before acceptance;
the route's fake-provider regression alone does not establish either result.

Provider directory inputs belong to `listing-inputs.ts`, alongside the existing
space, page and recent-list inputs. The public provider contract never imports
a native implementation module; native and external adapters implement the same
types. This boundary changes no runtime read or authorization rule.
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
Scoped predecessor acceptance does not establish the final combined performance
run or release CI.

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

The standalone PERF04 `browser.js` instead uses real authenticated API reads and
an isolated local-install fixture, with no HTTP interception. Export the fixed
6014/6015 ports and private allocated database URL; run it through `node --import
tsx` with an absolute durable `--evidence`. Build a missing `@nessie/client-core`
runtime export through `pnpm exec turbo run build --filter=@nessie/client-core
--concurrency=1` first; an API-only dependency build does not include this browser
prerequisite. No admin production bundle is needed. It provisions the canonical project
Documents space and policies, checks ordinary/source-entitled/released captions,
older-history denial, exact private-document sharing and independent-team
negative responses, then drives the shared Finder, document reader, Project
Docs reload and dashboard Recent doorway as member/admin at desktop/phone widths.
The member phone owning interactions use 4x CPU throttling, 80 ms latency and
200 kB/s download after unthrottled source boot. Its
`--manual-review` option retains its exact servers and owned fixture until the
reviewer's nonsecret `review-complete` marker is written. The manifest contains
only scope ids and URLs; bearer material stays in memory. Root personal review
and screenshot inspection remain separate from worker automation.

The real journey passed all four cells on Maxis at clean `79b08b791c`, with zero
page errors or document overflow. Its real HTTP assertions preserved the
reviewed published caption and null text fields, excluded older restricted
history, admitted only the exact private shared document, and returned 404 for
another team's space/project to both member and administrator. The retained
manual-review fixture belongs to that revision. Initial failures are preserved:
the first fixture expected 403 instead of the canonical foreign-team 404, and
the second source browser lacked the unbuilt client-core runtime export. Both
attempts cleaned their owned fixture, servers and database client. Only the
assertion and local browser prerequisite changed; product authorization did not.
Subsequent harness capture improvements scroll the published-caption and Recent
rows into view before screenshots; they do not change the exercised flow.
The initial retained report's aggregate request totals include thousands of
Vite modules fetched across full navigations and reloads. They are source-loop
reachability context, not an API call budget or production transfer comparison.
Subsequent harness output separately retains the shared ledger's safe API/stream
records; credentials, request bodies and response contents are never persisted.

Root separately drove the retained real-API fixture through
`scenarios/perf-04/root-review.js` at driver `a2d7e09815`, served source
`79b08b791c0518899289ca8cc81795acf0b17f63` and tree
`55f35fc50af10d4a94f8c85be0a254b88a0c8168`. All four member/admin ×
1280/390 cells passed, and root opened and inspected all 24 original PNGs.
Latest, the scrolled released caption, Finder reader, project Docs deep reload,
and Recent's doorway use the existing surfaces. Each reader assertion waits
for its real paragraph, not only its heading; captures wait for the existing
navigation stack to settle and assert no document overflow. Earlier root r1
captures that still showed a loading body remain retained as weaker evidence.
The [root review inventory](../evidence/2026-10-16-interface-performance/root-document-review.json)
records source/driver pins, screenshot hashes, exact HTTP facts and zero page
errors. Representative originals are retained beside it. This is rendered and
HTTP correctness acceptance with local session bootstrap, not a signed external
UOA rejection test, cold production bundle test or elapsed-time improvement.

Post-migration verification at `f06a430a81` passed the same uncached 57 tests
across API/knowledge/worker, plus all 36 normal API/knowledge Turbo lint tasks.
Normal owner typechecks passed all 36 tasks at `660a337abe`; later owned server
product edits were only the additive SQL index and its Prisma comment. Migration lint retained
618 existing immutable migrations and admitted one new migration without warnings.
No N1 duration in those logs is a latency acceptance result. If a latency
comparison is required, reserve a separate quiet host/database window, record
load and exact baseline/candidate graph provenance, run five warm-ups followed
by thirty alternating pairs on the same unchanged fixture/cache profile, and
report median/p95 with counts. Extend to 100 pairs for a threshold-sensitive
tail. That timing window and the external UOA predecessor remain open; these
structural/rendered proofs do not close them.
