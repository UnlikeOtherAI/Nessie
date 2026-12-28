# Live invoice draft surface

This is the P2 user-surface handoff, based on clean revision
2a43cc50f9fdd876c4a41e88b7da7cec039c3309 in the exclusive worktree
C:/Users/ondre/.t3/worktrees/Nessie/t3-3a6e2164, branch
t3/finance-drafts-user-surface. The coordinator owns integrated acceptance,
package checks, rendered journeys, screenshots, the UI skill's independent
visual review and manual use. No P2 completion or central acceptance case is claimed here.
The final child report supplies every scoped commit SHA and remote equality.

## Home and doorways

Finance home and its live menu open /finance/live/drafts. The same inventory
accepts no client restriction or the complete authorityBindingId/nativeObjectId/
nativeRecordId filter. Filters and keyset cursor history are URL state; names,
commercial fields and document content never enter the URL. Each row opens the
stable /finance/live/drafts/:draftId editor through useOpenRoute. Specific draft
routes and surfaces precede the reserved live catch-all. Malformed live routes
cannot enter the authored demonstration renderer. Demo inputs remain untouched.

The existing ClientFinanceContext offers retained draft re-entry independently
of current CRM resolution. Its exact reference opens the same filtered inventory;
a Clients-hosted context can also open the team inventory when current CRM is
unavailable. The resolved Clients context supplies its exact filtered doorway.
New intent from an exact filter preserves that reference locally, then resolves
its current permitted role through the Finance client API before accepting it.
Creating a new local intent first writes and reads back its stable ID; storage
refusal prevents navigation into an unrecoverable new document.

Inventory and detail depend on Finance View, not CRM discovery. Retained legal
names are document content, never labels substituted into current CRM views.
Current CRM denial is shown beside the retained document fields without hiding
a Finance-authorised document. Finance capabilities control action visibility;
the existing API independently reauthorises every operation. No Finance grant
implies CRM creation, issuance, delivery, payment or financial meaning.

## Shared read and editor interfaces

The client list, document filters and draft party picker share the same directory.
In the web draft journey, expire the next results page. Retry must reload page one
without the expired cursor and keep the search if the source is unchanged. Refuse
the next selected record as unavailable. Choose client must reopen the picker in
place, without changing the filter, navigating away or saving a draft. A changed
directory requires a fresh selection before any reference can be applied.

facades/finance-page-read.ts exports useFinancePageAdmission and
useFinancePageRead<T>. The client facade preserves useFinanceClientAdmission as
an alias and preserves all existing public client hook signatures. The extracted
implementation keeps its original private query namespace, no persisted results,
25-second renewal and 30-second request-start expiry, visibility/focus handling,
covered-layer retirement, generation checks and action canUse fence. It is one
shared page-read facade, not an additional identity or authorisation framework.
The admission result additionally exposes the structural principalId.

facades/finance-drafts/reads.ts exports useFinanceDraftCapabilities(enabled?),
useFinanceDraftInventory, useFinanceDraftRecord and draftFailure. Every result
validates its strict shared contract and selected org/team; detail also checks
its exact ID. Canonical typed CRM failures retain the existing source-state UI.
A receipt-only recovery doorway may survive a missing/deleted detail, but cannot
render locally retained commercial content as though the detail authorised it.

facades/finance-drafts/model.ts owns DraftBufferSchema, DraftAttemptSchema,
DraftLineBufferSchema, emptyBuffer, emptyContent, entered, draftPath,
draftFilterPath, sameAttempt, reviveBuffer, lineBuffer, newLine, fieldText,
buildDraftContent, replaceParty, commercialFields and addressFields. The browser
buffer retains incomplete amount/line/date/address text separately from strict
server content. Building content succeeds for the complete proposed change or
refuses it; no invalid line is dropped and no decimal becomes a number. All
editable paths are explicitly allowed, including on local recovery. Existing
accepted line/component IDs and field/file/CRM provenance survive unchanged.

useDraftEditor and financeDraftStorageKey reuse useDraft/draftKey and verified
lib/draft-storage. The buffer is scoped by the existing principal/org/team/API
content key. New words and party selections can change while an immutable attempt remains separate. Receipt reconciliation preserves those newer working fields and party references; it never restores the old attempted party over a later selection.
A stable UUID key, draftId, expectedRevision, operation and exact parsed body are
stored and read back before PUT/DELETE. Failed required local storage keeps the
buffer and prevents the effect. An outcome check is read-only and remains usable
without write rights. Null receipt permits retry of that original exact attempt;
it is not a claim that a future external effect was not applied.

Success reloads current detail, rather than adopting content from an old receipt.
A competing revision freezes automatic writes. Explicit continuation starts from
the current saved content only after preserving the previous local buffer in a
separate verified scoped recovery entry. Previous words remain readable for manual
copying; they are never automatically merged over another tab or another party.
Deletion uses current Revoke and the shared deliberate-action dialog from the
header More menu. A tombstone cannot be recreated. Late mutation/read callbacks
check admission, request-start age, mounted lifetime and team content before
painting or dispatching a subsequent effect. No other principal's local evidence
is cleared.

## Document controls and provenance

The editor uses ScreenHeader, FinanceHelpLayout, PageBody, Section, FormField,
FormControls, TabBar and the shared overlay/navigation framework. Parties,
Document, Lines and Linked evidence are URL-backed panels; inventory uses
DataTable with PaginationFooter inside PageFooter. Header/native titles are
generic. Protected controls/results use data-nessie-private; no structured
Finance assistant tool or model-context payload is added.

Bill-to is an explicit business/person. Payer is independent and optional;
delivery contact is independently a person. No affiliation chooses a debtor.
Service address and issuer commercial intent are explicitly entered. Currency
starts absent, lines empty, commercial fields empty. Line quantity, price,
discount and tax choice are all explicit. Exact preview displays only accepted
server values; it never computes money in floating point or asserts legal tax
admission. Current permitted CRM name/contact values can be copied only by an
explicit action. Historical/typed fields are never silently refreshed. Changing
a party removes that party's old field edits and provenance.

FinanceDraftClientPicker adapts the existing CrmRecordPicker control to the
canonical Finance client capability/search/resolution API. The integrated useFinanceClientCreateAdmission hook reads the canonical
create-admission endpoint and validates current principal, binding, native object,
role and source/schema observations. Allowed and approval-required observations
may open the canonical form while the shared request-start lease is current.
Denied, unsupported and unavailable responses withhold the action. The native
CRM endpoint still needs publication and authenticated create-return verification.
The prepared adapter hosts CreateCrmRecordDialog with explicit native scope,
preserves Finance intent before covering it, explicitly closes on returned ID/
scope and re-resolves the exact result through Finance under current binding.
It never accepts a name as identity or bypasses the canonical form's durable
create/confirmation/approval/recovery behavior. Late callbacks are fenced.

## Linked evidence and remaining canonical seams

The coordinator verified the additive metadata interface on Maxis at
0425aaf82a: GET /api/finance/drafts/:draftId/files/:attachmentId/metadata returns
AttachmentRecordSchema.pick({ id, filename, mime, sizeBytes }).strict().
DraftEvidence uses the shared private page-read facade and checks the exact
attachment ID. Downloads use downloadAuthedPath with the authenticated draft
byte path and metadata filename, never a permanent storage URL.

The canonical AttachmentViewer supports the downloadPath override and privateContent
marker for protected portalled filename/content. That seam passed the separate
ordinary/private portal journey. This draft surface currently offers authenticated
downloads; any preview must reuse that canonical private viewer.
The integrated [evidence doorway](finance-draft-evidence.md) chooses a ticket
through its canonical human reader and accepts a current stored-file reference
after a fresh one-ID ACL query. Other supported holder types still need host
selection adapters. No Knowledge copier, bare-upload action, invented
teamId, raw attachment-ID form or disabled placeholder was added. The backend
continues to enforce original source-file access independently of Finance View.
Already delivered bytes cannot be recalled.

## Focused verification handoff

The worker has no heavy resource reservation. The following are authored and
UNEXECUTED through their supported package/UI interfaces:

- admin/test/finance-drafts.test.ts: ten pure input, provenance, independent-party,
  exact-body, restore-scope and path-injection evaluations. Proposed parent unit
  alias: node scripts/run-tests.mjs unit test/finance-drafts.test.ts.
- admin/test/finance-drafts-ui.test.tsx with finance-drafts-ui-fixture.tsx: twelve
  local-only component evaluations for verified persistence before dispatch,
  response loss, View-only recovery, immutable original bodies, old receipt vs
  current revision, CAS, deletion, key refusal and hidden/team/pilot retirement.
  Parent UI alias: node scripts/run-tests.mjs ui test/finance-drafts-ui.test.tsx.
  Never include this component suite in CI or the ordinary unit command.
- admin/e2e/finance-drafts/run.mjs with fixtures.mjs and journeys.mjs: real router/
  shell at desktop 1280 and phone 390; home/inventory/new/existing/filter/paging,
  independent parties, historical/current-copy behavior, incomplete amount reload,
  storage refusal, exact receipt recovery, competing-tab CAS/tombstone, View-only,
  source-file denial, request-start expiry, seven locales/long names/200% zoom,
  keyboard focus, private observation and native safe titles. Run locally only:
  node e2e/finance-drafts/run.mjs, with CHROMIUM_PATH where needed and an absolute
  EXTERNAL FINANCE_DRAFTS_SHOTS_DIR. The runner rejects child ..evil paths,
  supports Windows cross-drive directories, waits for an actual state before
  each capture and records revision/host/completed/failures even after failure.
  Unknown Finance reads throw; inherited shell unknowns stay in unhandled and
  fail the run. No screenshot belongs in Git.

Existing P1 fixtures now answer GET /api/finance/drafts/capabilities explicitly
and assert drafts.contextHint on changed client context states. The earlier
FinanceLiveClients search-admission correction remains integrated.

Required but not yet executed: package build/typecheck, translation/navigation
and focused gates, all component/browser tests, exact new-create callback flows
once native create admission lands (including cancel/denied/required/unknown/
late outcomes), hidden/covered/principal and resumed-tab browser matrices, actual
source-file metadata/byte revocation flows, screenshot review, naive-person
manual main/recovery flows, native bridge runtime and physical-device evidence.
The fixture does not establish real provider permissions or financial/legal
correctness. Native source/build inputs are unchanged; no native build is needed.

## Worker evidence and changed states

On Windows, this assigned source passed 11 bounded direct pure-source assertions
using Node stripTypeScriptTypes with the existing npm Zod dependency. They checked
absent defaults, exact incomplete amount retention, all-or-nothing content,
explicit party replacement, cross-scope restore refusal and path-injection refusal.
No package suite, compilation, DB, server or browser was started. Bounded syntax
and exact-config lint use read-only npm parser/linter dependencies, never another
checkout's built workspace outputs. Final checks: 24 changed TypeScript/TSX files passed syntax parsing and exact-config ESLint (zero errors/warnings); all three authored browser modules passed node --check. git diff --check passed, and seven-locale key parity confirmed 111 keys per catalog. These checks do not establish a package build or rendered behavior.
All code files remain below 500 lines. All seven finance catalogs have the same
111 new keys. Central evaluations.md/build-progress.md remain unchanged.

Changed rendered states requiring coordinator evidence are Finance home/menu,
client-context draft doorways, draft inventory/empty/filter/page, new/existing
editor panels, explicit current-copy state, invalid local text, required-storage
refusal, pending receipt/check/retry, View-only/read failure, conflict/current
version/previous words, deleted/gone, and linked evidence available/denied.
Capture only materially changed states, matching actual base/final revision,
theme and viewport, with desktop/phone pairs in the final parent PR.

Source self-review covered current principal/team/pilot admission, private DOM,
no stale current CRM fallback, no duplicate identity store, no assistant content,
all-or-nothing exact intent, immutable attempts, no key/ID replacement on failure,
current-version reconciliation, explicit conflict recovery and permanent deletion.
The user capability remains unaccepted until the coordinator runs the required
manual, rendered and package evidence. No central case was checked.

The headless draft journey also exercises the actual header Delete draft → Cancel → confirm → persisted tombstone/reload path on desktop and phone. It captures View-only, invalid/explicit filter, revoked access and both original-file refusals in addition to recording their assertions. These additions require execution at their implementing revision; earlier browser-7 evidence does not cover them.

Field hints call out copied Clients values and transcribed file values. Ordinary entered fields, including empty fields, do not repeat an Entered document content label. Their stored provenance remains unchanged.

The generic draft buffer is owned by admin/src/hooks/useDraft.ts; all composers and editors use that one unchanged implementation. Finance page admission is owned by providers/useFinancePageAdmission.ts, which combines the current viewer, selected-team generation, rollout and covering-layer observation. The public finance-page-read facade retains its exports and request-start lease fences; facades do not import the navigation framework.

The party picker derives its page count from the actual next cursor. A complete one-page result uses the shared footer’s ordinary hidden state, rather than displaying Page 1 of 2 beside disabled controls. The existing new-intent browser journey verifies that state before selecting the exact client.

## Native-start visual follow-up

The review disposition tracks every finding without changing the original review. Canonical draft validation now supplies field-associated errors and first-error navigation. The same complete parse still gates every save; incomplete decimals, missing discount/tax and dates stay exact local input. Shared body buttons can wrap at phone widths.

Storage failure is separate from the semantic editor state. A failed recovery-copy write leaves a conflict frozen; Try saving again verifies persistence before retrying the original immutable attempt or continuing from the current version. The previous-copy continuation appears before the long read-only fields. Known tombstones show Back to invoice drafts while preserving unresolved local evidence. Payment terms uses the shared multiline control. Fresh Maxis unit/component/browser and image review results remain pending.

At 51ad088817 on Maxis, 12 input cases, 17 local UI cases and all 16 admin semantic tasks passed with zero skipped cases. The browser run failed first-error focus after a retained route transition: deterministic field IDs selected a covered editor. Editor-instance IDs now prevent that collision; the same real-router assertion remains required. The failed revision/logs/screenshots are retained in draft-review-18 and are not acceptance. Address errors also map to the actual second-line input when a blank first line is omitted from accepted content.

The da38483c4b UI-only Maxis rerun passed 13 input and 17 component cases and semantic types but still failed cross-tab error focus. Instance IDs alone did not resolve the transition race. Focus now waits for the URL-backed target tab to commit before resolving its instance-specific control; a local-only two-editor regression exercises tab publication, distinct IDs, ARIA association and exact invalid input. Browser rerun remains required; neither failed manifest is accepted.

At 23a8340976 on the UI-only Maxis branch, 13 input cases, 18 local UI cases (including retained-instance focus) and all 16 admin semantic tasks passed. The browser completed 53 entries, including desktop/phone validation, storage/receipt recovery, conflict, header deletion, evidence, View-only and expiry, then stopped because the locale loop still queried the old translated Legal name label. The selector now uses the translated Name on this draft key and asserts enlarged-page overflow. Rerun only the browser suite for this harness correction; prior failures remain preserved.

The bfed48d83a UI-only browser rerun completed all 60 entries with zero failures, including every locale/zoom/native-title case. Its admin tree matches the integrated 27f82302ac source; native ledger/API/schema verification remains separate. Root inspected desktop/phone invalid-field feedback, storage retry, conflict continuation placement and permanent tombstones. The journey now additionally clicks continuation under a recovery-storage failure, retries verified storage, opens the separate previous copy and asserts that the competing saved text stays current without another write. These newly extended browser cases and their fresh image review remain pending.

The independent 55-image follow-up is integrated. Its minor F01/F02 wording is adopted in seven locales: Check save status, Your unsaved changes and Continue from saved version; previous-copy names identify their unsaved scope. Read-only party descriptions and the introduction no longer give editing instructions; disabled names retain provenance but suppress the editing helper. F03 is fixed in the canonical FormField with content-start, keeping same-row controls top-aligned when helpers or multiline terms differ. Fresh component/browser/layout evidence remains required, including the four added continuation states and lower controls at 200%. The unchanged same-name file-selection issue remains open.
