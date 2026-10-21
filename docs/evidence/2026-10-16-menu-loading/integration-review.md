# Integration source review

The independent Sol integration worker reviews and verifies from the exclusive
`menu-integration-sol` worktree. Root coordinates acceptance and final delivery.
This record distinguishes inspected source from executed runtime proof.

## Accepted Clients correction

MENU-B head `e383f84b83a2bf93b28133fad6dacaec3c9abc4e` was reviewed and merged
without conflicts as `4787c020ccbb4fdd04f6069227dfd0184b7f7f13`. All source,
assertion and translation changes were inspected. All 34 final images were
opened individually and their manifest hashes verified. The exact findings and
adopted wording/flow decisions are in [the visual review](lead-visual-review.md).
Root accepted this handoff. Final integrated checks remain pending.

## Request lifetime classification

Reviewed the MENU-A implementation against `main`'s API architecture standard
at `9f9e25f79`. The operation owner is runtime's `readUoaOrgMe`; HTTP admission
creates an opaque receipt only for explicitly opted-in finite GET/HEAD reads.
The API receipt keys an exact actor object, checks actor/effective user/local
organisation/team/delegated identity, and delegates to runtime's subject,
external organisation/team, epoch, configuration and transport binding.

These private WeakMaps bookkeep an admitted request's lifetime. They provide no
id lookup, iteration or cross-request permission authority. Admission failures
retire immediately; the actor is attached before response assembly so the
global `onResponse` hook also retires downstream failures. Retained scopes
refuse later reuse. Writes, upgrades and streams are not opted in. Existing
in-flight coalescing ends when its request settles. Source/grant checks stay
independent. Services introduce no route imports or Fastify policy types.
No generic dependency-injection or authority-store refactor is warranted here.
Runtime behavior is established by the focused tests, not this source review.

## Pending Documents and Projects handoffs

Read-only review of MENU-C `ff668dc16` found the intended work removal: batch
existing project spaces, ensure only missing spaces under the existing lock,
and query incomplete canonical repair markers with the existing entitlement
predicate. Summary reads retain every historical basis/source proof and the
existing released-body grant/source recheck. Ordinary version bodies are absent;
the selective published-caption exception is measured and never serialized.
The full reader/editor/history boundary remains separate. C's scoped admin
gates must coexist with D's generic saved-read gates during integration.

Read-only review of MENU-D `48633c521` found explicit full-or-saved display
types, exact paged directory key/envelope matching, recursive schema picks,
legacy-file purging, a hashed live scope and unchanged-query write deduplication.
Refusal removes disk bytes before an unrelated mutation ends, cancels family
reads without rollback, and clears derived data. A passive-effect identity
guard prevents an obsolete projection from reviving refused data. Tests cover
late responses and explicit retry recovery. Saved cards keep navigation by id
while drag/edit and unknown external-assignment filters await live facts.

The review found saved epics reused a summary whose `title` producer falls back
to `purpose`, documented as an excerpt. D corrected this in `06e3d0a7f`: the
saved schema omits the API title before parsing, derives a title only from a
matching saved card's actual product title, and otherwise keeps it unresolved.
The explicit display union uses translated loading text for that case while
retaining hierarchy/progress. The new test rejects a body sentinel and checks
the real JSON round trip. This source correction is accepted; its final
executed checks, browser evidence and C/D's remaining handoff deltas are pending.

A later independent review identified a separate same-team refusal race in
`useTransitionTask`: it snapshots all task queries, including untouched board
objects, then unconditionally restores them when the mutation fails. A 403
between those steps can therefore be undone. D owns the correction before
acceptance. It must capture only actually patched matching arrays and refuse
rollback after query retirement, refusal or a later server write. Query/data
identity alone is insufficient when React Query structurally shares a deeply
equal successful response; the receipt must also detect that newer write.
Normal failed optimistic changes must still roll back. No no-revival criterion
is complete until the real mutation lifecycle and immediate-reload regression
pass on the corrected integrated tree.

Integration also wraps three inherited overlong lines in MENU-A's summary
test without changing behavior. Scoped ESLint passed for that file and the
already-corrected Channels browser runner. Full changed-file lint remains part
of final integrated verification.

## Documents staged acceptance

MENU-C evidence head `02b7769af14eba42d9c15629334e31f13f043996` (PR #1374)
is staged as merge `5724eb53ab28abd233bc909625070712712f0c4a`. Final status
product is `8b685bd7e`, targeted harness `299bd47da50e2a445d9bf520e99dbd25dfb0d42c`.
All 54 accepted PNG hashes match the final manifest. The original 50 images
were opened, then all six targeted status frames were inspected; unchanged
read-only frames retain their prior hashes. The false-zero footer is corrected:
scoped initial reads now show their pending/error state, while actual successful
empty reads retain zero. The known-bad frame is only forensic evidence.

Source and assertions preserve full reader/history contracts, canonical-space
creation, recovery receipts and live authority. The isolated API 39 tests,
knowledge 2 PostgreSQL tests and 24 focused admin checks report zero skips at
their documented per-check revisions. Final-source typecheck and full combined
runtime verification remain open. Root/tree query-count evidence exists; no
separate Latest latency baseline is claimed, so that baseline checkbox stays open.

## Evidence and limits

The Channels runner now verifies `/@vite/client` in its first actual
Playwright-loaded document, matching the reviewed Projects harness boundary.
The shared `startAdmin` full-HTTP readiness check remains. The redundant
post-Chromium Node fetch was removed without adding a retry, fallback or ignored
exception. Controlled Projects diagnostics returned healthy responses through
pooled and independent requests and did not reproduce the earlier reset; its
cause remains unproved. Final browser navigation and application assertions
remain strict.

The prior successful A+B integrated browser output at `def2ae6b0` is preserved
unchanged in [INTEGRATED-A-INITIAL](INTEGRATED-A-INITIAL/manifest.json). It does
not replace the final combined-tree run. No production latency gain is claimed.
The original session-specific cache miss remains unreproduced; actual paged
Projects restoration and saved-read lifecycle regressions are independently
testable. PR attachment was attempted for #1372, but the app backend returned
that its attachment tool was unavailable; root owns the final attachment.

Output validation correction: adopted the exact canonical parseOutput primitive from 93a5c5b26 in api/src/lib/api.ts and applied it to both new C summary output sites. Strict DTO/body exclusion is unchanged. Added real-handler HTTP coverage for internal invalid output 500 and malformed query 400. The real-handler regression executed successfully in the staged 398f31d19 API gate; unchanged output handling was retained during D integration. Scoped ESLint passed for all three changed TypeScript files.

Selected-team admission correction: the existing HTTP proof only covered upstream 403, while upstream 200 with an empty live team list could retain route admission. Central admission now reuses admitsUoaSelectedTeam before buildMeResponse or route execution, retires denied proofs, and retains the existing organisation-wide exception provisionally; that exception is not accepted policy. Required SessionTokenClaims.team means no org-only human-token shape is introduced. Local and delegated/device paths are unchanged; no migration or durable identity copy. Real HTTP coverage now includes removed membership despite stale team_roles, next-request restoration, organisation-wide control, and global revocation. Scoped ESLint, staged API/admin types and focused regressions passed. Final release remains blocked by the unresolved authority decision, regardless of those passes.

Release blocker: both independent reviews confirmed that the helper's existing organisation-wide exception represents an actual content team, not an administration scope. Correction after tracing current provisioning: materializeOrganizationWideTeam receives the real UOA-created team external binding, so not all organisation-wide teams are synthetic or unbound. The old standard saying nothing is written to UOA is stale. The unresolved issue is admission trusting a local organizationWide flag plus organisation proof without fresh UOA membership-policy confirmation; legacy unbound inventory is unknown. Root stopped identity implementation and acceptance of b84129505/effa140ec pending a reviewed API-backed migration prerequisite plan. No compatibility fallback, recovery exemption, migration or final merge is authorized. Performance integration and verification preparation may continue; final main PR remains blocked.

D visual handoff review (not acceptance): all 56 all-proof PNGs at evidence HEAD106571736 were opened individually. All128 manifest artifact sizes/hashes matched; manifest SHA2568A86A512B4ADB018600D5BDCBECC71532926263D081916CDFC315C28D416017A. Held five-agent title/order and safe cards/refusal/rollback frames were coherent. Four findings prevent accepting that inventory: directory refresh Retry is below the long scroller; valid existing title shows a false required-title warning; unresolved sidebar declares no projects; phone cold frame is dimmed mid-transition. D corrections164bb90e4/01c1b6c0f address notice placement, keyed editor initialization and shared sidebar pending/error state. Source reviewed; corrected exact runtime proof remains pending. Old unkeyed editor deterministically failed the native first-layout blur oracle with empty title. The first corrected attempt stopped earlier at create-draft locator, so no corrected desktop/phone pass is claimed. New final evidence must replace affected frames and demonstrate create-draft reopen, same-task live-refresh/edit continuity and viewport-visible Retry after actual scroller movement before staging acceptance.

Final D disposition: all four historical visual findings above were adopted and resolved by production01c1b6c0f and exact final evidencef2a427f04. Deterministic old-code failure plus fixed first-focus, create-reopen, same-ID canonical refresh/local draft continuity and real scroller/Retry proofs passed; independent review accepted integration only. Clean merge0aa6aa545 and report03c580731 preserved every B/C gate and schema export. Integrated local follow-up then passed250tests0skip,11scopedtype tasks, all A/B/C/D ALL and targeted editor journeys at both widths. Current proof is INTEGRATED-FINAL; historical rejected frames remain diagnostics. No new rendered defect was found. UOA scope and required CI/final workflow remain open.
