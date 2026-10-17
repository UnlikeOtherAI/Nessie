# Startup and conversation rendering evaluation

PERF-01 uses the common [performance protocol](interface-performance.md).
The frozen product baseline is `95fa0a3860ed4042a13acb3bb8db8541eb920fee`;
later evaluator-only commits do not change that product baseline.
The [D production checkpoint](../evidence/2026-10-16-interface-performance/startup-production-D-checkpoint.md)
records the current build, actual results, retained failures and open acceptance.

## Boundaries and ownership

The existing i18next singleton owns localization. `catalogs.ts` includes the
complete en-GB fallback and literal dynamic imports for the other six complete
catalogs. This deliberately keeps a usable fallback after an unavailable chunk.
It transfers the same required fallback bytes as a separate fallback chunk,
without making the first usable error screen depend on another network read.
The existing preference precedence, UOA authority and native bridge stay in
their owners. Async application and preference completion use the existing
team-content generation and mounted lifetime; retired identities cannot commit
a held language load.

Unsupported browser languages still use the existing country suggestion with
an exact 1,500 ms abort timeout before the first React render. Delayed,
rejected and late-choice browser cases exercise this exceptional path. Moving
that decision after mounting would either paint an incorrect initial language
and replace it or add a bootstrap screen. This ticket keeps the bounded
country lookup and existing first-paint semantics; the explicit picker choice
continues to win after a late response. No new pending shell is justified by
the current correctness evidence. This is a recorded deferral, not a startup
latency improvement claim.
The GeoJS scenarios retain the actual request start/end, abort/failure state
and language at readiness separately from whole-page readiness. This isolates
the existing country wait from script/auth work and the late-choice interaction;
old failed fixture runs remain failures and are not used as accepted timings.
`geojs-control.js` supplies a separate bounded production control: pending,
stored and supported interface choices must skip GeoJS; unsupported interfaces
exercise actual success, rejection and the existing 1,500 ms AbortSignal.
It checks the first controlled picker/title and native locale publication,
retains every observed choice, exact expected failures and preference-cookie
behavior, and reads expected copy from the named product's Git catalog.
It does not introduce a pending UI, save a country result or alter selection.
Its DOM observation is not a paint timestamp. A preserved-artifact run is
pre-final correctness/country-wait evidence, not final startup latency.
The seven web cold-locale cells retain their original readiness assertions;
seven separate native-first cells additionally require the initial publication
to match the product-pinned title/picker language. After loading all seven
catalogs, the existing native picker journey sets its isolated browser context
offline and selects all seven again. Each must update the DOM, native bridge,
stored hint and explicit pending preference without a script request. The
context stays offline until disposal; reconnect work is not filtered out of a
measurement. This proves cached offline selection, not offline-first startup.
The first `native-offline-eaa36c8169` calibration retains its timeout failures:
metadata spread-cloned the fixture while the auth-response observer updated
the original. The correct completed 401 was therefore missed after the online
language loop. Metadata now augments the existing fixture identity, preserving
that exact response readiness requirement. This repairs the evaluator, not
the product's language behavior.

Every existing ticket doorway uses `LazyTaskDialog`, which opens the existing
Dialog/Skeleton while the single shared TaskDialog import resolves. Description
editing loads the existing MarkdownEditor on intent. Drafts, uploads, URL tabs,
Back and stale-build recovery retain their existing owners. No shell UI or
component-local reload mechanism is added. The first error reporter remains
in the eager entry graph.
Existing descriptions are replaced with actual Select all and keyboard input
after the exact initial Markdown and autofocus are ready, matching root's
independent r4 journey. The first D phone-board attempt retained `fill()` and
reproduced its synthetic append (`Existing descriptionDescription edited…`);
its strict failure remains in `startup-functional-ed2d33e55f`. Replacement,
PATCH 200, read text and close/reopen remain exact assertions; no product
editor lifecycle change follows from that input-method failure.

`useFeedItems` derives by immutable message-array identity, locale and local day.
The local midnight timer and focus/visibility reconciliation update Today and
Yesterday after a sleeping tab resumes. Date headings format once per group;
the existing feed module retains only the latest locale's date/clock pair.

The first real 1,000-row profile found zero date regrouping during 100 composer
edits but expensive row rendering. The existing ChannelMessageRow therefore
uses React's default shallow `memo`, with no ignored props or custom comparator.
Existing owners stabilize the presence lookup, avatar fields, mention inputs,
draft-clear dependency and action callbacks. Immutable message/reaction updates,
context changes and changed handlers continue through the boundary. No
client cache, identity store or navigation framework is introduced by this work.
Current main independently shipped the shared `VirtualTranscript` and async
JOSE in `389fb540ea`, before integration at `cd935c9322`. Those upstream changes
are part of final combined measurements; this run does not claim to implement
their windowing or attribute its whole performance delta to row memoization.

The same boundary receives editor text, pending-save state and action-menu state
only for the row that owns them. The shared message-action hook reads its live
buffer through the existing `useDraft.readDraft` command, so the Save handler
does not change on each keystroke. Default shallow comparison still observes
every real row prop and context change; there is no custom comparator.

The local `perf-01-row-local-edit-state` browser scenario records clock work for
twenty edits to the oldest of fifty logical rows. Physical scroll traversal
proves each exact message ID and text renders from the loaded client pages,
then returns to the old editor. The input interval starts after placement
settles. A mutation/resize observer rejects transient changes to the mounted
window, its actual DOM nodes or physical viewport during those twenty inputs;
newly mounted rows are never removed from the counters after measurement.
Set `PERF01_ROW_STATE_ASSERT_CANDIDATE_URL` to the exact candidate origin to
require zero unrelated clock work there. Other origins record baseline work.
The same explicit candidate origin enables zero unchanged-row/date-group work
in the composer evaluators, while frozen-baseline comparisons record their
known nonzero work and retain the same interaction correctness assertions.
Both modes require actual edited-row work, preserve that editor node while
scrolling away, cancel/reopen its exact draft, and save the exact latest PATCH
body with HTTP 200 and exact rendered text. The adjacent message stays intact.
Root's pre-fix two-width run on `4b5fb620b5` passed its original cancel oracle
and measured 1,960 desktop / 2,058 phone clock calls across all 49 unrelated
rows. Raw JSON, original PNGs and the unsuccessful earlier contenteditable
oracle remain in `F05/editor-state-before-fixed` and `F05/editor-state-before-ecfb7acebd`
outside worktrees. Both successful baseline PNGs were personally inspected.
These counters measure avoidable render work, not elapsed CPU or latency.
Root's candidate run on `90f1d21417` passed at both widths: forty edited-row
clock calls and zero calls across unrelated rows during the twenty inputs.
Cancel/reopen restored the exact draft; Save submitted and rendered the latest
text. Root inspected both original captures and a separate clear phone capture
from evaluator `6c87c5b813`. The [inspection inventory](../evidence/2026-10-16-interface-performance/root-editor-state-review.json)
retains source/evaluator trees, raw report and image hashes, and the measured
counts. This accepts the isolated row-local render-work correction; the final
combined `VirtualTranscript` traversal and editor-node controls above still
require execution.

The remaining-module audit at `d9bf4fc3d` found 8,427,385 tree-shaken bytes
before minification in the initial entry. The largest support costs were the
schema package (1,237,020), Zod (384,434), React DOM (561,467), React Router
(219,478), and Font Awesome core (140,880). The complete en-GB resource accounts
for 808,260 source bytes. These are rankings, not separately attributable gzip.
This local build has no configured Sentry DSN and removes its SDK; the source
still installs the existing reporter before localization. Hosted diagnostics
bytes are outside this local bundle comparison.

The dashboard/grid family accounted for 265,757 pre-minification bytes across
42 modules. Both the scaled conversation preview and the workspace pulled the
shared canvas into plain chat. A bounded follow-up experiment makes those two
consumers use one `LazyDashboardCanvas`, with the existing 256 px skeleton and
the existing scaled-frame measurement. The full dashboard route still uses
the same canvas. The import-graph gate proves no initial path reaches it;
production byte savings and dashboard flows must pass before accepting this
additional boundary.

Further schema-barrel/Zod changes need a package-wide side-effect and public
export review; lazy UI imports alone do not remove those shared validators.
The current-source [initialization audit](../evidence/2026-10-16-interface-performance/startup-schema-side-effects-audit.md)
reviews all 290 shipped schema modules and their three external runtime import
specifiers. It found no required import-time setup. The admitted single-file
`sideEffects: false` experiment then saved 60,809 compressed response-body bytes
in matched normal builds, with 665 schema tests passing. The current D audit
and malformed-input controls preserve that decision without a barrel migration.
Future import-time setup would invalidate this metadata contract.
Namespace splitting would replace seven complete catalogs with loading and
error boundaries across 51 namespaces per language. Retain complete selected
and fallback catalogs for this tranche rather than add that contract expansion.
The six selected-language chunks in D cost 227,545–259,230 gzip-9 bytes
each. This deferral keeps the observed fallback and recovery behavior and
requires no new loading provider.

## Reproduction

The focused `test:interface-performance` task contains render-free tests only.
Run `test:ui:startup-performance` through Turbo locally for feed, localization,
presence and the real TipTap Markdown round trips. Also run the editor file
alone with `node scripts/run-tests.mjs ui test/markdown-editor-roundtrip.test.ts`
from `admin/` after the normal dependency build. Its static JSDOM import makes
it a UI test; earlier successful unit runs did not execute it. These local
rendering checks never enter CI.

Use the assigned API/admin ports 5974/5975. A dev-only manual fixture is:

```powershell
$env:NESSIE_API_PORT='5974'
$env:NESSIE_ADMIN_PORT='5975'
node admin/e2e/interface-performance/scenarios/perf-01/preview.js
```

Start the ordinary admin dev server separately. Open
`/e2e/interface-performance/scenarios/perf-01/preview.html?surface=board`, or
omit the query for chat. The fixture is synthetic and uses no real account or
database. Headless scenarios supply the shared schema-valid idle activity
socket; a manual browser fixture needs the same socket interception.

Cold readiness and structural flows use the common runner with `--ticket
PERF-01`. The scenarios cover all seven languages, native locale publication,
GeoJS timeout/rejection/late choice, shell creation with a retained image draft,
and board/chat description edits. Editor readiness means exact initial text
and completed autofocus, since Tiptap schedules its initial selection after
mount. Editing requires exact replacement, exact PATCH body/200 response, exact
read text and persistence after Close/reopen. Caught React errors and unexpected
console errors fail acceptance. Signed-out 401s and intentionally rejected
GeoJS requests are declared by exact route and Chromium message, not a broad
console filter. The public empty-account response follows the actual API.
Signed-out readiness includes the actual startup cookie-restoration response;
the visible language picker alone can precede that request's completion.

The production-only missing-chunk check discovers all six selected-language
assets through actual requests; embedded en-GB requests no catalog chunk.
Each selected locale, ticket, editor and canvas import is tested with a first
missing asset and a persistently missing asset: eighteen cases in total.
Persistent locale failure retains the complete English fallback. Each case
requires exactly one document reload through the existing global recovery.
The native bridge case also selects and verifies all seven supported languages.
Production drivers require the saved normal-build `bundle.json`, verify actual
served entry asset SHA256 values before and after, and retain that provenance:

```powershell
node admin/e2e/interface-performance/scenarios/perf-01/chunk-recovery.js --base-url http://127.0.0.1:5975 --product-revision BUILT_SHA --build-manifest ABSOLUTE_BUILD_DIRECTORY/bundle.json --evidence C:/Users/ondre/Projects/Nessie-evidence/performance-20261016/PERF-01/chunk-recovery
```

The seven cold locale cells also record the first controlled picker/title DOM
commits and compare every initial observation with `auth.json` from the named
built product revision. The runner supplies that revision separately for each
baseline/candidate preparation. The existing native journey asserts its first
Czech publication before exercising all seven explicit picker selections. It
retains the initial surface observation before those deliberate changes.
These observers measure DOM commits, not paint; they add no quiet wait and
do not replace the existing readiness, raw-key, script-transfer or native
selection assertions. An older frozen product reads its own expected copy;
any failure remains in the original run rather than being waived for baseline.

The separate country control runs six cases at both widths. It accepts
`--case stored` or `--viewport desktop` for a narrow calibration:

```powershell
node admin/e2e/interface-performance/scenarios/perf-01/geojs-control.js --base-url http://127.0.0.1:5975 --product-revision BUILT_SHA --build-manifest ABSOLUTE_BUILD_DIRECTORY/bundle.json --evidence C:/Users/ondre/Projects/Nessie-evidence/performance-20261016/PERF-01/geojs-control
```

Warm typing profiling loads each 1/5/20-page history once per baseline/candidate
context, then reuses those contexts for five warmups and thirty alternating
input/scroll cycles. Each cycle performs four real input events and returns
the draft to empty; thirty measured cycles contain 120 input events per
context. Preparation physically traverses history and validates every saved
message ID and exact text in chronological and physical order without another page read; returned fixture pages
alone never establish client coverage. Reports separate logical coverage from
the currently mounted window and retain the oldest/latest doorway proof.
Preparation returns to the latest edge and stable measured placement before
resetting counters. CDP boundaries exclude that history preparation.
Whole-cycle CPU includes intentional scroll and window mounts; typing-only
formatting counters are captured before scrolling. This is a warm interaction
profile and must not be reported as cold latency:

The frame observer attaches after preparation, so traffic totals do not include
frames on sockets that were already open. They cannot prove zero realtime
frames. Each foreground change retains normal focus reconciliation; any work
that crosses the capture boundary is counted. Failed preparation and measured
cycles remain in the report.

```powershell
node admin/e2e/interface-performance/scenarios/perf-01/warm-typing.js --baseline-url http://127.0.0.1:5965 --candidate-url http://127.0.0.1:5975 --candidate-revision BUILT_SHA --baseline-manifest ABSOLUTE_FROZEN_DIRECTORY/bundle.json --candidate-manifest ABSOLUTE_BUILD_DIRECTORY/bundle.json --viewport desktop --evidence C:/Users/ondre/Projects/Nessie-evidence/performance-20261016/PERF-01/warm-typing
```

Run the row/feed/lifetime component regressions locally through `test:ui`;
they must remain outside CI. The root focused unit gate owns source import
boundaries, catalog loading, locale/native semantics and date derivation.
`presence-lookup-stability.test.tsx` renders the actual PresenceProvider: its
lookup stays stable through 100 unrelated renders, then changes and exposes
the new live presence/status map. `row-updates.mjs` tests actual message rows
through the real browser surface rather than replacing their child graph.

To audit remaining startup support modules, run `bundle-analysis.js --evidence
ABSOLUTE_DIRECTORY` with the ordinary 5 GiB build heap after the normal lint,
typecheck and dependency gates. It invokes Vite's normal production API with a
read-only `generateBundle` observer. `startup-modules.json` ranks tree-shaken,
pre-minification module lengths and records static/dynamic chunk edges. Those
module lengths are a cost ranking, not independently attributable gzip bytes.
`remaining-startup-cost.js --module-audit ABSOLUTE/startup-modules.json
--build-manifest ABSOLUTE/bundle.json --product-revision BUILT_SHA --evidence
ABSOLUTE_DIRECTORY` analyzes saved normal-build metadata without rebuilding.
It hashes both inputs, separates static output sizes from module rankings,
lists the six selected catalog chunks and measures the complete product-pinned
fallback JSON in isolation. That isolated gzip is neither an additive piece of
the entry nor a claimed namespace-splitting saving.

## Recorded evidence and limits

Evidence lives outside worktrees at
`C:/Users/ondre/Projects/Nessie-evidence/performance-20261016/PERF-01` on Maxis
and Minis. Parent inspection independently passed board/chat replacement,
PATCH and reopened exact text at 1280×800 and 390×844 on product `74a6dfeec`;
screenshots and `description-interactions.json` are in `parent-startup-review/r4`.

An initial production structural capture on Maxis used one fresh context per
viewport, no warmups. Both viewports downloaded exactly the two scripts below
before the real channel message/composer became usable. These are deterministic
byte/work observations, not accepted latency distributions.

| Product | Requested scripts | Decoded JS | Standard gzip level 9 | Actual response body bytes |
| --- | --- | ---: | ---: | ---: |
| Frozen 95fa baseline | `/boot-theme.js`, `/assets/index-H2Curi-M.js` | 9,568,129 | 2,890,072 | 2,895,284 |
| Candidate 74a6dfeec | `/boot-theme.js`, `/assets/index-CMsJjYzD.js` | 4,052,993 | 1,221,069 | 1,224,259 |

Normalized gzip falls 57.75%; decoded JavaScript falls 57.64%. Actual browser
`request.sizes().responseBodySize` falls 57.72%. A separate negotiated GET
confirmed `Content-Encoding: gzip` for both entry assets. Standard gzip totals
come from downloaded decoded bodies compressed at level 9; actual body bytes
are recorded separately. They exclude response headers. Future captures retain
the encoding of every script response too. The en-GB catalog is inside the
entry; nondefault-language captures must include their selected catalog chunk.

The pre-row-memo candidate completed 20×50 loaded messages and 100 actual edits
with zero date-heading formats. Preparation took about 18.9 seconds. The edits
cost 80,183 ms script CPU / 88,051 ms task CPU; input-to-next-frame median was
793 ms and p95 1,455 ms in this single profile. This justifies the small row
memoization change; it is not a before/after improvement claim. Phone profiling
was interrupted before measurement to release the shared build host.

At `74a6dfeec`, Maxis passed admin lint/typecheck/build and the focused Turbo
gate (35 unit tests, no skips), plus four local-only feed/language lifetime
regressions. Further row changes require their own checks and production build.
The real browser row regression passes in desktop and phone dev layouts:
100 composer inputs cause zero row clock/date formats; exact message editing
and a reaction refresh still reach the shared rows. It retains all formats
caused by message-list and author-name-basis changes rather than pretending
every server update changes only one row. At `d9bf4fc3d`, Maxis passed the next
normal production build/module audit (30.91 seconds), lint/typecheck, and 36
focused units with no skips. Production browser verification of those later
changes remains pending.
Final acceptance remains open for the corrected negative console scenarios,
missing-chunk checks, 1/5/20-page warm comparisons, and
five-warmup/thirty-sample alternating cold latency on an idle host. The bounded
country and remaining-module decisions below use the preserved d9 artifact;
source-sensitive country checks and the module inventory must repeat against
the final integrated production candidate.

The bounded country control in `geojs-d9-control-ff6645` passed all twelve cells
on Maxis: six cases at 1280×800 and 390×844. The product is
`d9bf4fc3dc356cc8edd443142a0ef6977bf948cf`, the clean evaluator is
`ff6645d9482e71dffeafbaba206018b6b62232f8`, and live entry hashes matched the
saved normal build before and after. Stored German, pending Italian and the
first supported browser language (French after unsupported Dutch) each made
zero country requests. With no supported preference or browser language, the
held country request reached the existing 1,500 ms abort after 1,502.4 ms on
desktop and 1,508.8 ms on phone. A rejected request fell back to English; a
successful synthetic Czech country response selected Czech. Every first
controlled picker/title commit and first native locale message used the
expected language, with no intervening wrong-language shell. Automatic country
selection created no pending preference; the explicit pending preference was
preserved. All twelve screenshots were inspected.

F03 therefore retains the existing bounded country lookup and first-language
semantics. Moving it after the first shell would either paint English before
the supported country language or require a new pending UI. It cannot reduce
country traffic on the three already-skipped paths. The observed worst case
is a real approximately 1.5-second pre-shell wait on the unsupported-language
path; that cost is explicit, not removed or reported as a speed gain. These
are N=1 controlled correctness/abort observations, not a startup latency
distribution: host activity overlapped, GeoJS/UOA transport was synthetic, and
the DOM observer does not measure paint. Delayed response after an explicit
selection remains a separate durable startup race case, not a country
authority or a reason to overwrite the choice.

The saved d9 module analysis in `remaining-cost-d9-db2d39` records two static
scripts at 4,053,179 decoded bytes and 1,221,064 normalized gzip-9 bytes. Its six
nondefault catalog chunks range from 227,253 to 258,852 gzip-9 bytes each. The
complete embedded fallback contains 51 namespaces: isolated compact JSON is
748,310 bytes, or 216,019 gzip-9 bytes. The corresponding 52 rendered modules
total 808,260 bytes before minification. Isolated JSON compression is neither
an additive part of entry compression nor a promised namespace-splitting gain.

F28 retains the reviewed shared Canvas boundary as the small existing-owner
experiment; the matched current-source normal pair below establishes its
attributable bytes. Other large families have no similarly
small proven doorway: schema/validator modules total 1,621,454 pre-minification
bytes across 266 modules, React DOM/router/query total 874,567 across 44, icon
libraries total 314,340 across 159, and the native API totals 91,302 across six.
These named families are rankings, not transitive removable closures. The
dashboard/grid family is 33 modules and 213,175 bytes under its explicit
feature/package predicate; it is narrower than the earlier 42-module
transitive investigation and is not an attributable saving.

React, routing, query state, message Markdown and shared shell controls are
needed before the measured message/composer readiness; moving them to another
request alone does not remove them from initial transfer. The schema barrel
and two Zod versions require a package export/side-effect and private-library
contract review. Further namespace splitting would multiply selected/fallback
readiness, native publication and missing-chunk recovery states beyond the
current complete-catalog contract. Native window controls already have an
existing adapter and require native lifecycle proof; the central Icon uses
Lucide while remaining Font Awesome consumers require a separate migration.
The shared drag controls also serve the first sidebar's pointer/keyboard
reordering. Those are broader changes than the admitted Canvas boundary, with
no attributable gzip or first-content benefit established here. They remain
explicitly deferred, conditional on the final audit confirming these owners
and costs. Early error reporting stays eager. The local d9 build has no hosted
Sentry DSN, so its tree-shaken diagnostics cannot establish hosted bundle size.

Local evaluator calibration against the preserved `74a6dfeec` production output
passed all six first-missing/persistent-missing locale, ticket and editor cases.
Every case loaded exactly two documents: the initial document and one reload.
The JSON and screenshots are in `chunk-recovery-calibration-74-r3`; the archive
SHA256 is `C5D4A31E4F51FA89FA1175585AE1A595E5B422A34B3D677C647B1C76687BFFCA`.
This calibrates recovery assertions on the older candidate, not runtime
acceptance of the later row memoization. The saturated-host phone history
failure remains in `dev-functional-4a6c6c59d`; no timing claim uses that run.

The added canvas boundary first passed its actual dev-source desktop/phone
journey in `dev-dashboard-canvas-a177-r3`: both fetched compact preview data,
resolved all six widgets, measured a 1,596 px unscaled canvas into the existing
380 px frame, opened the workspace, refreshed a failed widget, and saved one
drag with `If-Match: 1` before Done sealed revision 2. The desktop keyboard
resize and both overflow/error checks passed. Those captures load the new
source modules, not the older preserved production output. A fresh clean
revision capture in `dev-dashboard-canvas-303-clean` records
`303beefe1e5d075e35688485e976eaf128ce44cd`, a clean evaluator, both actual canvas
module requests, and screenshot hashes in `screens-manifest.json`. Root's
independent preview/workspace/retry/resize/save check also passed both sizes;
its personally viewed screenshots and interactions are in
`parent-canvas-review/r2`. The later normal production comparison is below.
The first current-main C Canvas attempt stopped in fixture preparation on both
widths: the synthetic system agent retained forbidden aggregate status and
timestamps. Preserve `canvas-schema-C-1d167956f6/canvas-functional` as failed
evidence. The corrected existing Dashboard Designer fixture carries only its
configuration, creation time and placement. Re-evaluation names the unchanged
built product and the corrected evaluator separately; no decoder is weakened.
The historical d9-to-303 three-product-file comparison is separate from the
current-main comparison. For attributable current Canvas bytes, commit an eager
control that restores only the two consumer imports and removes the thin lazy
wrapper on the resolved integrated source, build and preserve its source/tree
and inventory, then restore the lazy boundary in another pushed commit. Both
builds use the same lockfile, public environment, normal gates and module audit.
Frozen-to-final startup transfer remains a total outcome comparison; shared
VirtualTranscript, async JOSE and other integrated changes cannot be charged to
Canvas. The matched control builds below have executed; final paired latency
and the final all-owner production repeat remain open.
The existing Dashboard Designer journey also passed its desktop and phone
cases on the same product source (`a23deebe1` evaluator), including live
updates, Browser/reply Back, draft/Forward/reload, revocation, layout autosave,
and deletion Cancel/failure/retry. Its screenshots and log are in
`dashboard-designer-a23`. The older journey's inherited empty banner fixture
is separate from the null-banner PERF-01 preview fixture.

## Matched current-main production controls

The normal Maxis builds isolate two small changes on the same main-adopted
source, lockfile, public environment and read-only module observer:

| State | Product revision | Canvas | Schema metadata | Startup JS decoded | Gzip-9 | Actual response body |
| --- | --- | --- | --- | ---: | ---: | ---: |
| A | `cec12c73a0` | Eager | Absent | 4,156,813 | 1,255,713 | 1,259,046 |
| B | `b8850a8c1b` | Eager | `sideEffects: false` | 3,940,501 | 1,195,101 | 1,198,237 |
| C | `1d167956f6` | Lazy | `sideEffects: false` | 3,860,999 | 1,169,761 | 1,172,765 |

Every state passed one cold-content control on each viewport. All six runs
requested two scripts, including the boot script, with gzip response encoding.
These are N=1 structural counts and bytes; they establish no latency or CPU
distribution. Gzip-9 is normalized compression, separately recorded from
Playwright's actual compressed response-body sizes. Headers are not included.

A to B changes only `packages/schemas/package.json`: it removes 216,312 decoded,
60,612 gzip-9 and 60,809 actual body bytes (4.83% compressed body). The audited
metadata gives a cheap positive saving without changing a validator or export.
B to C changes only the two existing Canvas consumers and lazy wrapper: it
removes another 79,502 decoded, 25,340 gzip-9 and 25,472 actual body bytes
(2.13% compressed body). Do not attribute the separate upstream virtualizer,
async JOSE or the frozen-to-combined outcome to either isolated change.

All builds use normal prerequisites, concurrency one and the 5 GiB compiler
limit. Fresh schema tests passed 665/665 after metadata; schema lint/types
passed through the normal graph. A and B retain the intentional Canvas source
budget RED (43 other unit tests pass, zero skips). C passes all 44 startup
units, 25 local startup UI tests, 20 editor round trips alone, admin lint/types,
all seven translations, layers and navigation. C's unchanged output also
passed both actual Canvas preview/workspace/retry/resize/save flows with
evaluator `74e0ccf21a`; the earlier fixture failures remain beside them.

The retained own preview PID 61168 was started on d9. Its Vite 7.3.2 CLI,
configuration and port resolver were unchanged while it served A/B/C; this
was not a restart-at-new-SHA claim. The live A/B/C
HTML entries and every JS/CSS asset (343/343/346 respectively) match their
saved manifest hashes. Full dist archives, gate/cache logs, input/environment
hashes and reports are in `canvas-schema-{A-cec12c73a0,B-b8850a8c1b,C-1d167956f6}`
under the durable PERF-01 evidence directory on Maxis and Minis. The old d9 and
frozen95fa artifacts remain separate and unchanged.

`production-attribution.js --a <A-directory> --b <B-directory> --c <C-directory>
--evidence <output-directory>` validates exact source differences, equal
normal build inputs, live asset receipts and the two-width counts before
writing the attribution report. Run it from a clean committed evaluator.
The current controls precede the later config-agent prewarm correction. Final
production D results are recorded separately in the checkpoint above. Strict
pagination, independent final rendered review and qualified 5-warm/30
alternating measurements remain open.

## Architecture review

- **Owners:** i18next, LocalizationProvider, team-content admission, the shared
  TaskDialog/MarkdownEditor, DashboardCanvas and existing query/message owners
  retain their responsibilities. Every doorway renders the existing surface.
- **New boundaries:** locale loaders join only concurrent imports and retain
  complete catalog types; React.lazy wrappers defer existing components with
  their existing props and skeletons. `useFeedItems` owns only derived feed/day
  values. No new query, provider, navigation or durable cache contract exists.
- **Import direction:** feature wrappers import their existing feature surface;
  lower layers do not import the new wrappers. The runtime entry cannot reach
  ticket editing or DashboardCanvas through a static source import. Type-only
  imports retain their erased role.
- **Authority and lifetime:** the selected-team subtree still retires on scope
  change. Delayed locale application uses its existing generation and mounted
  lifetime, including pre-login selection. UOA remains the preference/identity
  authority; no profile or membership data is persisted here.
- **Duplication removed:** repeated message-array flattening, per-message date
  headings/formatter construction and unstable row props no longer repeat for
  unchanged composer input. React's full shallow comparison preserves changed
  callbacks, identities, presence, locale, reactions, edits and disclosure.
- **Reviewed deviations:** en-GB is deliberately embedded for reliable fallback;
  the existing 1,500 ms country suggestion remains; deeper namespace/schema
  splitting is deferred with the current D owner/cost audit in the checkpoint.
  The schema metadata retains explicit initialization and changes no validator.
  Virtualization is now an
  independently shipped upstream owner, not an unimplemented PERF-01 experiment.
  Final paired typing still must measure that actual combined UI. No timing or final
  production acceptance is inferred from dev captures or one-sample profiles.
