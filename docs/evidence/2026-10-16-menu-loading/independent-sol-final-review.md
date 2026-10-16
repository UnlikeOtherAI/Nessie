# Independent Sol review: menu loading

Review status: **blocked on UOA authority scope and unresolved final proof**.
No release approval is recorded here.

## D correction source review (2026-10-16)

Reviewed exact correction head
`ae09c717ea017948385063fb8db539f27ca2ae6f`, whose product change is
`164bb90e4a1518f3168ed338643428f59835728c`, through `git show` without merging D.
The review worktree was clean and fast-forwarded to accepted staging
`398f31d19` first. The later D head changes line endings only (`git diff -w`
against the product commit has no change). No test, compiler, server or browser
was run by this reviewer. Corrected-source focused tests/types and targeted
desktop/phone browser proof are pending; older `694df35e8` or `cc71d6c11`
passes do not verify this production correction.

No concrete new production defect was found in this correction. Source review
supports these changes, subject to the verification gaps below:

- `TaskDialog.tsx:64` now owns a `TaskDialogEditor` keyed by the actual task id,
  with a stable `new` key in create mode. Changing a closed empty editor to an
  existing task mounts that task's `useDraft` and autosave baseline from its
  real record before the Dialog's layout-focus effects can blur an empty title.
  It does not defer or weaken title validation. A same-id record refresh keeps
  the mounted editor and unsaved draft instead of remounting it. Create-mode
  persistence still uses the existing `draftKey`/`useDraft` storage path;
  no second draft store is introduced. Close/reopen of a task still uses the
  existing explicit open reset, and changing actual task id resets editor-owned
  state as intended.
- `ProjectsSidebarNav.tsx:112` declares ready when rows exist or the read
  succeeded. With no rows, an error uses shared error/Retry and an unresolved
  read uses shared loading. `buildProjectsMenuModel.tsx:133` emits the empty note
  only for successful-empty ready state. The directory doorway remains among
  loading/error items, and the shared renderer retains supplied rows. Known
  denial clearing remains owned by the previously reviewed canonical cache
  fence; a saved display row is still not a permission.
- `ProjectDirectoryPage.tsx:39` places retained-content refresh failure/Retry
  before `PageBody`, a shrinking flex sibling outside its overflow scroller.
  The inner QueryState suppresses only the retained-data error branch so rows
  remain visible. Cold/error reads still use the existing shared QueryState.
  This does not add a second directory implementation or a new UI action.
- The correction retains strict unexpected-route collection, caught React
  exception failure, typed fixture contracts, actual task URL/live GET/detail
  assertions, held transition/refusal/rollback/immediate-reload proof and
  absence-of-profile/body checks. It does not bypass a validation or replace
  the real mutation hook with a test-only writer.

Two concrete **verification gaps**, sent to D before its rerun, remain open:

1. `admin/e2e/read-cache/run.mjs:228` waits for the dialog/body before checking
   the title and manually focusing/Tab-blurring it. This checks the settled
   rendered title and ordinary blur; it does not deterministically drive the
   first layout blur before the old passive reset, nor create-draft reopen and
   same-task unsaved-edit continuity. `resetAutosave` clears `titleHeld`, so a
   later assertion alone is not a reliable oracle for a transient first-layout
   failure. Add a focused rendered lifecycle regression or explicitly retain
   those timing/continuity criteria as pending. Confidence: high (source order).
2. `admin/e2e/read-cache/run.mjs:167` checks the Retry bounding box after
   `Project 25.waitFor()`. Playwright visibility does not scroll an offscreen
   node into the viewport. No explicit final-row scroll or actual PageBody
   `scrollTop` assertion establishes the claimed scrolled-last-row condition.
   Deliberately scroll that scroller, verify nonzero offset, then check Retry
   remains in view. The production placement is correct; the existing assertion
   overstates its proof. Confidence: high (harness source).

These are evidence gaps, not claims that the corrected product failed. D's
focused verification and final integrated screenshot/full-flow review remain
separate gates. The UOA authority scope decision elsewhere in this report is
still unresolved and this source review grants no PR/release acceptance.

The first combined source review is pinned to
`8009233f5e7c9ed98b0ea9eab8448c453219c6bf` (MENU-A/B/C).
MENU-D source was separately inspected at `694df35e8`; its final accepted
handoff and the exact combined A/B/C/D tree remain pending. This reviewer ran
no compiler, tests, server or browser. Test results below are evidence reviewed,
not independently executed results.

## Findings

No additional product defect was found by this reviewer in the paths inspected
so far. A sibling review found that C's internal summary schema parse throws a
raw ZodError, which the global handler classifies as malformed caller input
(400). Invalid internal output must instead return 500. The correction at
`2bf926e5a684e3aa86c18079b95c9c92929d25c9` adopts the canonical shared
`parseOutput` helper at both ordinary/shared summary output sites. Its registered
API-handler regression checks malformed input returns 400 without reaching the
provider, while invalid internal output returns 500 INTERNAL_ERROR without
schema-detail leakage. This source correction is accepted; test execution and
types remain pending on the combined tree. This review does not accept that tree
or replace its required verification.

Selected-team revocation is also under investigation and blocks final review.
At the staged A/C source, `api/src/services/request-admission.ts:144` accepts a
fresh allowed organisation response without applying `externalTeamIds` to the
selected local team. `admitsUoaSelectedTeam` exists but is used only by voice
credentials. Existing request-scope revocation tests change the upstream HTTP
status to 403; they do not cover a 200 response retaining organisation membership
while removing the selected team. This is not evidence of stale receipt reuse.
The next request can fetch fresh UOA facts and still miss the team gate.

Downstream checks do not justify dismissing the gap: ordinary conversation agent
access checks live team membership, but its system-agent home-DM fallback uses
local room/member predicates. Knowledge's user space viewer validates org/user,
loads the selected team's resources, and sets base entitlement without checking
that team against live `teamIds`. Disclosure basis denial protects page content,
but the Finder root still assembles/provisions folder metadata. The exact sibling
repro and the owner's correction/regressions are pending; no tested exploit or
specific disclosed fixture row is claimed here.

The central correction `b841295057f6e5515d911fe7a9f98cfa9e9e11da` and policy
regression `effa140ec5b8c636b05bdd284ab23bdc6b3ba172` correctly reuse the existing
selected-team helper before directory assembly and route execution, within the
receipt-retiring try/catch. Their ordinary bound-team rejection, restored fresh
membership and global-refusal cases are meaningful. Execution remains pending.

**Blocking policy conflict:** the helper's local `team.organizationWide` bypass
is not an organisation-administration scope. It grants an actual selected team
from organisation membership. Current bound creation does create a real UOA
team first (`uoa-org-provisioning.ts:createUoaTeamTeam` and
`team-provisioning.ts:743`), then stores its external references. The old
`team-model.md:160` statement that nothing is written upstream is incomplete;
it must not be used to claim every such team is synthetic/unbound. Legacy
missing-binding inventory remains unknown.

The proven conflict is local membership expansion: `organization-wide-teams.ts`
writes team/anchor memberships from organisation members;
`uoa-roles.ts:303` retains them when the exact UOA target is absent;
`actor-context-switch.ts:152` and the remembered session override permit a
different credential team. The proposed admission helper codifies this bypass.
The inspected UOA revision supports real team/member APIs and OPEN_TO_ORG
self-join, but no automatic-all-org policy was found in its public team contract
or effective-roster implementation. Self-join is not automatic membership.
The user's sole-authority instruction takes precedence over the older local
rule. A positive test of the local flag is not acceptance authority.

The existing [authority-debt plan](../../plans/2026-10-13-uoa-identity-authority-debt.md)
now contains the exact two-repository source trace, bounded strict-roster versus
native-UOA-policy alternatives, checkbox phases, affected paths, inventory,
session recovery, idempotent cutover and deployment/rollback gates. Root/user
scope decision and execution are pending. No production API, migration, test
or deployed capability is claimed by this planning work.

The source assessment used clean local UOA commit
`ab432f1d5c75b4ea01cc82e8decb832efb19e360`, read-only. The bounded decision is
strict fresh UOA target-roster admission with the necessary access/session
migration and reachable recovery (automatic behavior changes), or a native
UOA-owned all-org policy first (automatic behavior preserved). Neither includes
an unapproved whole-dataset cleanup or silently treats OPEN_TO_ORG as automatic.
No production dataset inventory has been performed.

## Authority and architecture

- `api/src/services/request-uoa-read.ts` binds a private receipt to the exact
  actor object, actor type/id, effective user, organisation, selected local team
  and delegated identity. `packages/runtime/src/uoa-org-me.ts` additionally binds
  subject, external organisation/team, credential epoch and transport. A retired
  receipt refuses reuse. Admission creates receipts only for opted-in finite
  GET/HEAD routes; rejected admission retires immediately, and the global auth
  hook retires successful/downstream-failed requests at `onResponse`.
- These opaque object-keyed receipts are finite request bookkeeping. They add
  no identity lookup, TTL authority cache, durable profile/membership store or
  write/job authority. The separate existing in-flight coalescer removes entries
  after the live UOA read settles. Its documented freshness limit is one bounded
  UOA request round trip. Existing server identity-mirror migration debt remains
  separate and is not represented as resolved.
- `createKnowledgeAccess` resolves canonical organisation-wide live entitlements
  and passes the selected local team to the space/disclosure viewers. The
  entitlement resolver has no local-team input. The summary route retains the
  policy gate and live space/team access before listing.
- `listNativePageSummaries` batches every historical version's basis/source
  proofs before admitting unversioned metadata. Restricted published projections
  retain exact grant/source revalidation. Ordinary rows hydrate no version body;
  the exceptional published caption path reads exact published bodies and then
  strips all bodies/storage refs/comments before the summary schema boundary.
  Full editor/history readers retain their strict integrity path.
- Root provisioning batch-loads existing project spaces and uses the existing
  locked ensure only for missing folders. Agent repair uses the canonical
  selected-team/private-agent predicate with an id-only incomplete-marker read;
  failed incomplete repair stays retryable rather than being silently marked
  complete.
- The Channels summary and rich reader share selection, entitlement, ordering
  and cursor code. The summary omits message/run enrichment while retaining
  unread aggregation and ticket/document references. It does not introduce a
  second authorization predicate.

Unresolved UOA authority debt: `api/src/services/comms/conversation-list.ts:69`
still reads `User.displayName` for assigned-person labels (selection at line 71,
mapping at line 87). The same read existed in the original list implementation
at `95fa0a386:api/src/routes/customer-comms-conversations.ts:139`; this change moves it into
the extracted list operation and starts it beside independent reads. It adds
no durable mirror write or fallback. This remains contrary to the intended
single-authority architecture and needs the API-backed profile refactor and
immutable migration in [the authority-debt plan](../../plans/2026-10-13-uoa-identity-authority-debt.md).
It is explicitly unresolved maintenance scope, not a claim that repository-wide
identity migration is complete. Any expansion of those durable mirrors would
block this change; none was found in the reviewed diff.

## Preliminary MENU-D review

At `694df35e8`, saved reads use explicit schemas which strip nested unknown
fields. They retain product metadata/stable references, not UOA profiles,
membership/hierarchy records, permission facts, arbitrary bodies or provider
payloads. Scope is an opaque digest of live admission context; it is not used as
an authorization grant. Legacy unscoped and all-team v1 files are purged.

Known canonical refusal synchronously deletes the disk receipt, cancels family
reads without reverting to their previous successful data, and clears canonical
and derived data before deferred writes. Board refusal conservatively retires
the same project's task family and aggregate/listed/search families, preserving
unrelated dedicated project reads. The projection effect checks current source
state before publishing captured data.

`optimistic-task-status.ts` captures only arrays actually patched by a transition.
Rollback requires the same Query instance, installed optimistic data and
post-patch `dataUpdateCount`; a newer deeply equal successful read therefore
outranks the older mutation. Reviewed regression code exercises a real held
mutation, refusal, mutation failure, held/transient refetch, disk flush and
immediate reload, as well as ordinary rollback and unrelated project survival.
The saved epic transform discards the API's potentially body-derived display
title and derives a title only from an actual saved card title.

## Representative visual review

The integrator reviewed the complete submitted inventories. This independent
review sampled these committed final images rather than repeating that work:

- `MENU-A/desktop-refresh-held.png`: retained conversation rows, unread and
  ticket/document grouping remain visible.
- `MENU-B/inbox-transient-refresh-failed-390.png`: refresh failure and Retry are
  visible above retained mobile rows.
- `MENU-C/project-docs/ensure-pending-390.png`: explicit initial loading state.
- `MENU-C/project-docs/retry-1280.png`: error/Retry and error footer, no false
  zero-item result.
- `MENU-C/project-docs/readonly-390.png`: neutral empty copy without a forbidden
  creation instruction.

These frames show deterministic fixture UI, not production latency or live
provider authorization. Their supporting manifests/assertions establish the
fixture and source boundaries. Earlier false-zero and failed harness frames are
diagnostic attempts, not accepted final evidence.

At root's request, this reviewer also audited every remaining D browser
assertion after the restored-board step at `2a8a269379731c2d0e253b8b8d35ac9d84154bae`.
One concrete harness mismatch was sent directly to D: the post-503 exact Close
button locator matches both the Dialog header close control and TaskDialogActions
footer Close. It must name the intended control before replay. The remaining
Cancel confirmation, service-unavailable alert, held/live task detail, Back,
unknown-assignment loading/error, directory paging/refusal and changed-person
scope assertions were checked against the renderer, fixture and English locale.
No second concrete locator gap was identified. This is a source audit, not a
browser pass.

## Brief fulfilment and remaining gates

The existing Channels, Clients, Projects/board and shared Finder doorways are
the intended owning surfaces. No extra product surface is required by this
review. C's scoped loading correction chooses the scoped combined read instead
of the disabled organisation-root read and retains valid loaded content during
background fetching.

Required before final acceptance: accepted D evidence and integration; source
review of the exact combined tree; focused combined types/lint/translations,
tests and desktop/phone journeys; truthful completion-ledger reconciliation;
then the single final PR's green required checks, merge and safe cleanup.

The original user's particular empty-on-reload cache miss remains unreproduced.
The baseline restored names while list responses were held. Account for this
limit explicitly; do not claim its original cause was proven. The intended
restoration behavior still requires the final held-response journey.

Repeatable same-host before/after latency baselines remain incomplete, including
C's separate root/tree/Latest baseline. The reported A samples are noisy and do
not establish a latency speedup. B's synthetic provider call reduction and C's
query/body/wire measurements establish removed work within their fixtures, not
production speed. Do not silently check those measurement boxes or claim all
performance criteria passed.

The published-caption body exception is a documented correctness constraint,
not a zero-body database claim. PERF-04 EXPLAIN/index work, further caption-body
byte accounting and the bounded dashboard recent-pages metadata migration are
explicit sibling follow-ups after adoption. PERF-09's teamOwnedOnly selector
also belongs to that sibling effort. These are not concealed blockers for this
PR, and this PR does not complete them.
