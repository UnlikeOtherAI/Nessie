# Realtime browser evidence recipe

This is the execution recipe for PERF-07, not a result. The committed browser
fixture currently covers the default project board's controlled HTTP/frame
budget. Real API authority, incoming calls, replay retention and the complete
retained-navigation journey remain separate acceptance work. All browsers run
headless. The orchestrator reserves each measurement window and personally
drives the final owning-surface flows.

## Controlled board cost cells

`admin/e2e/interface-performance/scenarios/perf-07/board-bursts.mjs` registers
16 scenarios: 50/500 cards × `board.updated`/`task.updated` × 1/5/20/100 frames.
Half the rows originate from runs; the other half are ordinary tickets. The
owning surface is `/projects/11111111-1111-4111-8111-000000000002/board`, reached
through Projects → Delivery → Boards in the existing navigation framework.
This first fixture uses the default kanban board with no epics. Explicit and
sprint boards, epics, moves/filter exits and revoked reads still need their
separate semantic controls; these 16 cells do not close that inventory.

Preparation loads the board, verifies its first/last cards and waits for the
existing activity subscription. Measurement starts after this warm readiness.
It changes the authoritative controlled snapshot, publishes separate routed
WebSocket messages and waits for the new first-card title to render. The shared
harness records every attempted/completed/failed/pending HTTP request, decoded
bytes, frames and CPU work through its explicit 300 ms settle window. Each
result adds `boardBurst` with the exact board-read subset and serialized fixture
receipts. Fulfilled mock bytes are distinguished from network transfer sizes;
this fixture proves neither SQL savings nor provider timing. Browser scheduling
determines actual frame spacing, so a browser burst is not promised to occupy
one 16 ms window. The deterministic timer-task regression proves that narrower
coalescing property separately.

After the lane is granted, probe the candidate's fixed ports 6054/6055 and the
retained frozen baseline 5965 before starting anything. Never replace another
worktree's server. Use production bundles on the same host for the paired cost
comparison. Read `perfProductRevision` from the candidate build receipt and
verify that its served asset matches that receipt; do not substitute the
evaluator HEAD for an older served product.

```powershell
$env:NAV_E2E_ADMIN_MODE = 'preview'
$env:NESSIE_API_PORT = '6054'
$env:NESSIE_ADMIN_PORT = '6055'
pnpm.cmd --filter @nessie/admin test:e2e:interface-performance --ticket PERF-07 --scenario perf-07-board-500-board-burst-20 --mode compare --no-server --base-url http://127.0.0.1:6055 --product-revision $perfProductRevision --baseline-url http://127.0.0.1:5965 --baseline-revision 95fa0a3860ed4042a13acb3bb8db8541eb920fee --samples 30 --warmups 5 --viewport desktop --profile standard --evidence C:\Users\ondre\Projects\Nessie-evidence\performance-20261016\PERF-07\board-500-20-desktop-standard
```

Repeat that main cell at phone/constrained and record the actual browser/build/
host/load/cache conditions. Inspect every new screenshot, not only the result
JSON. Run all 16 cells as one-sample/zero-warmup smoke first; those are count and
correctness probes, not accepted latency evidence. Keep failed cells and retry
receipts. A frozen-95fa comparison describes the integrated programme, including
its prerequisites. Attribute the exact F22/F23 count changes through the
controlled frame budget and the retained independent RED/GREEN; a marginal
latency claim additionally needs an appropriate pre-07 product build.

Use the measured remaining whole-snapshot bytes/CPU/read work to decide the
conditional board delta pilot. The admission threshold is at least 10% relevant
median/p95 latency or 25% transfer/database/CPU work, with the full writer,
storage, migration and maintenance costs justified. A guessed compact payload
is not a measurement or an implemented protocol. Record a declined pilot and
its dependent Docs extension as measured deferrals, never passes.

## Global-only gap browser control

`admin/e2e/interface-performance/global-gap-browser.mjs` is a prepared,
unexecuted standalone control for three actual product surfaces at both widths:
the rich Threads page/card, channel history and a reply panel's root/replies.
It reuses the shared fixture, browser, profiles and per-attempt request ledger.
The browser holds only existing SSE streams and emits one idless global gap;
the thread stream stays idle. No fixture application, provider, revision or
production transport is introduced. HTTP is controlled, so this supplies no
server/UOA/SQL authority or qualified latency proof.

The driver requires a production preview's externally recorded entry SHA-256
and product commit, verifies the served entry, and records evaluator/product
trees independently. It starts no server. After the separate rich-page rendered
RED and coherent correction, use the root-admitted final preview, for example:

```powershell
node admin/e2e/interface-performance/global-gap-browser.mjs --url http://127.0.0.1:6055 --product-revision <actual-built-SHA> --asset-sha256 <external-entry-hash> --profile standard --viewport all --evidence C:\Users\ondre\Projects\Nessie-evidence\performance-20261016\PERF-07\global-gap-browser-standard
```

Repeat with the recorded constrained profile. Each of six cells saves settled,
held-reveal, refused and fresh-restricted-reload screenshots, actual attempted/
completed/failed/pending network facts and fulfilled controlled-response bytes.
The injected stream's separate receipts identify that controlled boundary.
Old bodies must be absent while the owning reads are held and after 403/404.
The exact existing composer draft must survive (including when a withheld card
unmounts its composer), then restore into the real editor on a fresh restricted
reload. Scroll is measured on a real overflowing element, with an explicit held
frame assertion rather than a JSDOM scroll property. Failed cells/screenshots
must remain intact; source preparation or syntax lint is not a browser pass.

Coverage is controlled by toggling `inert` on the actual existing navigation
layer. This proves the covered-owner behavior, not that a real user action
covers the intended layer. Root must separately drive ordinary entry, nested
navigation/Back and draft/scroll flows and inspect every original screenshot.
The driver deliberately fails if there is no existing owning layer or physical
scroll range instead of inventing a fixture-only owner or accepting an empty
retention assertion. The independent local UI query receipts remain necessary:
current-page success must not release a dormant other page or a root/reply read.

## Actual owning-surface acceptance

The following are required after the dedicated real API/DB fixture and healthy
6054/6055 servers are prepared. They are not yet implemented browser scenarios.
The local rendered regression is useful preparation but does not substitute for
these desktop, phone and recorded constrained-profile flows.

1. Open a channel through Channels, enter an unsent composer draft and scroll
   its message history. Use actual nested navigation/Back and overlays to cover
   three retained readers. Observe page-specific polls over 60 seconds while
   global unread/session/revocation remain active. Known targeted current-record
   authority reads while covered remain necessary and must be counted.
2. Publish current content while covered, then reveal once. Check one entitled
   reconciliation and the original draft/scroll position. Pull on the visible
   phone page; both adapted and unadapted active readers on the actual team
   client must refresh, alongside legitimate global projections. Do not claim
   page-only pull savings from a partial observer inventory.
3. Hold current history, root-detail and reply reads after a gap while covered.
   Reveal before those responses settle: no old readable body may paint. A
   successful history read cannot release a separately held root/reply fence;
   their 403/404 responses must keep those bodies absent. Ordinary visible
   completion with a held full read must retain its valid feed, draft and scroll.
4. Start an incoming call through the existing joined channel call action.
   Exercise cold attach, reconnect, expired resume and a call beyond the replay
   cap. Verify current invite/member authority before dialog/body/sound. Hold
   Accept/Decline A, let A retire and verified B arrive, then settle A with both
   success and error: B remains actionable. Switch team/account while current
   reads are held and inspect the late-response frame.
5. Remove current channel/team/invite authority while a stream stays open.
   After the existing five-second team/resource window, previews stop; executor
   status custody remains checked on every event. Current selected A must not
   receive B through combined original user/channel/team scopes. Preserve auth
   control. Confirm one entitled reconciliation for uncertain legacy replay,
   valid delivered progress across truncation, and no invented event IDs.

Capture settled and held/refused frames, attempted/completed requests, bytes,
the exact generated local fixture IDs/row counts and canonical controlled-UOA
transport proof separately. Never persist tokens, database URLs or customer
content. Copy sanitized screenshots/results from Maxis into the durable local
PERF-07 evidence directory before asking for the parent's independent inspection.
