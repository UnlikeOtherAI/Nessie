# Production follow-up after PR #1162

## Release

PR #1162 merged as `18bb2f355c65903f1d0abc18df25ce84ee63872e` after all twelve
required checks passed on `a39fd0309da5d0a374c71dbf2dc71a54580b4a7e` (CI
`37784443615`, Desktop CI `37784443056`). Deploy `37789203930` selected that
exact main commit through the normal verified-tree gate. The primary checkout
was clean on main and fast-forwarded to the merge. Deploy completed successfully. Independent SSH inspection confirmed API, admin
and web healthy and worker running on the exact `18bb2f355` image tags; the
public `/api/health` endpoint returned status `ok`.

The runtime changes and fixture proof are documented in
[document results](../fullsend-document-results-2026-10-08.md),
[personal memory](../fullsend-local-memory-completion-2026-10-08.md),
[to-do lifecycle](../agent-todo-lifecycle.md), and
[research cards](../deepwater-progress-card.md).

## Scope and evidence

Use FullSend and the configured DeepSeek V4 Flash researcher. Root-authored
ordinary prompts remain distinct from manual UI verification. No further paid
DeepWater job, external messages, HubSpot write, or Sentry write is authorized
by these probes. An old saved document is not evidence of repaired future-save
metadata. Prompted recall is not spontaneous memory use.

Three additional clean, merged worktrees and their matching remote branches
were removed: context-concurrency, managed-context-repair and provider-admission.
Together with the preceding cleanup this is sixteen completed worktrees and
fifteen matching remote branches removed; the other historical remote was
independently confirmed absent. Evidence-bearing worktrees and the active
session/team investigation remain preserved. Cleanup is not yet complete.

## Live running-step mark

The existing handover instance `c686bd8e-7415-48ee-bcfc-165409b826fc` retained
one completed, one running maintenance review and three pending steps across
deployment. Its owning To-dos detail now renders the shared accessible Running
mark with computed SVG animation `spin`, duration `1s`. Arrivals show a tick;
room-readiness and the two untouched steps have static pending marks. The
conversation card independently shows the same animation and truthful Open
status after loading. This is actual production CSS and saved data, not a fixture.
Screenshot: `fullsend-evidence/handover-live-detail-spinner-18bb.png` in the
external task artifact directory.

The detail's Open thread link navigated to `/threads?threadId=...` and displayed
the Threads collection rather than the specific conversation. Root used the
known canonical channel/thread URL to continue. This doorway remains a separate
regression to investigate; do not present it as passing navigation proof.

Ordinary completion probe, sent after worker deployment:
“In our fictional morning handover, the engineer has finished reviewing the
open maintenance jobs. Mark that review done, but do not assume the jobs
themselves are repaired. The room list is still missing and breakfast staffing
and reception have not been checked. Keep those waiting, and do not contact
anyone.” Its result is recorded separately below.

Completion run `498fe022-3fbe-4151-9dbd-cbe7c6416e6b` completed at
14:12:17 UTC with nine actual `deepseek-v4-flash` wire receipts. Without page
reload, the mounted cards showed two completed ticks, three static pending
marks, no running mark, `2/5 steps completed`, and overall Open. Independent
DB read confirmed the same instance open with no active run. The waiting room
list note stayed visible. This passes the live active-to-completed indicator and
terminal-refresh checks. Screenshot:
`handover-live-completed-refresh-18bb.png`.

The model still authored incorrect checklist-wide progress on individual steps
(maintenance now says `2 of 5` beside its completed tick). The schema clarification
alone did not resolve that behavior in the existing conversation. Preserve that
failure; do not silently classify the entire checklist UX as passed. The answer
also says jobs are not repaired where the user only withheld confirmation; its
following explanation correctly says no repair outcome is known.

Spreadsheet follow-up, sent as a new ordinary request without resetting or
resuming the exhausted earlier allowance: “Make the prices easy to read in
pounds and give me the comparison as an Excel attachment here for the buyer.
Keep the original quotes and leave Dune’s delivery charge unknown. Don’t send
it to anyone.” Pending result below.

The spreadsheet follow-up failed as `5f7642f7-2863-4318-9a78-25223a888bf2`
before producing an export, with the existing exhausted root allowance. No
allowance was changed or resumed. This is blocked acceptance, not a pass for
the repaired XLSX posting path. The sole ledger receipt is `jina-embeddings-v3` under
`worker-model-service`, not a DeepSeek main call.

## Follow-on progress repair under development

The loaded step-update schema now permits explicit `progress: null` to clear
old erroneous counts; omitting progress continues to preserve it. Runtime/API
support and focused gates are owned by the handover repair branch and must be
integrated before release. The description now calls progress optional measured
work within one step. Removing the conflicting general counts instruction and
clarifying clear/preserve semantics reduces description text by 51 UTF-8 bytes.
The schema adds the null type; no always-present system instruction changes.
This follow-on is not deployed by PR #1162.

## Local preference review, recall and correction

Through normal Docs → Agents → Market Scout → Memories navigation, production
now exposes saved Thought `b628baa9-0ce9-438c-8bd1-11c5a10459d8`, its source
conversation link and Correct/Forget controls with Remember disconnected and
learning Off. Docs initially reported a spaces-load error; one Retry recovered.
The agent document tree separately retained a load error while Memories itself
worked. Neither is counted as an end-to-end Docs pass.

The unchanged original coffee-meeting request was repeated in fresh conversation
`0f8423f1-b5cc-45d3-97a5-4bc2d16e7e20`, without any preference cue. Run
`454cb816-7c40-4e4d-9d1a-0038bc2107e2` completed at 14:19:43 UTC with one
Flash main call and one Flash follow-up review. The actual lexical recall
receipt injects `b628baa9`. Its answer has three decisions and correct monthly
per-person costs (£5, £4.17 before unknown maintenance, £6.11). The comparison
still labels Birch's gap “None” despite unstated replacement cover, so factual
uncertainty labeling is not perfect. This passes spontaneous preference use,
not universal memory or learning quality.

The UI correction changed only the synthetic decision limit from three to two.
It retired the original Thought at 14:20:56 UTC and created active successor
`3f58bed0-68e3-465f-a68c-762c3b2712ee`. Both the list and detail show the new
text and “Your saved preference was updated.” Original content is unchanged in
its retired row. Screenshots `local-memory-live-review-18bb.png` and
`local-memory-live-corrected-18bb.png` are outside the worktree.

A different fresh task in `c5f8a73a-eec1-4c47-87ef-c17ed0e1d119` used fictional
printer rental quotes: Ash £60 with service, Beech £45 plus unknown service,
Cypress £78 with service and next-day replacement; twelve people, print volume
and contract length unknown. It requested the comparison and decisions for a
planning meeting without naming the saved rule. Run
`df03017e-7ff3-44f5-ba7c-2cd6aa319368` completed at 14:22:06 UTC. Its injected
lexical recall is the exact new Thought, with no old-Thought receipt in that
bounded run window; its result has two decisions, three comparison rows, and
preserves Beech's unknown total. This proves corrected preference use across
tasks; it does not prove compaction, remote Remember or policy promotion.

Forget is prepared on the exact corrected trial preference. The browser's
irreversible-action confirmation requirement was explained, with screenshot
`local-memory-live-forget-confirmation.png`, and the user was asked before the
final click. No forgetting is claimed until approval and verification.

## Fresh saved-document acceptance

An ordinary handover follow-up requested a short status note, remaining work
first, the review/repair distinction, and a reopenable link. Run
`5d0afa60-360a-485f-8c0a-4b346e853dd9` completed at 14:23:34 UTC with eight
Flash main calls and one Flash follow-up review. New document session
`eb5113d6-8897-44ab-9869-c1367296dcdd` is saved, published, version 1, 1,322
characters, titled `Morning Handover — Status Note (Fri 9 Oct 2026, 40-room trial).md`
and names space `21431704-9066-45c7-89f5-8bf50b954bc4`. Null parent is correct
for its root location. Page `0f037d2f-8df6-44f2-93fe-19331a4899f7` matches the
card's resolved address. Open document navigated through the query doorway to
its canonical space/items URL and rendered headings, tables and version 1.
No Untitled/Not saved state remained. This passes fresh save metadata and native
reopen, not the sourced-research/report requirement.

The note retained the model's unsupported “not repaired” wording rather than
unknown repair status. A natural correction requests changing that wording
in the existing note/checklist while preserving both identities. Run
`3a4888a4-f7b7-4c74-9341-1cd7f596a25e` completed at 14:29:01 UTC with ten
Flash main receipts and one Flash follow-up review. Session
`16a2c049-e4a2-4b19-b7fe-293e29091db0` saved version 2 of the same page,
1,436 characters. Reopening through the card rendered Version 2 and unknown
repair status in all three relevant sections. Screenshot:
`handover-live-corrected-note-v2-18bb.png`. This passes in-place correction and
reopen, not future spontaneous retention of this particular correction.
Screenshots `handover-live-saved-document-18bb.png` and
`handover-live-document-reopened-18bb.png` are in the external archive.

The printer conversation received a separate spreadsheet deliverable request:
quotes and decision summary tabs, pounds, monthly per-person costs for twelve,
Beech's service still unknown, saved in Documents plus an Excel attachment here.
This is distinct from the exhausted coffee work; no prior allowance is reset.


The printer export run `4385acb3-dfbf-4073-9a8d-665834336bf6` completed with
fifteen Flash main receipts and one Flash follow-up review. Workbook
`b330f0e1-2393-43fb-8b60-7d70257e287b` has Quotes and Decision Summary tabs.
Two unquoted-pound formatting attempts returned actionable preflight errors;
the model corrected the format and read back £60.00/£78.00 and £5.00/£6.50,
with Beech's unknown servicing total intact. One export attempt supplied both
thread and channel and returned truthful posted:false; the corrected attempt
posted 8,153-byte attachment `9a34a111-6f56-4c04-ba42-88969d51669a` here.
The attachment appeared under the requester rather than Market Scout. That
incorrect human authorship triggered run `ba63292d-c80a-49d7-9bc7-63887388342d`,
which failed with retained context source revoked/untraceable. This is partial
delivery, not end-to-end success. Download-event capture timed out and no local
file was found; XLSX contents have not been independently inspected. A separate
scoped repair owns artifact-message authorship and wake behavior.

## Explicit goal production failure

The actual Set goal composer doorway sent a bakery supplier comparison request
in fresh conversation `7bb86255-b565-43bd-86d4-8cc342ba95e7`: three published UK
cake-box suppliers, prices/dimensions/minimum order/delivery, sourced saved
recommendation and downloadable spreadsheet, completion only after both reopen.
No supplier contact, accounts or orders were requested. Run
`c190977b-eba0-4a18-9d07-c8ba65e52ff3` ran 14:34:10–14:36:43 UTC. It researched
but stopped with the shared execution allowance notice. No saved Goal card or
finished artifacts appeared. Read-only Run inspection confirms null goal owner,
revision and kind, Standard context revision 15 and a captured finite root
allowance. This is failed explicit-goal activation/delivery acceptance; root
cause is being investigated. No allowance was reset, enlarged or resumed.

## Cross-tab selected team repair

A separate tab could retain FullSend labels after another tab changed the shared
bearer to KiloMayo. The repaired mounted-tab path treats changed-token storage
notification only as invalidation, fences stale content and in-flight session
mutations, and adopts replacement team data only after /auth/me verification.
Sol source `933b6c43e` passed Minis client-core 106/106, static 22/22 and final
lint 11/11. Headless two-tab, late old-team response, reload and phone flows
passed. Source is integrated into the follow-on branch, not yet released.
A newly opened tab truthfully following the browser-wide current team is not
this bug; private resource URLs do not grant or choose another team.


The Goal discovery brief omitted Goals entirely while their operations lived in
Agents & delegation. Root replaced that brief with one naming explicit goals,
agent configuration and delegation while retaining the protected Designer
boundary. This on-demand catalogue text shrinks by 19 UTF-8 bytes; no stable
system prompt changes. Typed composer admission is separately under repair.

The printer workbook was reopened through Docs → Latest in the native grid.
Both tabs are present and pound values render correctly. The header wraps into
an insufficient-height row, so readability remains partial. Screenshot:
`printer-native-quotes-18bb.png`. Latest also labels the workbook Draft and
Indexing failed; these states are not treated as successful indexing.
A separate native Export → Download attempt closed its dialog, but browser
download capture again timed out. No exported bytes were verified in this probe.

The existing DeepWater report was reopened through Docs → Latest without a new
job. It now renders actual headings and source buttons, replacing the previous
single raw paragraph. A comparison table remains literal pipe text inside a
list, and a warning still exposes its Markdown marker. Full formatting and
brevity acceptance therefore remain open.


## Reusable daily handover

A new ordinary request in conversation `1780debb-3df8-4d06-ae7d-4b090fbefb27`
asked for Saturday 10 October's five waiting checks from the saved reusable
Duty Manager checklist, retaining Friday unchanged and contacting nobody.
Run `abae81fe-3935-4866-b909-64be92160df0` completed at 15:04:05 UTC with seven
Flash main calls and one Flash follow-up review. Initial memory/knowledge calls
were made before their catalogue load completed, returned actionable failures,
and were retried successfully. Knowledge search found no match; the agent
recovered with its entitled document list, read the exact saved reusable page
`74f916da-6c0c-441a-856f-a31a12226bbc` and Friday's corrected version 2 note.
It created separate to-do `5ada2004-c08e-42b0-a079-f9dbe10f9019` with five
pending steps, no progress fractions, Open status and no active run after finish.
Friday retained its original two completed/three pending states. The new card
shows zero of five completed and static pending marks. This passes saved-document
reuse in a fresh conversation; native templateId/templateVersion are null, so
native template instantiation remains unproved. The reply unnecessarily repeats
the entire checklist instructions above its card. Root added a 78-byte deferred
To-dos guide sentence explaining automatic cards and limiting surrounding prose;
no stable system context was expanded. The explicit Goal dynamic instruction is
133 UTF-8 bytes / 21 words, outside the cached stable anchor.

### Native template attempts remain blocked

Saturday's follow-up asked to save the five checks in the team's reusable
checklist library without changing Saturday's instance. Run
`f1e84208-2b95-47a0-babd-cf96538ad514` first refused shared template publication
because its context contained restricted sources. Subsequent document listing
ended with “An admitted document version was revoked”. Read-only diagnosis
found two unchanged legacy versions with null source hashes: the list projection
removed their bodies before the worker calculated an integrity receipt. The
next authorization boundary compared that empty-preview hash with the actual
body. A repair is in progress; no revocation or disclosure guard is bypassed.

A separate fresh conversation `04a36944-2079-4298-a527-1a3f188b1f80` supplied
only five fictional checks and requested “FullSend trial — Daily duty manager
checks” in the team's checklist library, ready for manager review. Run
`e023aa1c-0b29-4d1b-b625-60b09aa909ab` completed at 15:35:05 UTC with eleven
actual Flash main calls, two Flash review calls and three embedding calls.
It discovered `todo_template_propose` without operation names in the prompt,
but the operation returned the same restricted-material refusal before any
knowledge read. No template was saved. Instead it composed private document
`ea5deac8-bbb0-4fa3-870a-f715e97d7992`, session
`91af10e3-81e9-4b7c-a052-787a2733e075`, version 1, with all five checks unticked.
The rendered response honestly distinguished that document from the requested
shared template, but incorrectly suggested another fresh chat as recovery.
Screenshot `clean-template-refusal-18bb.png` is in the external archive. This
passes operation discovery only; shared template creation/reuse remains failed.

### Manual template control and native reuse

The normal To-dos → New to-do → Save as template form successfully created
`8a536ece-1f1c-4ffa-a45f-da726f199cba`, active version 1, author `user`, five
steps. Its name is “FullSend trial — Manual daily duty manager checks” and its
description explicitly identifies manual evaluation setup. Screenshot:
`manual-template-active-18bb.png`. This is supporting UI proof, not agent
proposal success.

An ordinary fresh request in `d8c5b83b-b63e-4d08-8780-ee6d72d36e22` asked to
reuse that template for Sunday 11 October, leave every check waiting and retain
Friday, Saturday and the template unchanged. Run
`58842aa7-8623-4411-8c42-39e9b0fff680` first naturally supplied templateId with
a dated title. The schema refused that combination. Its template-only retry
created `b8842bfb-786f-4520-b3af-bd8a10ecb7f2` with the exact template/version
and all five pending steps. This independently proves native instantiation.

The full conversation failed acceptance: completion review drove a second
standalone-copy attempt for the date, the one-active-checklist guard refused,
and the agent created another conversation to do that work. Human steering to
keep the first copy arrived too late. The parent then failed on an unknown
private author marker introduced by the conversation-directory tool; no source
was actually shown to have been revoked. Directory-title provenance remains a
separate open defect. The parent used eighteen Flash main calls and two reviews.

Child conversation `ee93e1e5-0bd2-41b9-89d8-4a0cee04e051`, run
`33232617-2b8e-4fb4-a6a8-dc85550b1b50`, completed with five Flash main calls and
one review, creating duplicate standalone `c012106b-e7ee-47b0-8dba-dbb6901e83b8`.
The operator cancelled that duplicate through its normal detail control;
the record and five pending steps remain as evidence. Screenshot:
`duplicate-handover-cancelled-18bb.png`. The valid native instance stays Open;
Friday retains two completed/three pending steps and Saturday five pending.
No external party was contacted. Optional per-instance template titles are
being repaired; no model retry or execution allowance reset was performed.

## Live reminder Details and cancellation

On deployed `18bb2f355`, fresh Hotel conversation
`29e44eb2-d8d1-48d7-8b51-d1df48a9823f` received the ordinary request:
“Remind me here in 30 minutes to check the linen volume for our pretend hotel.
Do not contact anyone else.” Run `d1f8cfd4-88e1-48cc-90cd-af748677410e`
completed with five DeepSeek V4 Flash main calls, one Flash completion review,
Standard context and no Goal owner. Reminder
`b70103c6-2b4f-48e9-bea5-469980631389` was due at 16:35:13.725 UTC,
1799.990 seconds after creation. The reply explicitly labelled UTC; Details
correctly rendered 17:35:13 in the browser's local timezone.

The actual header Details retained the exact thread route. General displayed
the pending reminder and an on-screen Cancel control. Switching to People
retained the thread, returning to General and reloading recovered the same
reminder. Cancelling through that control removed the row. Independent
read-only database verification found `status=cancelled`, `cancelledReason=person`
and no `firedAt`. Closing Details returned to the same conversation. This is
live desktop doorway/reload/cancellation proof; it does not prove reminder
delivery because the synthetic reminder was cancelled before its due time.
Screenshot: durable evidence `reminder-details-live-18bb.png`.

## Follow-on integration verification

The integration branch now includes the export/indexing, explicit Goal and
checklist/document-receipt repairs. These results are local Minis checks, not
production acceptance of the follow-on code:

- Export delivery: 14/14 real-database tests at `4e576f3a4`. Knowledge: a fresh
  forced 209/209 suite at `ed42c2ed6`; its final build/lint/typecheck dependency
  graph passed 108/108 tasks. See the export authorship verification note.
- Explicit Goal: worker first-use 12/12 and API context-integration 218/218 at
  `e10930e4a`. Final UI lint/typecheck passed 80/80 tasks at `1f87377bd`, after
  correcting one missing React callback dependency. The headless 1280/390
  fixture rerun at that revision passed typed Set goal submission and controls.
  It renders real components in a fixture, not the live production shell.
- Checklist and legacy document receipts: worker lifecycle 55/55 and context
  evidence 8/8 at `1418bfee0`, zero skips. The exact-conversation doorway fixture
  passed at 1280/390 on `beff80817`, including reload, Back and missing-thread
  refusal. Earlier malformed database URL and PowerShell stderr-wrapper runs
  are invalid and excluded. Final combined static/CI checks remain pending.

Merge resolution retained the complete Goal admission implementation and all
root live receipts, plus both focused test selectors. Production remains on
`18bb2f355` until the one follow-on PR passes its required checks and deployment.
The private conversation-directory repair and ordinary-agent private checklist
ownership changes are now integrated. Final acceptance remains gated by the
checks below; no privacy guard has been relaxed.

### Model audit during integration

A read-only FullSend ledger audit since 7 October found 583 V4 Flash main
inferences: Hotel 388, Market 156 and Packaging 39. It also found 58 Flash
completion reviews and two Flash utility calls. No V4 Pro row occurred in that
window. Designer setup used Muse (140 main calls), and the separately named
Maxis Gemma agent had three Gemma main calls; neither is evidence that a trial
researcher silently switched model. This proves actual main calls for three
researchers, not all five saved researcher records, and does not reconcile
provider invoices.

### Final testing constraint and external blocker audit

The user subsequently prohibited Muse for all remaining work. No new live
scenarios are being started while the final release is prepared. A read-only
check found no running/pending FullSend runs and no pending/processing title
jobs for this turn's four trial conversations. Any later live acceptance must
verify its main, review and utility routes before dispatch; selecting Flash on
the researcher alone does not exclude a shared-model title call.

A fresh read-only Remember audit still found ten migration ledger rows through
`v1/010_admin_service_principals.sql` and no `RN_LEARNING_*` environment names
in the running API. Main `8c055bc1` contains the migration-runner and isolation
repairs, but the reviewed deployment ceiling remains 010. Migration 012 affects
human keys, refresh state, memberships, invitations and unmapped collections;
production impact was not established because the runtime role could not read
the required aggregate under RLS. Its production-readiness guide requires a
protected backup and verified restore, DBA impact review on the restore,
restricted-role/two-replica and revocation-race acceptance, reviewed rollout,
UOA mappings and host-only credentials. Production Compose also lacks mounts
for the specified learning signer/admission key files. No ceiling, identity
record, credential, pairing or learning setting was changed by this audit.
These are remaining external/architecture prerequisites, not successful tool
acceptance or permission to run the destructive cutover.

### Final integrated review

The ordinary-agent home path now requires the exact one-person DM, current
member and sole-agent bindings, non-archived/non-deleted state and canonical
selected-team membership. Its new checklists and templates belong only to the
requester. Existing shared records retain their saved ownership; restricted
text and measurements cannot be written into them from a private conversation.
The existing To-dos surface exposes Only you and Shared with team. Built-in
private agents never offer a team visibility choice. Group, forged and stale
homes fail closed. No existing record was assigned a guessed private owner.

Root reviewed the integrated code, exact-conversation desktop screenshot and
phone return-to-detail screenshot. The directory context-evidence gate passed
9/9 real-database cases with zero skips at `37a016e75`. That combined local
gate found one test-only missing `title` type; `4206c1387` corrects it without
changing runtime behavior. Remaining final gate, browser and release outcomes
are recorded in the follow-on PR and final delivery report. These source and
fixture checks do not turn blocked or unrun live tool cases into passes.

The user's final direction is to finish the current work and wrap up. No new
scenario, provider run or feature tranche is being added. Evidence screenshots
for the Goal and exact checklist doorway are archived outside the worktrees
under `fullsend-evidence/final-goal` and `fullsend-evidence/final-doorway`.

The first private-checklist database run passed 56/57 cases and exposed the
existing trigger's built-in-only principal rule. The repair adds migrations
that admit ordinary private checklists, verify exact live home structure, keep
team/agent/organisation/principal immutable, and permit only same-team shared
or same-owner private templates as copy sources. Cross-team and other-owner
copies remain refused. These migrations replace guard functions only: they do
not rewrite existing checklist data or guess legacy owners. Final migrated
suite and browser results are reported separately from that failed first run.

### Final focused results

On Minis, both additive migrations deployed successfully and the exact
`26650218c` checklist gate passed 63/63 worker plus 8/8 API tests, zero skipped.
It covers private owner/admin ACLs, source restrictions, completion association,
cross-team template-copy refusal and immutable team ownership. Subsequent
changes corrected browser fixtures and a finance-card fixture's required
visibility field, not this runtime behavior.

The headless private-checklist journey passed at 1280 and 390 pixels on
`531b1bb06`; root also inspected the phone create form and desktop detail.
The form defaults to Only you, the detail names its private visibility, and
controls remain usable. Four screenshots are archived under
`fullsend-evidence/final-private-checklists` outside disposable worktrees.

The broad local finance run is excluded: its harness configured an encryption
ring without the required active version, failing configuration before dispatch.
After correcting that environment and stale channel re-read mocks, canonical
Turbo focused reruns at `88faed9fa` passed policy admission 13/13 and conversation
operations 16/16, zero skipped. The explicit disappeared-channel regression
still refuses access; no product guard was weakened to satisfy the fixture.
Full integrated static/regression checks and production promotion remain the
required CI/deployment gate, reported in the final PR rather than inferred from
these focused results.
