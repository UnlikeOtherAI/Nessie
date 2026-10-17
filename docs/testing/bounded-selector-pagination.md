# Bounded selector and continuation verification

The owning surfaces are Designer's Test run, a channel's Automations tab and
Details section, Saved Replies and its composer picker/save-draft dialog, and Automations' Batch
jobs list. They reuse the existing pagination framework and doorways.

The installation runtime schema lives in `packages/schemas/src/workflow-installation.ts`
and is exported through the existing package root. API contracts re-export it;
client-core derives its plain wire type. Display names are optional for older
responses and read live from the owning template on new installation pages.
No display-name copy is persisted. Template deletion retains its existing
cascade behavior. The changed installation-list read validates output through
`parseOutput`; a malformed server summary is a server fault, not an input 400.

The native page-list provider returns a complete, unpaged document tree. Both
normal HTTP list forms now make that existing contract explicit with
`hasMore: false` and null cursors. They do not apply the importer's requested
limit or introduce document-tree paging. Full-list version bodies remain null;
the summary form retains its metadata-only projection. A shared subtree cut at
its existing cap still reports `hasMore: true` without a cursor, so a whole-set
import refuses it. Older clients can continue ignoring the additive metadata.

Saved Reply import first validates the export and complete accessible inventory,
then reads owning detail only for matching selected source IDs. Duplicate IDs,
archived records, refused/moved/inconsistent details and local body/title edits
refuse before any write, including an earlier new source in the same export.
Unchanged published records remain unchanged. Source changes update drafts only;
changed published records and ambiguous title changes require review in Docs.
Existing labels, other metadata and the publication pointer are retained. Import
receipts compare scalar fields independent of JSONB object-key order. Draft
updates use the owning revision in `If-Match`. Preflight prevents writes for
conflicts it discovers; it does not make several client writes transactional
against a concurrent failure during the subsequent commit phase.

The Saved Replies page keeps explicit selection in `reply-space`, scoped by the
existing `reply-spaces-scope`. Creating a space resets that list's existing URL
cursor/trail and selects the returned ID in one URL update. An explicit choice
missing from a settled page uses the existing entitled space detail/key, with
selected-team and deleted-record checks. It never falls back to a different
space while that choice is pending or refused. An off-page selection retains its
name in a hidden selected option; the paged inventory and footer count stay intact.
Back and reload restore both selection and pagination; no second entity cache
or selection state is introduced.

The native HTTP metadata mismatch and late-page creation fallback were
integration regressions. The null-body reimport failure predated the pagination
change; selected-detail preflight fixes it in the same owning operation.

The focused files are:

- `admin/test/pagination-continuation.test.ts`: complete workflow/category
  inventories, template-filtered Designer lookup beyond 100, missing metadata
  and cyclic tokens, and empty continuing pages. The real client also rejects
  malformed installation items with the canonical shared array schema before
  the caller can infer that an installation is missing.
  Lookup failures use the existing translated action-error toast because the
  shared screen header intentionally hides its eyebrow status. Mutation errors
  continue through their existing MutationCache toast owner.
- `admin/test/comms-saved-replies-import.test.ts`: import reconciliation and
  zero writes after incomplete existing-inventory reads, selected-detail/body
  conflicts, duplicate sources, JSONB receipt ordering and draft revision guards.
- `api/test/saved-replies-native-import-db.test.ts`: actual loopback HTTP,
  canonical native provider, real client and PostgreSQL. Empty first import,
  null-body inventory, unchanged reimport, exactly one draft update, unrelated
  detail omission, a selected record moved to another team, and local-edit
  refusal are checked before an earlier new source writes. The local actor is
  supplied at route admission; this is not JWT/live UOA application proof.
- `admin/test/saved-reply-selection-ui.test.tsx`: local mounted QueryClient and
  real loopback client. Page-two creation among 237 spaces, first-page reset,
  next-reply target, Back/reload, one explicit off-page detail read, foreign
  detail refusal and retirement of a create callback are covered.
- `packages/schemas/src/__tests__/workflow-installation.test.ts`: old response
  compatibility, current labels, status vocabulary and concurrency defaults.
- `api/test/pagination-selector-performance.test.ts`: real PostgreSQL and
  Fastify resource-route reads over 137 installations, selected-team/member
  refusals, correct live names, bounded database take, ties, reverse reads and
  deleted cursor boundaries. Its actor is supplied at route admission; it is
  not a signed authentication or live UOA proof.
- `api/test/workflow-installation-summary-db.test.ts`: 25 displayed
  installations with 1,000-row histories, tied newest keys and a never-run
  installation. It compares the explicit former 25-history-read pattern with
  one status/time-only summary statement, captures an actual PostgreSQL plan
  and checks the limit executes inside each lateral lookup without scanning
  the full histories. It also checks member/admin, two teams, private channels,
  channelless installations, nonhuman omission, status changes and newer-run
  insertion/deletion. Exact-ID selection also checks an installation beyond
  its template's first page, the owning-template intersection, missing/invalid
  IDs, revoked channel membership and selected-team refusals before count/page.
  Deliberately conflicting service authority fragments must also intersect,
  rather than overwrite, organisation, primary-key, template and channel filters.
  A foreign installing team with a visible selected-team channel must be absent
  from the list/summary, canonical history route and global run feed, for
  member/admin. The feed must still include an admitted matching run and count.
  Actor admission is supplied here, not signed or live UOA.
- `packages/team-admin/test/task-set-pagination.test.ts`: real PostgreSQL,
  live local membership/source disclosure, empty candidate continuation and
  matching status traversal without an unfiltered total.
- `api/test/knowledge-space-list-query.test.ts`: the spaces-specific query
  schema, explicit true/false flag, unchanged cursor/direction/personal/project
  inputs and the existing 200-row limit; query IDs grant no authority.
- `api/test/knowledge-spaces-uoa-admission-db.test.ts`: the actual spaces HTTP
  route, session verifier, signed mocked UOA transport, canonical admission and
  native PostgreSQL provider. Member/admin, two teams, 237 owned spaces, tied
  boundaries, both directions, caps, removal/restoration and an unbound selected
  team are covered. Local/token owner roles cannot replace the fresh UOA role.
  Retirement must refuse before provider/resource SQL, and every request must
  share one fresh `/org/me` response. A marker receipt drains Prisma query
  events around the refusal. The real registered-session revocation checker is
  used, including its explicit local invalidation; the rate limiter is stubbed.
  The initial actual-route regression observed three upstream reads for one
  admitted request. The finite spaces GET opts into the existing request-local
  admission receipt so that admission and its viewer share one proof; the next
  request still obtains a fresh proof. No route-wide or lifetime cache is added.
  This is a mock upstream and route injection, not live UOA or a transport/rate
  limiting evaluation of the full deployed application.
- `packages/knowledge/test/provider-spaces.test.ts`: the same ownership
  intersection in both SQL inputs, existing internal scope composition and a
  no-team refusal predicate, including system/bypass viewers.
- `packages/knowledge/test/team-owned-spaces-db.test.ts`: real PostgreSQL
  over 237 team-owned readable spaces plus mixed project/agent/personal
  ownership, private/foreign grants, deleted and misfiled rows. Member/admin/
  owner viewers, exact counts, tied keys, both directions, explicit project
  narrowing, the provider cap and grant revocation are covered. Viewer
  admission is supplied; this does not prove signed HTTP or live UOA admission.
- `admin/test/pagination-list-ui.test.tsx`: local-only mounted hook/footer
  behavior, page-local labels, server Previous, Back, remount, page-size reset,
  deleted boundaries and a retired team's late response. The owning template
  reaches installation 137, retains its admitted count/selection on reload and
  falls back to a page-local label when the server omits the total. Two mounted
  hooks with reordered equivalent filters use one real loopback HTTP request.
- `admin/test/workflow-summary-ui.test.tsx`: local-only mounted mutation and
  observed run-status invalidation. Real QueryClient observers keep two list
  queries, owning/unrelated histories, an unrelated trigger read and selected
  record active. A status transition refetches only lists; Run now additionally
  refetches its exact history once; lifecycle invalidation still reaches the
  selected record. These are controlled cache-read counts, not HTTP timings.
- `admin/test/workflow-column-owner-ui.test.tsx`: a delayed first page resolves
  installation 137 inside its visible owning layer while the covered parent
  remains a passive canonical observer. The template's visible owner fetches
  Next once and updates that same canonical page, without a second parent fetch.
  The installation owner also reads its bounded template page and the explicit
  missing-page template only for an administrator. A delayed catalogue cannot
  disable that dependency. Listed templates need no extra exact read; members
  read neither template endpoint. A refusal retains canonical Retry, and a
  mismatched template ID cannot supply metadata or enable dependent history.
- `admin/test/workflow-summary-freshness-ui.test.tsx`: a separate local UI
  process loads the actual query observer after browser globals. One current
  bounded page refreshes at 1,500 ms only for pending/running summaries, pauses
  while covered, refreshes once on reveal and stops for terminal, error, empty,
  unknown and never-run responses. A retired owner's late response is refused.
- `admin/test/query-key-invariants.test.ts`: the installation list prefix nests
  inside the existing family but does not include history, trigger or selected
  record keys. It remains a render-free unit check.

Run non-rendering files through the parent's `test:pagination-performance`
Turbo task with only the affected package filters and the allocated
`DATABASE_URL` exported. The UI files run through the existing local-only
`admin/scripts/run-tests.mjs ui` runner, outside CI. Browser scenarios live in
`admin/e2e/interface-performance/scenarios/perf-09/`; use the shared harness
and record the product and evaluator revisions separately.
The added `saved-reply-writes.mjs` case covers late-page creation, the next
published reply, Back/reload and import/reimport/update/local-conflict behavior
at both widths. It uses accurately body-free complete-inventory mock HTTP;
the separate PostgreSQL test owns the actual native-route contract proof.

The import/selection follow-up passed its normal five-owner pagination gate on
Maxis at `554dca7a6b3c4bd6faa166ecab5f7f090d4cdcb8`: 93/93 tests, zero
failures, cancellations or skips (API 35, admin 38, Knowledge 15, schemas 4 and
team-admin 1; 42/42 Turbo tasks, 37 cached). The preceding run at
`d0d3aa8cc277e61c3229f2c88ecfa5924fcd58c3` passed 92/93; its final foreign-space
assertion incorrectly expected an access-denied message instead of the canonical
404. The correction asserts the actual `ApiClientError`, status and domain code;
it changes no product authority or zero-write expectations. Retain that RED.

At the same `d0d3aa8cc2` product input, the normal local-only UI task passed
21/21 cases with zero failures, cancellations or skips: the existing 17 cases,
the foreground singleton and the three selection cases in a third fresh runner
process (10/10 tasks, nine cached). Its raw log retains six React `act` warnings.
The six-owner lint/typecheck chain passed 80/80 tasks, 76 cached, and translation
lint passed all seven locales. These successful gates were not replayed for the
subsequent test-assertion-only change. All runs used the new exclusive
`nessie_interface_perf_20261017_09_validation` database with `DATABASE_URL`
exported, normal Turbo prerequisites and one bounded compiler at a time.

The native import test exercises loopback HTTP, the public client, native
provider and real PostgreSQL. It supplies an unbound local actor at route
admission; it does not prove JWT, live UOA or the full application bootstrap.
Unchanged reimport reads only the two matching details and makes zero writes;
one source change patches one draft with `If-Match`. Unrelated bodies are never
read, and local-edit/foreign-detail refusals cause zero import writes, including
when a new source precedes the conflict. The body-null reimport and JSONB receipt
ordering repairs address pre-existing importer flaws; the native completion
metadata and late-page selection repairs address integration defects.

The strict production 26-cell matrix plus the two new desktop/phone write
journeys (28 cells), root inspection and final integration acceptance remain
open. No new server or browser was started in this validation tranche. The
retained development abort diagnosis is not production acceptance. Exact pins,
raw-log hashes and failure lineage are recorded in
`docs/evidence/2026-10-16-interface-performance/pagination-saved-replies-validation.json`.

The `initial-load.mjs` scenarios run unchanged against the frozen baseline and
candidate to record first-render requests, requested limits, bytes and mounted
rows/options. They inherit the common 5-warmup/30-sample protocol. The separate
`selectors.mjs`, `designer.mjs` and `task-sets.mjs` journeys are deterministic
one-sample acceptance cases, not latency evidence. The save-draft case keeps
Next reachable through a valid empty continuing page, then read-only pages, and reaches the only writable space at
237. Existing translated labels and the existing mutation are preserved.
The save-draft journey uses the existing generated FormField association and
includes its required marker in the accessible title-field name.

`automation-controls.mjs` adds member/admin Run now, pause/resume and Open
journeys on desktop and phone through the shared harness. Initial render and
page traversal require zero per-row run-history requests. Unknown, never-run
and projected status/time states remain distinct. Open targets template 137,
which is absent from the first catalogue page, and reaches its installation's
owning history. Only an admin reads the single missing template record; members
use the installation's canonical display name. A second fixture gives one
template 137 installations and opens installation 137 with one exact, template-
bound `limit=1` read rather than a drain. Both selections survive a reload,
and neither changes the displayed list page or its count.
The template's owning installation footer must also reach all 137 siblings,
show the admitted total rather than the first-page size, preserve an explicit
installation selection, and keep the last page on reload.
The existing list `scope` binds that cursor to its selected template; switching
templates cannot carry the previous template's boundary into the next list.

The API summary test records route/service counts, payload bytes and a real SQL
plan; its explicit former-reader loop is not a browser latency comparison.
The common initial-load browser control records the exact product revision,
visible count and history request count on each side. The original frozen
baseline may mount 100 rows; use the pre-summary paged revision separately when
claiming the specific 25-row fan-out reduction. Never label mock response timing
as a database saving. No new index is admitted without the scheduled plan result.

Two explicit standalone drivers are intentionally `.js`, so scenario discovery
cannot load their Node/backend dependencies. With the allocated database URL
privately exported, run these from the admin directory after the relevant
Turbo prerequisites on the scheduled host:

```powershell
node --import tsx e2e/interface-performance/scenarios/perf-09/contact-depth.js --evidence C:/Users/ondre/Projects/Nessie-evidence/performance-20261016/PERF-09/contacts
node --import tsx e2e/interface-performance/scenarios/perf-09/query-key-order.js --evidence C:/Users/ondre/Projects/Nessie-evidence/performance-20261016/PERF-09/query-keys
```

The Contacts driver reads the current `people` view in a team with no CRM
authority, so it exercises the local contact fallback. It seeds 1,000/10,000
contacts with two identities
each, tied newest timestamps/names and stable IDs. It alternates shallow/deep
reads for both existing sorts, records aggregate selector plans with buffers,
and writes from a second database client between pages to expose duplicate or
skipped IDs. No human identity/profile is created. The query-key experiment
uses the actual page-key factory and React Query, recording current serialized
filter permutations and a sorted control; it does not claim those permutations
occur at a particular frequency in current screens. Neither driver adopts a
cursor migration or canonicalization automatically.
The driver saves raw proof before deleting its completed synthetic owner by
its allocated IDs. Cleanup verifies anchor ownership and refuses pending or
processing fixture work. Do not run this cleanup during that owner's startup
reconciliation; the queue guard does not identify an in-progress bootstrap pass.
`api/test/contact-depth-fixture-cleanup-db.test.ts` checks real PostgreSQL
cascades, idempotence, mismatched anchors, live-work refusal and an unrelated
owner's retained contact/identity and project/team rows.

At `2cf50c0e7` on Maxis, the Contacts driver completed 30 samples per
scale/sort/depth after five warmups. Both depths aggregate all 1,000/10,000
contacts and 2,000/20,000 identities. The deep final sort emits 1,000/10,000
rows rather than 25; at 10,000 its quicksort uses 1,088 KiB rather than the
shallow top-N sort's 26/27 KiB, without temporary spill. The underlying
10,000-row plans have the same 625/671 shared-buffer hits for last-seen/name
respectively. Stable ID ties pass. Inserting before the boundary duplicates
one row, and deleting before it skips one row, for each sort. These concurrent
mutation limits are retained and recorded in `contacts/contact-depth.json`.
No latency is accepted during the overlapping PERF08 job. The measured
disposition is to retain Contacts' existing offset cursor: changing it alone
does not remove the full aggregate/count work, while nullable aggregate sorts,
old cursor compatibility and Previous would require a larger redesign.
The current-main repeat at `b54f0e6e16` explicitly uses the `people` view and asserts
zero CRM authorities. It completed the same 240 samples and eight plans:
10,000-row shallow/deep selectors both record 583 shared-buffer hits, while
the deep sort still emits 10,000 rows using 1,088 KiB versus 25 rows and
26/27 KiB for shallow top-N. The preceding 20,000-identity name aggregate uses
2,911 KiB. Recorded service SQL counts are 34–37; each sort again duplicates
one row after insertion and skips one after deletion. These structural results
retain the same migration deferral; overlapping work excludes latency adoption.

The original query-key experiment at that same revision records two reads and
two cache entries for a constructed filter permutation, against one sorted
control read (`query-keys/query-key-order.json`, n=1). This is not a claim about
the frequency of such permutations in product screens. The admitted small fix
uses existing TanStack `hashKey([params]).slice(1, -1)` within `usePagedList`; the
outer array wrapper is removed to preserve the existing object-JSON key segment
and accepted persisted directory key. The existing read-cache policy is unchanged. It changes
neither the request URL nor the key factory or cursor protocols. Array order,
undefined/absent properties and JSON Date semantics retain the existing hash
behavior. The mounted HTTP regression records the actual hook's two-to-one
request reduction. The standalone driver retains the former serialization as
an explicit control and records the candidate separately.

On a phone the existing automation row puts its actions beneath the name and
status, keeping Open within the viewport. The browser journey checks that
doorway as well as the pager's position in both the tab and Details homes.
Details uses its existing surface-registry `fillsViewport` declaration for
the conversation and thread routes. The shared shell bounds its existing inner
body/footer; no separate phone navigation or scroll mechanism is introduced.
Template and installation columns own their dependent reads inside the existing
NestedStage layer. An explicit installation URL composes its loading stage
immediately; a slower prerequisite page cannot cover and disable the lookup
that opens it. Parent observers used to compose deeper columns are explicitly
disabled for fetching and observe the same canonical query keys. No separate
cache or activity override is introduced. The controlled same-template journey
delays its prerequisite page by 150 ms to reproduce this ordering deterministically.
Administrator journeys also delay the template catalogue by 250 ms while
retaining zero first-page and one missing-page exact-template read.
An existing exact-read error remains closed even if the current page contains
the row. The existing QueryState Retry performs that canonical exact read and
recovers when access returns; no timestamp arbitration or second freshness
policy chooses between the two results. Both a genuinely fresh successful page
after an older refusal and an older cached page before a newer 403 are covered.
The same visible installation column owns the administrator's template metadata:
one canonical bounded catalogue page, then one exact lookup only when its
explicit template is absent. Its body waits for that admitted metadata. Members
continue to use the installation's live display label without either template
read. The parent's template observers are passive while that installation is
selected; they reuse the same query keys for column composition.

F36 retains the intentional protocols. Conversation history continues through
the existing infinite readers (`admin/src/facades/comms/hooks.ts`), preserving
its scroll/older-message behavior. CRM-backed People and lifecycle contacts pass
the provider's opaque cursor through `listPeople` and `listLifecycleContacts` in
`api/src/services/comms/contacts/list.ts`; local offsets do not replace it.
Collection changes/deltas are synchronization checkpoints with their owning
revision, deletion and reset contracts, rather than user-visible page positions.
The strict continuation validator is limited to the explicitly named whole-set
inventory readers above. It is not applied to history or delta protocols.

For this run the dedicated database is `nessie_interface_perf_20261016_09`,
API/admin ports are 6044/6045, and durable evidence belongs under
`C:/Users/ondre/Projects/Nessie-evidence/performance-20261016/PERF-09/` on the
named execution host. Check resource availability before starting servers or
heavy commands. Never migrate the shared development database.

At `894370b062454a3022a4f8587b3fd9fe3bb551e9` on Maxis, the normal five-owner
pagination gate passed 88 tests with zero skips: API 34, admin 34, Knowledge 15,
schemas 4 and team-admin 1 (42/42 Turbo tasks, 37 cached). The normal six-owner
lint/typecheck chain passed 80/80 tasks, 76 cached. Translation lint passed all
seven locales. The existing local-only UI Turbo task passed 17 existing cases
plus the separate foreground-interval singleton: 18/18, zero skips, 10/10 tasks,
nine cached. Its raw log retains two React `act` warnings without test failure.
The exact signed spaces route passed on the accepted selected-team admission
predecessor, including the real registered-session revocation checker and
drained resource-query receipts. This proves the mocked upstream contract and
real PostgreSQL route; it does not prove live UOA or rate limiting.
The latest-run SQL projection uses one statement and 25 lateral `LIMIT 1` lookups against
the existing installation/time index, with deterministic ID ties and no spill.
The plan's rounded per-loop row average multiplied by 25 is 75, not an exact
tuple count. This run's explicit former-reader reproduction returned 600 history
rows and 3,120,742 bytes through 25 HTTP reads and 126 SQL statements; another
run recorded 125 SQL statements. Those former route totals include authority
checks, while the current single statement measures only the latest-run
projection, not the whole installation-list endpoint. This is not a whole-
endpoint 125-to-one SQL comparison. These are structural observations, not
latency results. No additional index was needed for the measured projection.

The mounted suite includes one real HTTP read for reordered filters and no
unrelated history/trigger refresh. The earlier nine-case result at `6504ad0a62`
remains recorded at its own source pin.
The standalone final hash experiment at that revision recorded former/current/
control reads of 2/1/1 and retained the existing empty-directory key format.
Full desktop/phone captures contain 26 controlled cells. Retain failed attempts
beside the final report, with each report's source revision and host; a green
mounted or SQL test does not replace those rendered doorways. The existing
five-minute/no-window-focus query policy is retained. The visible channel page
uses the existing 1,500 ms active-run cadence only while its projected page
contains pending or running work. Terminal, unknown, never-run, empty and error
pages do not poll; existing layer and foreground guards remain in force.
It refetches one bounded page, without run-history readers or a new stream.
Controlled browser cases hold the immediate mutation response at Pending,
then observe Running and Completed on the same tab and verify polling stops.
Controlled HTTP fixtures prove request budgets/rendering, not backend latency
or SQL work. Record conditional decisions from measurements; do not replace
other cursor families for uniformity.
The 26-cell capture at `0bef5974de` passed 23 cells. The failed phone deep
installation exposed the covered-parent dependency above; the other two
failures came from counting the existing disabled empty placeholder as a space.
The corrected oracle checks native disabled options rather than Playwright's
option `isDisabled()` result. Preserve those attempts alongside final capture,
root personal review and combined integration verification.

The immutable development capture at `894370b062` passed 20/26 cells. All eight
member/admin automation journeys passed, including Pending → Running → Completed
on the same mounted tab, terminal polling stops, zero per-row history reads,
the delayed phone catalogue and exact template/installation 137 doorways.
Designer passed with visible translated lookup-error toasts and zero duplicate
installation writes for both malformed fields. The six strict initial-count
failures are Saved Replies and channel Automations' tab/Details homes, each on
desktop and phone: two started GETs versus the unchanged budget of one.

The read-only causal trace records native fetch starts/responses/aborts,
Playwright request identities, unchanged query hashes/filters/cursors and query
observer activity. Development StrictMode removes the final observer, aborts
the first GET and re-adds the same observer/key: two attempts, one completion,
one abort. Replacing only the served StrictMode wrapper with Fragment for a
diagnostic control gives one attempt, one completion and zero aborts for both
Saved Replies and Automations. The earlier provider cleanup occurs before this
read; the measured abort coincides with the final query observer's removal.
This control is not a production bundle or acceptance run. Keep F38 cancellation
unchanged, preserve the development RED and require the normal production bundle
to pass the same strict six budgets and complete 26-cell matrix. Do not add an
abort delay, cache lease or alternate observer to hide development replay.

Raw evidence is inventoried in
`docs/evidence/2026-10-16-interface-performance/pagination-runtime-inventory.json`.
At 23:10:02 UTC on 2026-10-16, the original API startup begun at 22:18:50 UTC
was still alive without a 6044 listener. Its allocated Contacts fixture had
20,000 folded identities/projections, 4,032 suggestions and 20,000 dead embedding
jobs. The measured suggestion count had advanced from 2,550 at 22:52:17 UTC.
That observation remains a historical startup receipt. At 00:36:22 UTC on
2026-10-17 the same API PID 932, with its original 22:18:50 UTC start, answered
`/api/health` with 200. The original `b54f0e6e16` source awaits `runReconcile`,
then `startWorker`, before `app.listen`; its owning launch explicitly selected
local mode and DB09. Together these establish natural bootstrap completion.
They establish no completion timestamp, duration, stdout receipt or current-source
startup measurement. No fixture or job was deleted. Automatic approval review
blocked the proposed console interrupt before any signal ran; the original
services, worktree and DB09 remain untouched. Vite 6045 retains the old
`894370b062` pin. Verification moved to the separate validation worktree and
database rather than mutating those dependencies. Production capture, root
personal review and final combined integration acceptance remain open.

The server flag is derived from the admitted selected team and applied before
both count and page selection, together with the existing readability
predicate. It accepts no arbitrary team ID and preserves the provider's
200-row maximum. A missing selected viewer team adds an impossible predicate,
even for a bypass viewer. Ordinary discovery is unchanged when the flag is
absent or false. Project, personal and internal agent scope filters remain
intersections; the flag does not become a visibility grant.

The exact route's signed mocked-UOA proof uses the reviewed central selected-team
admission predecessor: one fresh `/org/me` read per request, member/admin roles,
two selected teams, removal/restoration, and no-team controls. A provider-only
supplied-viewer fixture cannot close those criteria.
