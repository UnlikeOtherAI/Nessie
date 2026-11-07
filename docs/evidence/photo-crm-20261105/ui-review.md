# Full Send CRM interface review

The saved hours belong on the existing business record, reached through
Clients → Businesses → the cafe. A deliberate location record uses the same
record surface through Locations. A new photo-processing screen,
extraction log or technical status panel would add no useful decision to this
task. The photo, the agent's answer, and independently readable record values
are sufficient evidence.

## Scope and evidence

Review started from clean revision `a7a752b53210534275fd052b6c9852f9fd37090a`
in the dedicated `codex/photo-crm-ui-review-20261105` worktree. Source review
covers the native DeepCRM record adapter, directory/detail routes, opening-hours
controls, channel services, outreach batch setup/review and template fields.
The UI design, navigation and Unslop instructions were read.

I inspected these existing PR #1547 fixture screenshots in
`docs/evidence/crm-20261104/after/`: `doorways/{desktop-record,phone-record,
phone-clients-setup-guide}.png`, `services/{phone-add-dialog-empty,
desktop-channel-services,phone-inbox-requests}.png`, and
`outreach/{home-first-time-1280,batch-draft-390,template-whatsapp-390,
template-email-read-wording-390,dialog-review-390}.png`. The manifest identifies
their capture source, viewport and provider-fixture boundary. This is a targeted
review of those states, not a new claim to have inspected all 124 pairs.

No production record was read or changed by this reviewer. The coordinator
owns the signed-in Full Send browser and the live photo-to-CRM acceptance test.
The older screenshots alone do not verify the deployed native CRM, actual
photo extraction or the final cafe record.

## Round 1 — readable hours

**[P2, fixed in `2605f8083e`] A read-only viewer received storage structure
instead of opening times.** At the review base,
`admin/src/components/features/comms/crm-records/CrmFieldControl.tsx:186`
sent every non-reference read-only field through `CrmReadOnlyValue`.
`CrmReadOnlyValue:9–28` prints numeric values and untranslated object keys.
Reproduction: open a location with a typed hours field that the reader cannot
edit. Monday 08:00–17:00 becomes nested `mon`, `state`, `intervals`,
`start: 480`, `end: 1020`, `endDayOffset: 0`. A person cannot check the sign's
times without decoding the storage format.

The bounded fix uses `CrmOpeningHoursValue` in the existing hours module and
the existing field renderer. It shows the time zone, translated weekdays and
states, local clock intervals, next-day closings and dated exceptions. It uses
existing translations and adds no route, save action, open-now claim or
semantic inference over arbitrary JSON. Redacted values remain Restricted.
Empty read-only fields remain omitted; malformed values retain the existing
generic display.

**Important source contract:**
`api/src/services/comms/crm-records/deepcrm.ts:103–109` exposes native JSON as
typed `hours` only when the profile presentation explicitly identifies hours
and the native JSON schema exactly matches `clientOpeningHoursJsonSchema()`.
The fix preserves this boundary. A generic JSON field called `opening_hours`
is not enough to claim the typed interface is working.

The focused browser journey is `admin/e2e/crm-records/hours-readback.mjs`.
Verification and paired screenshots are recorded below after execution.

## Round 2 — actionable setup controls

**[P2, fixed and verified] Inspecting a saved connector service clears its account and
tools.** `ServiceCapabilityEditor.tsx:28–45`, `ConnectorPicker`, starts its app
choice at an empty string even when `draft.instanceId` is saved. The only label
is Current connection; the account picker and tool checkboxes are hidden.
Selecting the correct app immediately sets `instanceId: ''` and `toolNames:
[]`. Reproduction: Channels → a channel → Services → Edit an existing
connected-app service → select its app. Merely trying to inspect the setup
destroys the draft's saved scope. `ServiceRow.tsx:27–28` only says Connected
app: N tools, so the row does not identify the account either.

Smallest remedy: keep browsing app choices separate from choosing a new
account; preserve the saved connection and checked tools while inspecting its
app. Resolve a live permitted account label where available and retain an
explicit current-connection option when it is unavailable. Do not broaden the
saved tool grant or create another connection-management screen. This finding
is source-confirmed; the existing screenshot does not show its edit state.

**[P2, fixed and verified] Template fields require internal CRM keys and hide invalid
names behind a disabled button.** `outreach-templates/FieldsSection.tsx:35–36`
accepts CRM keys by a spelling regex; lines 91–100 show a free-text CRM field
input and disable Add without an inline reason. Reproduction: Outreach →
Templates → a template → Fields → From a CRM field. A person has to know the
native attribute key. Entering Name derives the reserved key `name` and leaves
Add disabled without saying it already exists. The same happens for a
duplicate generated key.

Smallest remedy: use the existing Select control with the selected team's
live permitted contact fields and existing query/error states. Explain
reserved, duplicate or unusable generated names beside Field name; keep the
native key as the stored source. Do not copy CRM field definitions into a
second durable store. This finding is source-confirmed, not production-tested.

Further inspection found an actual capability gap behind that input:
`api/src/services/comms/outreach/audience.ts` resolved only seven summary aliases,
so arbitrary native keys were accepted but never supplied. Round 2 replaces that
limit with the canonical native record provider under the reviewing person.
Only selected-language required fields are read into merge values and retained
in the recipient snapshot. Native redaction/denial, outage recovery and typed
formatting have focused PostgreSQL/provider checks. The UI offers the same
compatible native types by label and explains duplicate/reserved names.

**[P2, coordinator-owned] Locations suggests a setup page that cannot be
reached.** The coordinator's live Full Send observation was: “Full Send: The
profile mapping is incomplete or incompatible. Review live CRM schema in
profile setup.” `CommsProfileModelPage` now redirects to Contacts because
standard native objects require no manual setup. I did not reproduce this live
state in my browser; the coordinator owns its backend mapping diagnosis. The
remedy is to repair the automatic mapping and give this existing failure state
an accurate available recovery action, not restore a speculative setup page.

## Elements retained deliberately

The location record and its Details tab provide the home and doorway for
hours. A populated hours field appears with the other valued fields; it does
not need a separate menu item. The selected team remains the data boundary.

Services stay on the channel where the manager decides what the replying
agent may do. Its name, procedure, customer-supplied details, allowed resource,
effect, identity requirement and approval choice each determine execution.
The limits are already folded. Today's count appears only after use; failure,
missing-sign-in and lost-authority notices carry a recovery action. They are
not generic operational dashboards.

Outreach's first-time explanation ends with New batch; its review dialog shows
the actual recipient count, exclusions, language-specific wording, timing and
cost before Send. The phone screenshots keep review buttons reachable. Those
elements support an actual sending decision. Reusable wording stays separate
from sending and remains available in the reply composer. No extra UI is
needed for the photo test.

## Verification record

Round 1 source: `2605f8083e`. Maxis preparation was attempted in the reviewer's
dedicated `D:\Worktrees\nessie\photo-crm-ui-review-20261105` detached worktree.
Before installation Maxis reported 12.2% CPU and 58,473 MB available RAM.
During the cached dependency scan it reported a disk queue of 40, cumulative
disk busy time of 1001.6%, and only 15,697 MB available RAM. The coordinator
confirmed the permitted Minis fallback. Only this reviewer's installer process
tree was stopped; no shared service or another worktree was changed.

On the permitted Windows 11 Minis fallback, the focused headless Chromium
journey passed at 1280 × 900 and 390 × 900 through the ordinary Locations list
and record route. Both widths exercised readable weekly, split, overnight and
midnight hours, unknown/closed/24-hour states, time zone and dated exceptions.
Empty read-only fields remained absent; malformed values used the original
generic display. Editable hours retained their controls. Redacted hours showed
Restricted without leaking the time zone. The similarly shaped Native
metadata JSON stayed uninterpreted. The fixture recorded no writes, no page
errors and no horizontal overflow. Both After screenshots were visually
inspected.

The real Vite server ran in the review worktree on ports 5514/5515, with HTTP
provider fixtures and the existing `NESSIE_CRM_PERSON_E2E_FIXTURE=1` source
aliases. Its index returned HTTP 200 with `@vite/client`. The exact base
`a7a752b532` ran separately in the reviewer's detached
`photo-crm-ui-base-20261105` worktree on 5516/5517; only the new evaluation
script was copied there, with no base application-source edits. Dependencies
were read through junctions to this reviewer's prepared dependencies. The
baseline journey also passed both widths. Paired captures use the same data,
theme, locale, viewport and opening-hours field aligned to the top of its
scrolling page.

Focused ESLint passed for the two changed components. Translation lint passed
for en-GB, en-US, cs, de, fr, it and es; the fix adds no new strings.
`git diff --check` and the evaluation script's syntax check passed. No native build,
package, install or release is part of this UI change. The live Full Send
photo → native DeepCRM → MCP/UI readback criterion is independently owned by
the coordinator and remains unclaimed here.

## Paired screenshots

Only the changed record-hours field, service editor and template-field states appear here.

| State and device | Before | After |
| --- | --- | --- |
| read-only opening hours · desktop | ![Before](before/before-hours-1280.png) | ![After](after/after-hours-1280.png) |
| read-only opening hours · phone | ![Before](before/before-hours-390.png) | ![After](after/after-hours-390.png) |
| connector-open · desktop | ![Before](before/before-connector-open-1280.png) | ![After](after/after-connector-open-1280.png) |
| connector-inspect · desktop | ![Before](before/before-connector-inspect-1280.png) | ![After](after/after-connector-inspect-1280.png) |
| template-reserved-name · desktop | ![Before](before/before-template-reserved-name-1280.png) | ![After](after/after-template-reserved-name-1280.png) |
| template-crm-field · desktop | ![Before](before/before-template-crm-field-1280.png) | ![After](after/after-template-crm-field-1280.png) |
| template-crm-unavailable · desktop | New live field-metadata failure state; no prior equivalent. | ![After](after/after-template-crm-unavailable-1280.png) |
| connector-open · phone | ![Before](before/before-connector-open-390.png) | ![After](after/after-connector-open-390.png) |
| connector-inspect · phone | ![Before](before/before-connector-inspect-390.png) | ![After](after/after-connector-inspect-390.png) |
| template-reserved-name · phone | ![Before](before/before-template-reserved-name-390.png) | ![After](after/after-template-reserved-name-390.png) |
| template-crm-field · phone | ![Before](before/before-template-crm-field-390.png) | ![After](after/after-template-crm-field-390.png) |
| template-crm-unavailable · phone | New live field-metadata failure state; no prior equivalent. | ![After](after/after-template-crm-unavailable-390.png) |

## Round 3 — inspect saved authority and recover from CRM setup errors

Base: `90ea13d6fd20feeb4e029ff7731d72ddc272deb0`. Source changes are
bounded to the existing service DTO/editor and CRM directory failure states.

**[P2, fixed] The saved connected app remained unidentified until guessed.**
Open Clients → Channels → an existing channel → Edit a connector service.
The old dialog initially showed Current connection instead of the saved app,
account or checked tools. `createCommsEndpointServiceAccess.withConnections`
(`api/src/services/comms/endpoint-services.ts:26`) now projects optional
read-only `connectorContext` from the exact saved instances through canonical
MCP reach and catalogue visibility. It selects no credentials/transport and
stores no copied labels. `ConnectorPicker` in
`admin/src/components/features/comms/services/ServiceCapabilityEditor.tsx:23`
opens the shared picker at that app, retains the saved account and tools, and
never writes merely because the manager inspects them. An inaccessible app
retains the existing generic label, never a previously cached server label.
The corresponding PostgreSQL case checks live rename, other-team refusal and
hidden-catalogue refusal; its focused PostgreSQL gate passed.

**[P2, fixed] A loading app could expose the preceding app's choices.**
The shared `useApp` hook retains previous query data during selection changes.
The picker now excludes placeholder data and keeps selected tool names visible
when a live tool disappears. This changes no saved scope.

**[P2, fixed] Locations pointed to a removed profile setup and claimed empty.**
Reproduce by opening Locations when its directory scope reports
`CRM_MODEL_UNCONFIGURED`, `CRM_MAPPING_INVALID` or `CRM_MODEL_CONFLICT`.
The old text sent a person to an unavailable setup screen; its table also said
No locations yet despite a failed read. `CrmDirectoryPage` at
`admin/src/components/features/comms/crm-records/CrmDirectoryPage.tsx:203`
now omits that false empty table. All seven locale files distinguish the three
states and direct review through the existing header assistant. No wizard,
page, new recovery button or telemetry was added.

The round-3 routed headless fixture passed desktop and phone initial saved
connection inspection, app browsing without a PUT, template field selection,
validation and metadata recovery. The three directory failures and recovery
to a successful empty read passed at both widths. Paired screenshots compare
the actual base revision above with the final source using matching HTTP data,
locale, theme and viewport. These fixture checks do not establish live native
persistence. The ordinary Businesses route case and API outreach/service gates
subsequently passed as recorded below.

Round 3 renderer: `7b452d350a`. Focused ESLint and all seven-language
translation lint passed. The ordinary Businesses list → Review cafe (Falkirk)
link passed at both widths with an empty advanced mapping. Valued hours were
immediately visible; More fields remained the existing doorway for unfilled
optional fields. The journey also verified redaction, editable controls,
malformed/empty values and uninterpreted JSON, with no writes, page errors or
overflow. Its unchanged record layout is intentionally not added to the paired
UI screenshot set. The rerun adds a delayed app response to check that earlier
accounts/tools are not rendered as choices for the next app.

| Round 3 state and device | Before | After |
| --- | --- | --- |
| context-connector-open · desktop | ![Before](before/before-context-connector-open-1280.png) | ![After](after/after-context-connector-open-1280.png) |
| CRM_MODEL_UNCONFIGURED · desktop | ![Before](before/before-CRM_MODEL_UNCONFIGURED-1280.png) | ![After](after/after-CRM_MODEL_UNCONFIGURED-1280.png) |
| CRM_MAPPING_INVALID · desktop | ![Before](before/before-CRM_MAPPING_INVALID-1280.png) | ![After](after/after-CRM_MAPPING_INVALID-1280.png) |
| CRM_MODEL_CONFLICT · desktop | ![Before](before/before-CRM_MODEL_CONFLICT-1280.png) | ![After](after/after-CRM_MODEL_CONFLICT-1280.png) |
| context-connector-open · phone | ![Before](before/before-context-connector-open-390.png) | ![After](after/after-context-connector-open-390.png) |
| CRM_MODEL_UNCONFIGURED · phone | ![Before](before/before-CRM_MODEL_UNCONFIGURED-390.png) | ![After](after/after-CRM_MODEL_UNCONFIGURED-390.png) |
| CRM_MAPPING_INVALID · phone | ![Before](before/before-CRM_MAPPING_INVALID-390.png) | ![After](after/after-CRM_MAPPING_INVALID-390.png) |
| CRM_MODEL_CONFLICT · phone | ![Before](before/before-CRM_MODEL_CONFLICT-390.png) | ![After](after/after-CRM_MODEL_CONFLICT-390.png) |

The Round 2/3 focused Turbo run completed successfully on Minis at
`d887e5e4f2`: 44/44 tasks, API outreach 33/33 and customer services 6/6,
team-admin outreach 35/35 and customer services 5/5, plus both schema gates.
All database cases ran against the separate migrated
`nessie_photo_crm_ui_20261105` database; none skipped. The new custom native
field/redaction/language-only snapshot/outage-recovery case and live connector
rename/other-team/hidden-catalogue refusal passed. The first attempt failed
before API execution because private pinned SDK build outputs were absent;
a fresh run after preparing their official pinned sources passed. No old SDK
distribution archive was substituted.

## Round 4 — recover the original create request

Base application source: `7b452d350a` (later base commits changed this report
only). **[P1, fixed in UI; native receipt verification owned by MCP reviewer]**
After the native CRM accepted a create, a lost response caused the ordinary
form's refetch to see a newer authority revision. The form remounted with a
new draft key, erased the name and lost the submitted request identity.
`CreateCrmRecordBody` at
`admin/src/components/features/comms/crm-records/CreateCrmRecordBody.tsx:106`
now keys the form by caller and exact target, rather than cache revision.
`useCrmCreateDraft` at
`admin/src/components/features/comms/crm-records/use-crm-create-draft.ts:14`
keeps the original request body and UUID beside the draft through remounts.
`CreateCrmRecordForm` persists that attempt with the existing required-local
flush before dispatch, locks its details while the outcome is uncertain and
uses Retry for the original request. It does not silently change a key or send
edited values under a submitted key.

The MCP reviewer owns the native scoped attempt receipt and optional canonical
`idempotencyKey` contract. The UI releases a refused attempt for editing only
when that server supplies structural `details.createAttemptState ===
'not_applied'` proof. Ordinary error codes and transport failures retain it.
Dismissing a confirmation keeps its key and continuation, and reopening never
automatically continues it. No new page or technical status panel was added.
The inline uncertainty sentence explains why the details are locked and what
Retry does, in all seven languages.

On Windows 11 Minis (permitted Maxis-overload fallback), the routed headless
Chromium evaluation passed at 1280×900 and 390×900: accepted create plus lost
response, cache-only authority bump, normal Retry with another lost response,
full reload/reopen, identical original body/key, and successful recovery of the
same record. Exactly one fixture creation was recorded. Blocked localStorage
prevented dispatch and retained editable words at both widths. A server-proven
not-applied refusal allowed correction and a fresh key; a pending native
confirmation survived dismissal/reload and continued exactly once only after
Confirm. There were no page errors or horizontal overflow in the screenshot
flows. The exact base fixture passed and exposed the empty form after loss.
All changed fields/actions were exercised through ordinary routed controls.
These HTTP fixtures establish UI behavior, not native persistence or production
reconciliation. Focused ESLint, translation lint and admin TypeScript passed;
API TypeScript is running. The screenshot pairs cover only lost-response
creation; blocked recovery storage is a new failure state without an old
equivalent. Healthy creation and the existing confirmation layout are unchanged
and are intentionally not captured.

Round 4 renderer: `511f357140`. The API TypeScript check found an existing
integration error outside these UI changes in `clients-management-authority.ts:67`
(`string | null` assigned to `string`); reported to the coordinator and MCP reviewer.
No API TypeScript pass is claimed for that revision.

| Round 4 state and device | Before | After |
| --- | --- | --- |
| create-lost-response · desktop | ![Before](before/before-create-lost-response-1280.png) | ![After](after/after-create-lost-response-1280.png) |
| create-storage-blocked · desktop | New recovery-storage refusal; no prior equivalent. | ![After](after/after-create-storage-blocked-1280.png) |
| create-lost-response · phone | ![Before](before/before-create-lost-response-390.png) | ![After](after/after-create-lost-response-390.png) |
| create-storage-blocked · phone | New recovery-storage refusal; no prior equivalent. | ![After](after/after-create-storage-blocked-390.png) |

Round 4 confirmation follow-up: the native receipt contract requires original
POST reconciliation after an uncertain Confirm response. The UI now persists
that requirement before Confirm, retains the original continuation and does
not offer a second Confirm before reconciliation. The added accepted-confirm
response-loss regression is included in the final routed browser run. Final
admin TypeScript, focused TS/MJS ESLint and translation lint passed. Native
receipt reconciliation and the existing nullable API authority type error
remain with the coordinator/MCP reviewer.

The final PR comparison is being recaptured against actual original base
`a7a752b53210534275fd052b6c9852f9fd37090a`, separately from the historical
round screenshots above. This evidence refresh is not an additional review
round. It uses only final visibly changed states, matching theme, locale,
viewport and fixture input; the unchanged company-hours route is excluded.

## Final PR evidence against the original base

The final browser runs both exited 0. The final comparison is
[the two-column screenshot table](final/screenshots.md), with
[the complete manifest and SHA-256 hashes](final/manifest.json). It contains
20 state/device rows: read-only hours, initially inspectable saved connector,
reserved field names, native field choices and metadata failure, three CRM
model failures, uncertain creation, and blocked recovery storage. Sixteen rows
have actual-original-base Before captures; the four new failure-state rows
explicitly have no prior equivalent. The final initial connector state already
shows its app/account/checked tools, so an identical post-selection image is
not duplicated. No unchanged navigation or company-hours record is included.

The Before run used the dedicated baseline worktree at
`a7a752b53210534275fd052b6c9852f9fd37090a`, with evaluation scripts copied
in and no application-source edits. After rendered the source committed as
`f03669d3b4` during the run; its startup HEAD was `a091608aeb` and the
manifest records that honestly. No renderer source changed after capture.
The only subsequent source change adds the pending-human regression case.
The source snapshots, theme, locale, viewport and HTTP fixture boundary are
recorded in the manifest. Historical round screenshots above remain historical
evidence and are not the PR's comparison set.

Durable complete stdout and per-suite exits are
[Before](final/before/run.log) and [After](final/after/run.log). The final After
run includes accepted native-confirmation response loss, and the supplemental
pending-human case verifies reconciliation can preserve the original
continuation for explicit Confirm. No automatic confirmation occurred.

Reproduction on Minis from the owned review worktree:

```powershell
$env:NESSIE_API_PORT='5514'
$env:NESSIE_ADMIN_PORT='5515'
$env:NESSIE_CRM_PERSON_E2E_FIXTURE='1'
$env:CRM_FINAL_SHOTS_DIR='<absolute evidence path>/final/after'
node admin/e2e/crm-records/final-review.mjs
```

The Before run uses the owned original-base worktree, ports 5516/5517,
`CRM_REVIEW_SIDE=before`, and its matching final/before output directory.
The wrapper verifies HTTP 200/Vite HMR, reuses only its own Vite server, runs
the four headless routed suites, records their outcomes and stops its server.
Native persistence, installed executor/photo acceptance and receipt/authority
failure-path verification remain the coordinator/backend reviewer's work.

## Round 5 — integrated ordinary doorways

Reviewed integrated source `7fdff5a2c158db64d964e9e7b3b4627f3310fa89`.
Its renderer source matches the prior captured UI; receipt/schema changes
were reviewed at their canonical boundary without repeating unchanged suites.

**[P2, fixed] Add contacts hides the named recovery action.** The supported
People → Add contacts → By hand doorway hosts the shared record form with an
external footer. `CreateCrmRecordForm` hides its own buttons for a `formId`
host, while `AddContactsDialog` still labelled its button Add contact after
an uncertain result. The body told the person to Retry, but no Retry was
visible. `AddContactsDialog.tsx:203` now uses the shared form's recovery
state to relabel that existing button; an incomplete unrelated list choice
cannot disable reconciliation. `CreateCrmRecordBody` forwards the optional
state callback; no new panel, route or control was added.

The routed typed-person fixture passed at both widths with first/last name,
visible Retry, preserved original values/body/key and the same resulting
person with one creation. The actual original-base run also passed and exposed
the lost draft. Additional incomplete-list and lost-initial-confirmation
checks are running at this source checkpoint. Admin TypeScript, changed-file
ESLint and seven-language translation lint passed; the final post-checkpoint
TypeScript rerun is in progress. Terminal CRs in four owned files were
normalised to LF as requested by the integrated whitespace check.

An initial HubSpot concern was disproved by the actual supported boundary:
`resolution.ts:17` and this standard's connector-only contract already refuse
historical HubSpot CRM storage. No retired provider path was restored. Mock
HubSpot success is not evidence of supported native storage.

No further UI reachability or unnecessary-element finding was identified in
this pass after checking the hours record/Fields/More fields doors, channel
Services, template fields, ordinary Add business and Add contacts, and the
existing header assistant for model failures. The inline recovery sentence
and existing Retry/Confirm controls explain or resolve actual blocked work.
Native initial-challenge response loss and pending-confirmation/cache-only
revision recovery remain backend findings owned by the MCP reviewer; this is
not a claim that the overall native audit is clean.

Round 5 completed UI checks: typed-person recovery passed desktop and phone,
including an incomplete unrelated list choice that cannot block Retry. The
lost-initial-confirmation case passed: original POST returned the same retained
challenge, no automatic Confirm or new native challenge occurred, and explicit
Confirm completed once. These remain HTTP fixtures; native receipt/token
retention and maintenance are separately verified by the coordinator.

Visual review removed the redundant unclassified failure notice beside the
specific held-attempt recovery instruction. Named refusal/reconnect feedback
remains. The coordinator also caught inaccurate draft wording when the required
local flush fails: the details are only in memory. The form now uses a plain
seven-language message, “Your details could not be saved. Keep this window open
and try again.” Neither pre-dispatch catch echoes an exception. The targeted
blocked-storage rerun passed both widths with zero dispatch, editable words,
no obsolete durable-draft claim and no raw exception text. Only those two
visibly changed failure images were recaptured. The new contact Retry state
has matching actual-original-base pairs for desktop and phone.

The final comparison now contains 22 state/device rows. Unchanged final
states keep their verified captures; contact Retry and corrected blocked-save
copy use the final Round 5 source. Current changed-file TS/MJS lint,
translations and whitespace checks pass for the UI-owned files. The integrated
base whitespace audit separately reports terminal CRs in two sibling-owned
worker/runtime files; they were reported to the coordinator and not edited here.

Round 5 final renderer: `4ab934b734`. Final admin TypeScript passed; focused
TS/MJS lint, all seven-language translations and UI-owned whitespace checks
passed. The final manifest/table and complete per-side stdout now include the
contact doorway, invalid-list recovery, lost initial confirmation and corrected
blocked-save cases. Backend receipt/cache-drift acceptance is independently
owned by the coordinator/MCP reviewer. No native build was run.

## Round 6 — final independent UI audit

Reviewed integrated revision
`a0df0edfe91c704b40f9bd0fc8979f7c18965ffd`, after all five fix rounds.
There are no remaining actionable UI simplicity or reachability findings in
this review's scope. This was the sixth and final pass; no seventh round was
started. `git diff 4ab934b734 HEAD -- admin/src` is empty, and the integrated
original-base whitespace check passes. The latest receipt/confirmation and
staged field-presentation contracts were read against the existing UI state
machine. They retain the tested body/key, same-token initial-challenge recovery,
explicit Confirm, lost-confirm original-POST reconciliation and safe-not-applied
release. No renderer or contract mismatch was found that justified repeating
unchanged browser suites.

The existing Businesses/person record is the hours home; populated values are
visible directly and More fields remains the optional-field doorway. Services
stay on their channel; app, account and checked tools state the saved authority
without clearing it. Template fields expose permitted native choices and name
validation. Model failures use one truthful notice and the existing contextual
assistant. Add business and Add contacts share the frozen-attempt form; their
existing submit controls become Retry when required. The unknown-result notice
and accurate keep-window-open failure text each name a real next action.
No extra setup wizard, telemetry panel, debug identifier list or duplicate CRM
view was introduced. Advanced model administration remains machine-only.

Current implementation anchors at the reviewed revision:

| Capability | File and symbol |
| --- | --- |
| Read-only hours | `CrmOpeningHoursInput.tsx:11`, `CrmOpeningHoursValue`; `CrmFieldControl.tsx:105` typed gate |
| Preserved connector inspection | `ServiceCapabilityEditor.tsx:23`, `ConnectorPicker`; `endpoint-services.ts:26`, `withConnections` |
| Native template field choice | `outreach-templates/FieldsSection.tsx:30`, `FieldsSection` |
| Native field values | `outreach/record-fields.ts:46`, `createOutreachRecordFields` |
| Truthful directory failures | `CrmDirectoryPage.tsx:203`, failed-empty branch |
| Frozen create and confirmation | `use-crm-create-draft.ts:14`; `CreateCrmRecordForm.tsx:141`, feedback; `:147`, confirm |
| Contact recovery doorway | `AddContactsDialog.tsx:203`, existing footer; `:287`, shared recovery callback |

All source/evidence work for this reviewer is committed and pushed. The final
comparison has 22 state/device rows and 40 images; every recorded image SHA-256
was rechecked successfully. The final admin TypeScript, focused TS/MJS lint,
seven-language translation checks and scoped controlled-provider browser flows
passed on the permitted Windows Minis fallback. Earlier focused PostgreSQL
outreach/services gates passed with zero skipped database cases, as recorded
above. No native application build was needed or run.

This is an independent UI/source and controlled-provider result. It does not
claim that a real photo was parsed, that production Full Send accepted a write,
that production native policy/approval succeeded, or that UI/MCP independently
read back the real saved cafe. The coordinator owns that live acceptance and
current integrated API/worker gates; the MCP reviewer owns remaining adapter
coverage. The initial native challenge and cache-only confirmation source fixes
are now present, but their actual native execution/maintenance results are not
substituted by these browser fixtures. Maxis's partial prepared review worktree
and both owned Minis review/baseline worktrees remain preserved for integration
and evidence review; they are not silently cleaned before final delivery.
