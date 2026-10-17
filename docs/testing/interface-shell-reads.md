# Compact shell reads (PERF-02)

The owning surfaces remain the existing bell/Alerts list, News, Agents and
Apps. Their current navigation entries are the doorways. No new product screen,
client provider, cache, navigation or pagination framework is introduced.

The root configuration and incremental-message review drivers honor the shared
`NAV_E2E_ADMIN_MODE` resolver. Final production review uses `preview`, verifies
the absence of Vite development scripts and retains the build owner's immutable
served-asset manifest. Development repeats still require the Vite client. Both
record their actual mode; neither Git nor HTML alone proves artifact provenance.

## Contracts and scope

- The closed bell disables its row observer. The summary and recipient events
  remain active; opening revalidates eight rows with zero stale time.
- The shell's `/api/news/attention` is body-free and independent of archive
  growth. The shared account read carries only newest-publication identity,
  unread count and mute. `/api/news/archive` returns one bounded page with
  the bodies actually displayed, using `NewsArticleSchema` for every row.
  Twenty-five visible articles require one page GET, not 25 detail GETs.
  Read/mute acknowledgements refresh only attention, so they do not reread
  article bodies. The first visible archive page supplies the read marker. The old unpaged `/api/news` wire
  contract remains for already-open browser bundles; those old bundles retain
  their former archive transfer cost until they reload.
- `/api/agents/directory` selects the entitled superset once. Ordinary/all and
  placeable views derive from structural fields under one query key. Raw
  prompts/policies are absent. The policy is read internally only to preserve
  the canonical `browserEnabled` capability. Configuration consumers request
  `/api/agents/{id}` on their existing owning intent. The same agent family
  invalidates directory and detail; live status patches target the directory.
  PA HTTP responses use the compact projection while the internal voice broker
  retains its full configuration read. Shell GET/bootstrap omit the optional
  `configSummary` too: it contains prompt previews/tool ids and a singleton
  update clock, none of which belongs in a cold identity payload.
- `/api/integrations/product-surfaces` returns only product identity, the
  existing requirement facts and surface declarations. Its SQL shares the
  complete catalogue's joins and team/organisation/system installation
  preference, without selecting account metadata or full manifest content.
  The external-conversation identity consumer shares that directory, including
  the existing product-summary fallback, and reads a manifest only for the
  product whose conversation is open. Ordinary channels never request the
  full catalogue as an incidental identity dependency. Existing enablement
  writes invalidate the same catalogue family.

The new agent readers use canonical live entitlements, selected-team admission
and the existing entitlement predicate. UOA owner labels are resolved through
the existing people directory; they are not read from copied local profiles.
The legacy complete-list API is not used by the new shell. Its unpaged branch
withholds system-managed rows even with `scope=all`: an already-open strict
bundle requires operational fields that this singleton cannot safely expose.
Ordinary records retain their required real status/activity/update fields and
the old full-record shape. Old bundles must reload to recover built-in directory
and configuration access; current directory, bounded built-in pages and exact
configuration reads remain complete. No new disk-read admission is added: the
separately owned UOA-safe snapshot migration must be adopted before final eval.
This system-metadata correction does not resolve the separately identified
legacy full-list local membership/profile authority debt. The new directory
and owning reader retain canonical fresh UOA entitlements.

New response validation lives in the HTTP adapters through `parseOutput` beside
`parseInput`. An invalid service result is a server failure; it cannot become a
caller-input 400 through the global Zod backstop. The product/news services
assemble their projections without importing HTTP mechanisms.

## Reproducible checks

The worker owns these test/scenario files. The orchestrator registers focused
package commands and Turbo wiring in the shared gate; package tests must run
through Turbo with the allocated `DATABASE_URL`, normal prerequisites and
`TURBO_FORCE=true` on a developer machine:

- schemas: `src/__tests__/shell-projections.test.ts`;
- team-admin: `test/agent-directory.test.ts` plus existing agent-list/read tests;
- API: `test/interface-shell-reads-db.test.ts`,
  `test/agent-directory-uoa-admission.test.ts` plus existing index pagination;
- admin unit: `test/product-surface-directory.test.ts`, agent/realtime/key tests;
- browser (local, headless):
  `admin/e2e/interface-performance/scenarios/perf-02/shell.mjs`.

The ordinary PostgreSQL regression is safe alongside other API/package suites.
News is instance-global: unique fixture ids do not make the archive exclusive.
The test publishes through the existing operator route, whose PostgreSQL
sequence allocates versions. It neither invents high versions nor resets the
sequence. A repeatable-read transaction compares the actual global metadata
archive with the service's attention/pages in the same snapshot, including
independent publications. Another connection commits a publication after the
snapshot opens. Expected ordering, unread count and empty boundaries come from
that snapshot's reference data, never a presumed global size or the fixture's
extrema. The test traverses until its own publications are reached, checks
body edits, draft exclusion and its own reader's monotonic read/mute state, and
cleans only owned ids. Narrow service delegate types accept the real transaction
client without partial-Prisma casts. Agent isolation still has its own scoped
organisation/team fixture.

Exact scale counts and byte equality live separately in the opt-in
`admin/e2e/interface-performance/scenarios/perf-02/database.js` evaluator,
outside ordinary test and browser-scenario discovery. Its allocated database is
`nessie_interface_perf_20261016_02`; it refuses CI, another database name or an
occupied News archive, rather than clearing foreign data. The orchestrator owns
its Turbo command registration. It publishes 100 large articles through the
real allocator, measures the body-free attention and single-query owning page,
reaches all articles in four pages, then verifies Previous/reload, the 100-row
cap and actual empty boundaries. It measures 100 before 1: deleting only its
99 older articles retains the exact newest identity and personal read state,
so attention JSON bytes and query count must be identical. Read/mute SQL must
not select bodies. Legacy `/api/news` JSON bytes are recorded separately as the
already-open-bundle compatibility cost. Query events are drained through the
existing shared measurement harness. HTTP byte counts are actual Fastify JSON
serialization; they are not compressed/network transfer or API latency proof.

Controlled browser responses prove client counts/races only; UOA-shaped HTTP
fixtures do not prove live UOA authorization or SQL latency. The separate UOA admission
regression uses actual signed session JWTs, `createRequestAdmission`, the global
HTTP auth hook, the signed UOA subject assertion, canonical UOA response parsers
and the actual directory/detail route handlers. Its injected UOA transport
checks the assertion signature and exact subject/org/team/epoch, then returns
admission, revocation or outage. The database projection is doubled in that
HTTP test; PostgreSQL exclusion/query coverage remains in the database gate.
It proves freshness at the controlled UOA boundary, not production UOA uptime.
The projection double asserts the canonical selected-team lookup's exact local
id, external organisation, owning organisation and non-system predicate. Both
directory and detail must refuse a removed UOA team membership despite a live
organisation role and stale team-role entry, or a missing local binding, before
either agent source is read. These refusals use the real admission guard.

The browser scenarios cover the 60-second closed bell, fresh/keyboard open,
incoming-event/read controls, 1/20-product discovery, 1/100-News shell reads,
all 100 archive articles, Previous/reload, and delayed listed/omitted channel
links plus missing-route refusal. Record desktop 1280 and phone 390 screenshots,
zero console/page/router-boundary errors and request starts/completions.
The listed/omitted probes now await both actual controlled responses and retain
the first useful-content timestamp separately from the delayed directory's
completion. Their report reuses the shared request ledger's exact started,
completed, failed, aborted and pending ids, decoded bytes, browser-reported
body bytes and unknown-byte responses. A useful direct read remains intact.
Both HTTP 403 and 404 controls require the actual refused response and completed
directory, then prove no fallback conversation or composer appeared. The only
allowed console error is that control's exact refused URL/status. These are
source-prepared count/order controls, not measured API latency improvements.

### Remaining cadence coverage

| Read | Current foreground cadence | Existing freshness/recovery coverage |
| --- | --- | --- |
| Alert attention | 15 seconds | Recipient `alert.created`/`alert.read` invalidate the family; read mutations invalidate locally. The periodic summary also covers private categories. |
| Open alert rows | 15 seconds | Same family events; the closed observer is disabled and opening revalidates. |
| News attention | 30 seconds | This client's read/mute/operator mutations invalidate their owning keys. No cross-client News publication event is produced by the existing operator routes. |
| Owning News page | 30 seconds | This client's operator mutation invalidates the archive. An already-published article's body-only edit retains its publication version, so unchanged attention cannot prove its body is current. |
| Banner | 60 seconds | This client's operator write invalidates its key; no banner update event is produced by that route. |

No cadence change follows from that inventory alone. The final idle/request-byte
capture must retain these ordinary costs, and any proposal to suppress a read
must preserve its current freshness and failure/reconnect recovery. In
particular, publication identity is not an article-body revision. Authentication
polling is outside this change.

Configuration loading/retry consumers use explicit `agents` and `common`
translators alongside the existing `channels` translator. These reuse the
seven-language catalogues; no error or Retry label relies on a different
component's default namespace.

## Acceptance state

The normal backend shell gate plus owner lint/typecheck ran on Maxis at
`8f82c87ad1`, with the dedicated PERF-08 database exported: 109/110 tasks passed,
105 cached. The sole failure was the signed agent-directory admission fixture,
which omitted `team.findFirst` required by the current selected-team guard.
The fixture now models and asserts that exact lookup, with removed-membership
and missing-binding refusals. Its normal Turbo rerun is pending; the failed
log remains `PERF-08/focused-shell-backend-8f82.log`. No production guard was
changed. This partial run does not pass the entire shell gate.

The subsequent system-agent privacy correction is source-prepared on Minis;
that earlier backend run does not verify it. Its schema, mapper, real-database
HTTP/placement, PA cold/bootstrap/voice, realtime and rendered identity cases
must execute through their normal focused owners before acceptance.

The current normal run at `3e5ed17425` reached the new privacy PostgreSQL
fixture and rejected its two standard-channel inserts because they omitted
required slugs. Those rows now carry valid, scoped slugs; no projection or
authority assertion is relaxed. Preserve `PERF-08/focused-shell-current-3e5.log`
as a failed run and require the normal API rerun before claiming this control.
The PA HTTP fixture also supplies the real request id required by audit writes
and asserts its scoped bootstrap audit receipt. An otherwise passing response
with a caught audit-write warning is not accepted as the final clean control.

The first exclusive News scale run at `a52f2cb425` failed its exact body oracle:
the operator trims body input, but the evaluator repeated a string ending in a
space. The seed now has no trailing whitespace and each actual publication
response must equal it exactly, before paging is measured. Attention/page
measurements are saved before later assertions, with a failure type if needed.
The failed log remains `PERF-08/news-database-a52.log`; its owned rows were
cleaned and the allocated archive was empty afterwards. It is not a scale pass.

Full headless shell flows, personal screenshot inspection, the exclusive News
scale probe, paired latency samples and conditional channel-race/polling
dispositions remain open. No measured shell performance gain is claimed here.

Durable evidence belongs outside all worktrees at
`C:\Users\ondre\Projects\Nessie-evidence\performance-20261016\PERF-02`.
The final result table records revisions, exact request/byte/query counts,
sample sizes, hosts, screenshots and the remaining conditional decisions.


## Configuration consumer review and inherited boundary risk

The source inventory found these configuration consumers: the Agents detail
page and its instructions/settings/access form, the mounted conversation
Agent tab and tool switches, the selected participant drawer's instructions,
and avatar-generation intent. They now fetch the actual entitled detail before
using configuration. Participant instructions retain loading/error/Retry through
the existing `QueryState`; a failed detail read does not masquerade as an empty
prompt. Clone/copy sends only the source id to the canonical
server clone operation. New-agent creation starts a fresh form. PA voice
sessions retain the internal full loader; the shell GET/bootstrap serialize
only the compact agent projection.

The old complete-list mapper already carried singleton status and activity at
the PERF-02 base `094b40fdf`. PERF-02 reused that mapper for its new directory
and exact detail route. That introduced a new doorway to an inherited privacy
defect: the global-agent standard and canonical `readAgentRecordForActor`
already allowed configuration while returning `record: null` for a system agent.
Its singleton serves every member's private homes. Fresh UOA proof did not make
those aggregate operational facts safe.

The reviewed correction gives `AgentRecordSchema` ordinary/system branches
from one field owner in `packages/schemas/src/agent-record.ts`, re-exported
through the established `team-records` entry. Ordinary records still require
their actual `status`, `lastActivityAt` and `updatedAt`. A system record forbids
all three plus `currentRunId`, `currentToolName` and `currentToolStartedAt`.
Omission is the contract: no idle status, zero timestamp or creation-time
substitute. Its `updatedAt` is not a configuration revision because status
writes update that column too. The directory derives the same branches; the
existing saved menu keeps exactly its previous explicit field pick.

The shared mapper emits genuine configuration/static identity for a system
agent. Placement bindings use the existing participant-readable channel
predicate inside the selected team, even for an administrator: own homes and
readable public/member rooms remain, other private homes and sibling-team
bindings do not. System message/run joins are excluded. The tool's canonical
configuration projection and `record: null` distinction remain unchanged.
The ordinary page, roster, table and drawer omit the singleton's operational
display. Realtime snapshots/status hints cannot restore those fields to its
directory record; the existing scoped conversation working/presence state
continues independently.

The PostgreSQL regression seeds real own/other-person private homes, public
and private room placements, another selected team and a busy private run/tool.
It compares member/admin directory/detail placements, the canonical tool read,
new HTTP directory/built-in/detail responses and strict legacy ordinary lists.
The PA regression drives actual cold GET/bootstrap responses while retaining a
full internal voice read. Schema cases reject each forbidden field and require
each ordinary operational field. Realtime and local rendered identity cases
cover reintroduction and invented display state. These new cases are prepared,
not runtime passes. This correction does not claim an audit of every unrelated
system-agent endpoint, event publisher or working-state consumer.

The bell action control changes the recipient fixture before routing its real
SSE frame. While closed, the badge must reach two unread alerts through an
actual summary response with no row GET. Keyboard reopening waits for a fresh
row response and the new colleague's alert, then Mark all read waits for the
summary acknowledgement and zero badge. This supplements the sixty-second
foreground no-row-read observation; emitting an unchanged fixture alone is not
an incoming-alert proof.

`root-system-agent-review.js` is a separate local headless driver for the four
owning configuration scenarios at both widths. It captures each already asserted
table, drawer, About, Settings, Instructions and reload stage through an optional
fixture callback, then applies the existing finalizers and records request states
and image hashes. It requires a clean current dev source and the retained server
launch receipt. Run with `--base-url`, `--product-revision` and an absolute durable
`--evidence` directory. Its capture overhead excludes CPU/latency claims; root
must inspect the originals separately. The common 32-cell runner is unchanged.

The twelve existing cold/idle/News/channel scenarios are supplemented by four
owning-configuration scenarios (member/admin, built-in/PA), each at desktop and
phone widths. They drive the actual channel author drawer, its existing page
doorway, the bounded built-in table (Designer) or Mine (PA), Settings and
Instructions, then reload. The fixture follows the production tab partition:
PA is absent from built-in, Designer is absent from Mine and unpaged system rows
remain absent. Each scenario checks its actual `listTab` request and the other
agent's missing row, so the fixture cannot manufacture a cross-tab doorway.
Stored instructions and voice remain present and read-only; global activity
sections and operational GETs remain absent. A routed status canary exercises
the directory consumer alongside the render-free realtime regression. The PA
scenario distinguishes its compact cold shell response from the full owning
configuration form. Its voice assertion concerns the stored voice selector;
the PostgreSQL control proves the internal broker input retains instructions,
style and voice. Neither control claims a live voice-provider call.

Owning scenarios expose an optional fixture `onStage({ page, name })` callback
after each asserted stage. The default common runner is unchanged. A separate
read-only review driver can capture originals at built-in `drawer`, `about`,
`table`, `settings`, `instructions`, `reloaded`, or PA `mine`, `settings`,
`instructions`, `reloaded`, `voice`, without changing the fixture or product.

### Phone recipient freshness and configuration doorway follow-up

The unchanged `c1f9c01e64` browser review is retained as a failed evaluation.
The common run completed three passing cells, then its phone bell action used
desktop dropdown markup that mobile web does not mount. Its response waiter
rejected before the awaited locator, outside the common runner's error handling;
the partial report therefore contains no failed phone cell. The owning review
retained all eight failed cells and sixteen original screenshots: Designer's
drawer closed without opening its page, while PA reached the router boundary
because the fixture returned an array for the scoped-settings object contract.
These fixture/doorway defects are not new performance regressions.

A separate unchanged phone-root probe delivered an actual recipient
`alert.created` frame. Summary reads stayed at two and row reads at zero after
2,536 ms, before the 15-second poll. The sole alert subscriber lived in the
desktop bell, which the phone does not mount. The correction moves that existing
subscriber into the existing global shell once; it keeps the same shared stream,
recipient filter and key-family invalidation. It changes no polling interval.

System selection uses the already entitled compact directory to reach the
existing `/admin/agents/:id` page. Its canonical full read still decides access.
Ordinary selection retains its quick look, close action and channel/list
retirement, resolving the visible ordinary rows before consulting the all-scope
system directory. A delayed or failed system-directory read therefore cannot
block an ordinary quick look. The selection hook also rejects a callback from a retired content
generation. No full configuration is added to a cold list. The channel drawer
uses the existing translated “Open agent page” action for a system agent;
ordinary “Open activity” remains unchanged. The browser follows the real initial
page, explicitly selects About, then preserves every table/settings/instructions
and reload assertion. Its scoped-settings fixture now returns the requested
resolved `agentAvatar.style` record in `{ data: { settings: [...] } }`.

The phone alert action follows the existing root control (including its existing
overflow menu) into Alerts, returns through the shared Back control, and reopens
the page. The desktop keeps its dropdown and Escape checks. Both require a fresh
row read on opening, exactly one event-driven summary read before polling, no
closed row reads, the incoming row, and zero unread after marking read. Response
listeners have an explicit interaction lifetime: action/response failures are
handled immediately and listeners/timeouts are released on every exit. The News
read/mute interactions use that same bounded shell-evaluator mechanism.

Focused additions are the render-free `interface-shell-response.test.ts` and
local-only `shell-alert-events-ui.test.tsx` / `system-agent-doorway-ui.test.tsx`.
The latter tests the actual selection hook and React Router; it does not replace
the full-form browser reload or canonical HTTP authority controls. These new
controls ran normally at current-main integration `42b32554ec`: all 47 shell
units and the three fresh UI processes passed, with normal admin lint/types.
The repaired full rendered matrix still awaits the new frozen dev server and
personal review; all original failed evidence remains intact.

Current-main architecture validation separately retained its actual 94/95 admin
unit failure and 7/7 API pass against DB08 after normal 619→620 migration and
schema validation. Its failing Back source assertion counted four inline
columns, while the template and installation had moved into named owners. The
corrected assertion retains all four: two inline details and exactly one Back
forwarder in each extracted column, plus the page's exact callbacks and existing
cold failed-run/list controls. This test-only repair changes no navigation.
Its normal rerun at `b038f8088e` passed all 95 architecture units, eight local
architecture UI controls and two canonical blob-sharing UI controls, with normal
admin lint/typecheck. Actual phone/desktop workflow Back proof remains required;
source ownership assertions do not replace rendered behavior.

### Current-main prewarm and cold-read phase review

The unchanged `0dc331e6b5` common run is retained with all 32 cells and originals:
seven passed and 25 failed. Its phone Alerts page has the canonical generic
“Back” label when returning to an origin outside the declared Admin parent.
The evaluator now uses that actual current-layer control, presses Enter, and
still requires the real stack to return to `/channels` before reopening.

Configuration intent exposed a production request bug: the navigation registry
prewarmed global agent status for every agent route, including a system agent's
Settings row. The page's identity and About readers already excluded that
operation. Navigation now calls the same `fetchAgentRecord` and exact record key
as the owning page, validating the canonical ordinary/system schema. Only an
explicit Activity destination for a validated ordinary agent can prewarm status.
System configuration, malformed records and other tabs never request singleton
operations. Cold directory records remain compact; configuration stays in memory.
The real-client prewarm regression covers both branches, each configuration tab,
ordinary Activity and rejection of system operational fields. A held ordinary
Activity record also crosses the existing `cancelQueries`/`clear` retirement:
its late HTTP response must start no status request, recreate no retired query,
and leave the replacement team's independent client untouched.

A separate unchanged development diagnostic recorded query events, provider
cancellation and actual attempts. StrictMode replay ran the team provider twice
with one cleanup cancellation: directory reads completed twice, while News
aborted its first page read and completed its replacement. A response-only
StrictMode-to-Fragment diagnostic control produced one directory and one News
page read. This is diagnostic evidence, not a production pass or permission to
relax the exact budgets, suppress aborts or change the provider lifecycle. Final
normal production verification must retain the original one-read assertions.

An additional channel directory read also occurs without StrictMode. Its exact
invalidation stack is `useMarkThreadRead` success through
`invalidateThreadReadProjections`, after the owning thread's read POST. The
cold-race evaluator therefore proves phases: one initial directory attempt
before that POST; at most one extra directory attempt after its successful
completion; one direct detail attempt; every read finished. It records all
attempt IDs, timestamps and bytes, and names the acknowledgement separately.
A denied/absent room has no acknowledgement and still requires one directory
and one direct attempt. Unpaired duplicates, overlapping refreshes, failed
acknowledgements and unfinished reads fail the focused oracle. This does not
claim one directory GET for the whole arrival or change unread-marker behavior.

The follow-up ran through the normal Maxis Turbo closure at `a56b0160ec` with
DB08/TZ/encryption fixture environment exported, a 5 GiB heap and concurrency
one: 34/34 tasks passed, including 122 menu units, 50 shell units, all three fresh
local UI processes, admin lint and typecheck. All tests had zero failures, skips
or cancellations. The held-response retirement regression passed using the
existing canonical cancellation; no new retirement mechanism was introduced.

Raw development failures, diagnostics and normal logs remain outside the
worktree in PERF-02/PERF-08 evidence. Rendered production/configuration review
and the unchanged exact production request budgets remain required. No timing
or broader authority claim follows from these controlled browser checks.
