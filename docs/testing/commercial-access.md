# Commercial access verification

The product policy is [pricing](../pricing.md). UOA owns all commercial facts;
the Nessie company meter contains only its byte counts, revision and measurement
timestamps. No price, subscription, trial, payment or credit balance is copied.

## Company content measure v1

The checked-in `packages/runtime/src/company-content-*.ts` inventory classifies
every Prisma model. Customer rows are grouped by communications, documents,
automation, configuration and connected working content; excluded models are
identity/authentication, grants/relationships, transport/queue machinery,
operational/accounting evidence, inference indexes/catalogues and platform
records. A schema classification test rejects an unreviewed new model.
Each content entry explicitly lists its company ownership path. Nullable
agent/workflow trigger ownership uses the owning agent before the installation;
unowned platform agents are not charged to any customer. Run ownership always
follows its conversation, never its optional funding subscription.

One row contributes the UTF-8 byte length of PostgreSQL's `to_jsonb(row)::text`
serialization, under UTC. This includes its persisted envelope and generated or
indexed text projections because they occupy separate durable customer rows.
Binary columns are removed from that JSON and contribute their raw octet length,
avoiding hexadecimal duplication. Every row is counted once; archived,
soft-deleted and hidden history is retained and counted. Blob metadata is not
another copy of file bytes: FileService counts the original and thumbnail
through its signed event ledger, and the database trigger updates an indexed
company counter atomically with each event. No request sums that whole ledger.
Narrower operational storage limits retain their separate scoped ledger sums.

The additional database measurement runs at most once per company per day.
Workers claim due rows with `SKIP LOCKED`, a ten-minute recoverable lease and
an opaque token. A five-minute bounded repeatable-read transaction measures
all content at one snapshot. Uploads do not hold or wait on that scan's row
locks. A final conditional write accepts only the still-current lease token
and a newer measurement time; interrupted, failed or stale scans cannot write
zero or overwrite a successful measurement. A failed scan leaves the previous
complete snapshot available with its actual measurement timestamp. The effective
company total is that snapshot plus the current immediate blob counter.
Missing initial measurement is unknown, not a fabricated zero database total.
The stored measurement version identifies this method as `nessie-logical-content-v1`.
The forward counter repair locks ledger writes with a bounded lock timeout while
it replaces the trigger and recounts existing events in one transaction. The
original committed migration is preserved; upgrade fixtures retain their real
migration history. Each worker has only one measurement sweep in flight.

## History reach inventory

All listed checks preserve the existing selected-team and disclosure ACLs.
The shared runtime company policy has three hosted outcomes: full, confirmed
limited, and temporarily unavailable. The latter permits recent communication
but returns `HISTORY_ACCESS_UNAVAILABLE` for an explicit older read.
Bounded memory receipts expire at UOA's `valid_until`; there is no durable copy.
The member API exposes only functional decisions and that expiry. Client timers
also expire already cached paid rows if a refresh fails or never completes.

| Reach | Current implementation | Remaining verification or work |
| --- | --- | --- |
| Thread feeds, direct messages and reply feeds | Shared message read predicate; original reply roots cannot render older excerpts | Native limited/outage/restore and cached desktop/phone restore passed |
| Text and vector search | Bound SQL predicate and source-dated client filtering | Native hybrid/cross-team restoration and already-open search expiry passed |
| Agent history and previews | Candidate SQL, rehydration, last-message query and source-dated titles | Pagination/disclosure cases passed; cached title/header/sidebar expiry passed |
| Cached conversation suggestions | Original source rows rechecked before deriving suggestions | Browser outage/restore passed |
| Message-linked downloads | Ordinary attachment ACL first, shared source assertion, receipt/source-bounded signature, private cache revalidation | Direct old authorized outage503, stranger404 and recent proxy cases passed |
| Model windows and delayed triggers | Initial prompt, arrivals, orchestrator, one-on-one, PA history/search; original reply-root and trigger dates checked | Retained source/learned, delayed-trigger and existing orchestration cases passed |
| Retained context and compactions | Exact saved message receipts reauthorized at provider boundaries | Source-authority tests passed; no live model export evaluation claimed |
| Derived local and Remember recall | Traceable original sources checked; untraceable chat-derived recall withheld when limited/unavailable; independent documents retain ACL | Focused learned-recall test passed; external provider transport remains synthetic |
| Thought logs | Run/chunk/input dates and original copied message checked | HTTP route tests passed, including copied source, basis-free old run and no-content status |
| Cards and attachment inventory | Original card source date gates read/press, waiting typed answer, prepared decision and copied image; list filenames share the predicate | New PostgreSQL cases and existing card-answer races passed |
| Exports and fresh sharing | No standalone chat export endpoint found; clipboard/read/download reuse authorized product rows; fresh disclosure grants check original source | Saved context cannot supply withheld bytes to new model output. Legitimate room shares retain existing disclosure semantics; no retroactive tracking |

The storage and Standard consent/recovery doorways are wired and rendered on
their owning company billing home. Storage observation/reconciliation,
administrator delivery and provider release have a separate worker owner and
verification report; the final integration must include its corrected freshness
guard. Producer private agreement and invitation acceptance remain separate
UOA verification prerequisites. The frozen goal source check follows existing
live lineage admission; whether an accepted saved goal is an independent
artifact for pricing still needs the specification owner's explicit review.

## Executed evidence

On Maxis, the first focused Turbo run at `4ff95a631` ran six tests: three passed,
three failed, and none skipped. The inventory test exposed nine missing schema
classifications. The two PostgreSQL tests failed because the preceding SSH
session's tunnel had ended. Those failures are retained as evidence; the
classification fixture and tunnel lifetime have since been corrected. A green
database rerun and rendered browser evidence are still pending at this checkpoint.
Scoped runtime ESLint and the canonical upstream vendor digest check passed.
The next Maxis run at `e18f482f5` successfully applied the forward repair to
the existing checkpoint database without changing migration metadata. Eleven
of twelve tests passed with none skipped, including real concurrent blob
counter/delete/restore/transfer/rollback coverage. The new content fixture
failed the existing standard-channel slug constraint before measuring content;
the fixture now supplies its required slug. This is recorded separately from
the earlier tunnel failure and is not a successful full meter gate.
The vendored protocol is now UOA commit `1d03cd4b`, package 5.10.2, with
normalized LF text under the existing canonical digest workflow. The digest
gate passed before the storage consumer was wired; no generated schema is edited locally.
At `f5e88582e`, the same focused Turbo gate passed **12/12 with zero skips**
on the upgraded checkpoint database. A separate fresh database then applied all
551 migrations, including the preserved original and forward repair, and passed
the same **12/12 with zero skips**. Both ran on Maxis with PostgreSQL in the
existing Fedora `liveness-pg` container. Each command held its own hidden,
loopback-only trusted SSH tunnel until verification ended, then stopped it.
These are focused runtime/real-meter passes; they do not certify the unfinished
surfaces or replace forthcoming package typechecks and headless browser checks.

The synthetic, headless customer journey runs through the real authenticated
admin shell, conversation surface and cached chat hooks:

```sh
COMMERCIAL_ACCESS_E2E_ARTIFACTS_DIR=/durable/evidence/path \
  pnpm --filter @nessie/admin test:e2e:commercial-access
```

It uses the worktree's normal port resolver and fresh Vite server, synthetic
HTTP authority and a controlled browser clock. It checks paid receipt expiry
while a refresh is unanswered, failed refresh and restoration of the same
cached row, free storage notices on a phone, preserved seat waiting/recovery,
and that a verified unbound local install keeps its ordinary history after an
actual refresh failure. Screenshots are kept outside the worktree. The script
is opt-in and is never included in CI or the admin's ordinary unit test task.
The first two browser starts did not mount the fixture because the fresh Maxis
checkout lacked the compiled `@nessie/client-core` entry. The failure screenshot
records Vite's entry-resolution error. Building the admin's prerequisites fixed
startup; the subsequent run reached and passed paid expiry while refresh was
held, then exposed a paused-clock evaluation wait. The runner now advances its
controlled timers while HTTP state settles. Full rendered-flow success is still
pending; these failures are not counted as product-flow passes.

At `820266473`, the changed admin/API/worker Turbo typecheck passed 40 tasks;
the worker build passed 33 tasks. These compiler results precede the later
derived-recall changes, which require another affected check.

## Administrator notice boundary

The recovery worker's persisted `commercialNotice` is a versioned notification
receipt, not a commercial authorization record. A strict shared schema binds
its category, stage, deadline and fixed `/admin/billing` doorway. Alert and PA
reads recheck the current UOA organisation owner/admin role; past delivery and
team-admin status alone grant nothing. The bell's list/count/read predicate
withholds that envelope when current authority cannot prove the role, while
ordinary credit attention and funding-request rows remain available. The PA
mapper removes content and metadata under the same condition.
The member-safe product receipt also carries the functional
`canReadCommercialNotices` decision, so already cached notice rows expire with
the receipt and are hidden after demotion or an unavailable refresh.

The shared alert and message renderer localizes the typed receipt in all seven
supported locales. A delayed phone final warning promises at least 24 hours
after acceptance and names the earliest release time, rather than claiming
that all safety checks will permit release at that time. Paid inference's typed
exhaustion notice uses the required organisation-level wording; top-up remains
on the existing manager-authorized billing surface. No optional checkout result
changes company standing in these consumers.

Run the learned-source worker fixture through the same focused Turbo task:

```sh
pnpm exec turbo run test:commercial-access --filter=@nessie/runtime --filter=@nessie/worker --concurrency=2
```

These latest notice and recall cases require the updated database gate and
rendered proof; implementation alone is not recorded as a passing evaluation.

At `a1105f1c9`, the dedicated migrated Fedora database gate run from Maxis
passed 17 runtime cases and one worker learned-source case with zero skips.
The changed API/admin/worker typecheck passed 40 Turbo tasks; the worker and
client prerequisite build passed 35. The headless Chrome journey passed receipt
expiry while HTTP was held, failed refresh, exact retained-row restoration,
free-storage phone context, waiting recovery and local outage isolation.
Desktop and phone screenshots were saved outside the worktree and inspected.

The subsequent cache boundary change attaches the preview's original message
date and a copied thought chunk's original chat/steer date. Search, conversation
headers/lists, previews and the full thought dialog apply the current receipt
on every expiry render, independently of their own network refresh. Missing
source dates withhold cached derived text while limited/unavailable. Older
ordinary conversation titles are replaced with the existing translated default;
room names and independent document/ticket titles remain governed by their ACLs.
Basis-free run reads now check the actual run and trigger message dates before
their former early return. Delayed automatic naming cannot read an older source.
The headless journey adds an already-open search and cached header/sidebar title
assertion; these additions require a new run before being recorded as passing.

At `9eef96fbf`, Maxis passed the updated headless journey, including the
already-open search and cached header/sidebar assertions plus restoration.
The affected typecheck passed 40 tasks and worker/client builds passed 35.
The fresh dedicated Fedora database gate passed 18 runtime cases and one
worker learned-source case, with zero skips. The added basis-free run case
proved that a recent copy cannot lift an old trigger's restriction.

## Company storage customer doorway

Company storage lives in `/admin/billing`, beside the existing customer credits
and recurring products. Chat and Documents' shared storage notice is its
in-context doorway. The panel renders only a current manager projection;
receipt expiry, a failed refresh or a confirmed role demotion removes retained
financial data. The company byte count and saved-content measurement timestamp
come from the functional product receipt. Prices, purchase counts, actual renewal
date, invoices and deadlines come from UOA's strict storage read projection.
All unresolved invoices are shown; a pending expansion is displayed separately.

Separate storage consent shows UOA's exact unit price, monthly cadence, zero
card-setup charge and full automatic-expansion terms before a required checkbox
enables setup. The server re-fetches the projection and relays only its exact
frozen catalog/consent action. Card setup does not itself buy a block or authorize
inference top-ups. Terminal first-purchase recovery re-fetches the exact original
expansion action; open invoices use only UOA-verified HTTPS Stripe invoice hosts.
The published mutation schemas are scoped and validated. Browser redirects,
pending retries and setup results never assign paid product access. Return/focus
and explicit refresh re-read UOA and the bounded functional receipt.
Minor-unit formatting uses exact integer arithmetic solely to present the
UOA-authored amount; the product computes no billing rates or invoice totals.

The focused API commercial task now includes storage binding/privacy/consent/
recovery tests, related thought-log fixtures and actual agent-message pagination.
The headless commercial journey adds desktop and phone storage consent, both
unresolved invoices, the exact terminal retry and demotion. These new storage
checks are implementation at this checkpoint and await an executed result.
The first storage compiler run at `178378a77` stopped at the admin error
renderer: the existing translator helper accepts one argument. Thirty-three
tasks completed before that failure; database and browser steps did not start.
The call is corrected and the full focused pipeline must be rerun.
At `97f1f45d1`, the affected typecheck passed 40 tasks. The API gate ran 29
cases: 17 passed and 12 thought-log cases failed because their Prisma fake lacked
the thread `findUnique` selected by the shared history resolver. All four storage
API cases and the real database agent pagination cases passed; none skipped.
The fake now provides the actual thread ownership read. Browser verification
did not run after this failure and remains pending.
The next run at `9c94af954` reduced the API failures to one copied-message
fixture: it returned no actual source row for the chunk it expected to show.
The fake now returns precisely its declared stored source ids and dates,
respecting the selected cutoff instead of weakening production source checks.
At `9c810eb2b`, the typecheck passed 40 tasks, builds passed 35, and the focused
gate passed all 29 API, 18 runtime and nine worker cases with zero skips.
The existing clock/history journey remained green. The new storage journey
reached a React error boundary before consent rendered; its failure screenshot
is retained, and console diagnostics are added for the targeted repair.
Diagnostics identified a fixture-envelope error: the public recurring-addons
example wraps its read projection in `recurring_addons`. The storage journey
now supplies that exact projection rather than the complete example envelope.

At `6e76fff02`, the complete headless history and storage journeys passed at
1280 and 390 pixels. The consent and recovery screenshots were inspected:
the UOA-authored price and consent, required checkbox, exact retry and every
unresolved invoice action remained readable and reachable. Synthetic activity
WebSocket handshake errors were recorded separately; no page errors occurred.

The next source-boundary checkpoint adds fresh disclosure and frozen goal
source checks, bounded attachment signatures, and revalidation of chat-linked
download/thumbnail caches. It adds actual signature/proxy route tests and the
goal lifecycle database evaluation to the focused commercial task. Storage
recovery is independently mounted on its billing home even when the optional
credit balance fails; the phone browser fixture exercises that condition.
These additions await a new focused run. Legitimately shared content is not
retroactively tracked by these changes; they check the original source before
a new read or grant, under the existing disclosure rules.

At `12ec99f3e`, the affected typecheck passed all 40 tasks. The focused API
run passed 37 of 38 cases with zero skips: its first pagination fixture failed
to connect to the newly opened tunnel; subsequent database fixtures passed.
The command stopped before browser verification. The rerun now uses an actual
`SELECT 1` readiness check rather than treating a listening tunnel as a ready
database. This failure is retained separately from the rerun evidence.

## Standard plan doorway and inference funding

The company plan lives on `/admin/billing`, reached from the shared history and
seat waiting notices. It renders UOA's published Standard price, unique human
count and verbatim consent. A checked acceptance relays only the freshly
revalidated immutable offer action. Checkout opening never assigns product
access: return/focus refreshes the bounded receipt and the published agreement.
The usage terms' pending activation date is presented separately from seat
access. Members receive no financial offers; expired or demoted manager
projections disappear with the same shared timer as company storage.

The scoped protocol package is pinned to UOA's committed public 5.11.0 source.
Read scope/expiry and checkout host/action tests join the commercial API task.
The browser journey adds Standard consent and verified agreement reread on both
screen sizes, alongside zero available inference credits and storage recovery
when optional credit reads fail. UOA's typed funding-not-accepted 409 stops that
paid invocation with a setup notice. It is distinct from actual Ledger credit
exhaustion and never changes company standing; independently funded/local
provider paths retain their existing authority. The existing typed 402 failure,
direct-provider refusal and local metering tests join this focused gate.
The seat and funding checks passed in the `573640d72` rerun recorded below.

Recipient-private payment notices are read and localized in the freshly
authorized alert/PA feed. Search and conversation previews do not quote them
as ordinary text; neither surface carries the required manager receipt and
recovery action. Generic funding attention messages retain ordinary reach.
A real-row regression exercises both sources and each local role, without
claiming a local role grants hosted commercial authority.

At `4a384894a`, all 40 affected typecheck tasks passed. The command stopped
before the database gate because Windows' native argument quoting damaged
the inline readiness script. The probe now runs from an isolated temporary
file in the assigned verification worktree, with its connection string only
in the process environment. No test or browser pass is claimed for that run.

The existing SSO/team-switch service-access confirmation runs before local
materialization or session issuance. Its transport now explicitly selects the
dedicated lifecycle key for that endpoint; a generic billing key or worker key
cannot act as an enrollment fallback. The focused gate includes its exact 204
no-store, missing-key/recovery and login-refusal evaluations. UOA's producer
gate remains responsible for proving that this exact confirmation establishes
the product enrollment; the synthetic browser receipt is not that proof.

The shared history predicate also expires a resolved receipt inside a long
request, such as a fresh disclosure waiting for its message lock. An expired
full receipt becomes temporarily unavailable for older sources at use time;
recent reads remain allowed. SQL, Prisma and explicit assertion paths share
this normalization, with a focused clock-boundary regression. It requires no
network operation while a lock is held.

The company seat projection is the sole plan doorway on the usage view.
The older generic statement upgrade summary is no longer mounted beside it;
statement details and existing cancellation controls retain their own surface.
The authoritative unique human count appears for an offer or current agreement,
without calculating an invoice total from that count.

The shared attachment predicate now distinguishes an authorized older-source
outage from a missing source. It resolves channel/team/disclosure/dashboard
reach before asserting history, so a stranger retains a 404 and receives no
existence detail. An authorized old chat file receives the typed temporary
503; a recent one remains streamed without a signed capability. The direct
HTTP regression covers both readers and the recent fallback.

At `180a27a23`, changed-source ESLint and all 40 typecheck tasks passed.
The dedicated database gate passed 58 API, 29 runtime, 36 worker and two
team-admin cases with zero skips; worker/client prerequisites passed 35 tasks.
The headless history journey passed, including paid history while the typed
exhausted-credit notice was visible. Standard consent failed to render its
labels because the new locale section duplicated an existing `seats` section.
The failure screenshot and diagnostics are retained. Company plan labels now
use the distinct `companySeats` namespace; the rerun includes the translation
gate before compilation. No complete Standard/storage browser pass is claimed
for this run. Later source-expiry and attachment-outage additions also await
their focused rerun.

The full translation gate also found that customer storage labels had replaced
the existing local storage-control section. The original seven locale sections
are restored from the task base; customer storage uses `companyStorage` and
Standard plans use `companySeats`. The owning components reference those
separate namespaces. The translation gate and rendered flow are rerun together.

The focused API gate adds a real-row company-history evaluation for feeds,
direct reads and hybrid search. Its only substituted seam is the synthetic
UOA transport; the real strict company receipt validator and policy execute.
The fixture follows one persisted old row through limited access, outage and
full restoration, checks its bytes/date/deletion marker, and verifies a public
channel in another selected team remains absent even under full company access.
Its first run at `0bf0d1c07` failed the cross-team assertion because the fixture
anchored both teams to one project. Channels belong to the project's team,
so the fixture now uses a separate owning project. That failed run passed
lint, translations, all 40 typecheck tasks and the other 59 API cases; no
passing native history result is claimed until the corrected rerun.

A last complete database measurement remains counted after a failed scan, with
its original timestamp. New paid expansion waits once that measurement is due
under the existing daily cadence; it returns temporary measurement pending,
never a payment failure or company downgrade. Admission within the existing
authoritative purchased headroom retains the locked byte-counter recheck.
The runtime exports the same freshness guard for the background storage owner
to apply before automatic expansion. Its focused boundary test preserves the
previous complete reading and covers due/missing/future/version-invalid scans.

The changed-source lint pass found eleven errors: line-length violations and
two redundant hook dependencies. They are corrected before the next run.
Receipt expiry still changes the effective policy consumed by both cached
message filters; the clock-driven browser regression is rerun for that edit.

At `573640d72`, changed-source ESLint, the seven-locale translation gate,
40 typecheck tasks and 35 worker/client prerequisite build tasks passed on
Maxis. The dedicated PostgreSQL gate passed 59 API, 30 runtime, 36 worker
and two team-admin cases with zero skips. Both headless screen sizes passed
history, Standard seat consent/agreement refresh and storage consent/recovery.
The timer-driven outage hid already cached old rows, open search results and
conversation titles; restoration showed the same saved rows. Verified local
mode retained its access during refresh failure. The credit exhaustion notice
did not narrow paid history. A failed optional credit read did not block the
storage doorway. Expired or demoted manager receipts hid financial panels.
Screenshots and failed earlier run diagnostics are retained outside Git in
`C:/Users/ondre/.nessie/testing/pricing-product-sol-20261013`.

The remaining card boundary uses the original card message's creation date.
Direct reads and presses retain ordinary team/disclosure authorization before
the history assertion. Typed replies to a waiting card prepare old-source
authority outside the send transaction, then use its bounded predicate inside
the transaction; recent text remains sendable when the old card is withheld.
Prepared-card agent decisions use the same window policy as the one-on-one
context. Old cards and parked runs remain stored for restoration. Focused
real-row tests cover limited/outage/full read and resume, plus prepared-card
context and existing chat-answer/claim races. These additions await the next
scoped database and worker build gate.

The `d109eb425` run passed source ESLint and translations, then stopped with
one TypeScript error: the structural room helper did not narrow the first
agent's optional array element. The preflight now explicitly binds and checks
that agent. No database or build pass is claimed for the failed run.
The source audit additionally applies the shared predicate to attachment
inventory filenames and images copied onto new cards. A real-row worker case
substitutes only unavailable authority discovery, proves recent inventory
remains readable, refuses an old image before card creation, and preserves
both attachments. A delayed old orchestration trigger is checked before any
decision or budget notice reads its queued content.

At `d40fbb27e`, lint, translations and all 40 typecheck tasks passed. The
worker gate passed 40 of 41 cases with zero skips, including prepared-card
restoration and native attachment inventory. Its new image case failed before
the boundary because the fixture omitted the required action style. That
fixture is corrected; Turbo cancelled the concurrently running API task, so
no completed API or worker build pass is claimed for that run. The next gate
also includes the existing orchestration/one-on-one cases and a delayed old
trigger outage case that proves no decision model or transaction runs.

At `f7f6a9868`, changed-source ESLint, all seven translations and all 40
affected typecheck tasks passed on Maxis. The dedicated Fedora PostgreSQL
commercial gate passed 72 API, 31 runtime, 87 worker and two team-admin cases,
with zero skips and all 39 Turbo tasks successful. The corrected native
history/team fixture, waiting-card restoration, copied-image refusal and
attachment inventory all passed. Existing card response races and one-on-one
orchestration remained green; an old queued trigger with unavailable authority
called neither a model nor a write transaction. The 35 worker/client build
tasks also passed. No production UI changed after the fully rendered
`573640d72` run, so its desktop/phone proof is retained without an unrelated
browser rerun. The failure-handler unit fixtures still log best-effort cleanup
warnings for omitted baseline delegates; their notice/classification assertions
pass, and this run does not claim those fixtures prove durable cleanup.

Durable reports are `verification-573640d72.txt` for rendered journeys and
`verification-f7f6a9868.txt` for the final server source. Both live beside the
screenshots in the evidence directory above, outside disposable worktrees.
The final integration must combine this branch, the worker recovery branch
and the frozen producer implementation before its required PR checks. These
focused results do not claim live charges, warning-email delivery, provider
release, or a connected UOA invitation/private-agreement journey.

The final saved-memory review found full-policy shortcuts that bypassed expiry
after an external recall wait. Both local derived records and learned recall
now normalize the same bounded receipt before their full-access shortcut.
Expired full receipts withhold old or untraceable chat-derived text while
independent documents retain their ordinary authority. Original-message
disclosure and thought-log query cutoffs also use the owning predicate, rather
than directly reading a receipt's stale `since` field. The existing memory
regressions now cover expired-full restoration refusal. This correction awaits
its focused rerun; the preceding `f7f6a9868` evidence remains separately valid.

The first expiry-correction run at `4295d7b42` passed lint and translations,
but failed the API typecheck because Prisma's date filters carry a model
parameter. The shared predicate now exports its concrete model-neutral
`{ gte: Date }` filter for message/chunk/steer/run callers, without a cast or
a second policy implementation. No server test pass is claimed for that run.

The corrected source at `aca641d66` passed changed-source ESLint, all seven
locale checks and all 40 affected typecheck tasks on Maxis. Its complete
commercial gate passed 72 API, 31 runtime, 87 worker and two team-admin tests,
zero skipped, with all 39 Turbo tasks successful. Both saved-memory tests now
include refusal of an expired full receipt; independent document content and
retained authority rows remain intact. All 35 worker/client prerequisite build
tasks also passed. The latest durable server report is
`verification-aca641d66.txt`; the earlier failed source revision and preceding
green `f7f6a9868` report remain distinct. Rendered UI evidence remains the
unchanged, fully verified `573640d72` desktop/phone journeys.

Run focused server checks through Turbo, with `DATABASE_URL` exported:

```sh
pnpm exec turbo run test:commercial-access --filter=@nessie/runtime --concurrency=2
```

The storage migration must be applied first. Use a dedicated migrated database
for recovery and concurrent admission evaluations. UI journeys run headless
locally and never enter CI. Record actual results and remaining coverage with
the final implementation; this guide alone is not evidence of passing checks.
