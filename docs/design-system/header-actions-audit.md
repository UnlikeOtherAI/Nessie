# Header actions and ordering

Extension source baseline: `8ebd915d2b`; final PR comparison baseline: `c004348f`.
The native partition now preserves authored order after ranked selection.
Focused checks passed; the exact native rendered matrix and source boundaries
are recorded below.

## Existing contract

`ScreenHeader` is the owner for page and panel bars. Its publisher preserves
page action declaration order, inserts shell controls afterwards and appends
Help/Chat at the trailing edge (`shared/screen-bar-actions.ts:78–93`).
`ResponsivePageHeader.tsx:139–143` restores declaration order using presentation
metadata, including custom web-only controls. Priority decides which actions
remain inline as space shrinks; it does not define reading order
(`responsive-page-header-layout.ts:43–56`).

The design-system standard defines one primary decision, with commit winning
over create; selected/open actions remain secondary. It does not prescribe
alphabetical order or require all pages to place their primary first. Source
review covered the 74 feature/page TSX files carrying action priorities,
including Admin, Projects, Agents, Clients/mail, Documents and Channels. The
existing primary and conditional branches reviewed do not establish a reason
to reorder every web header or normalize harmless numeric priority scales.
Back and identity remain in the leading lane; they are not page actions.

## Confirmed native order discrepancy

The phone apps have since taken their bar from the app core, and the file and test named here are gone.

Before correction, `mobile/src/lib/native-screen-bar.ts:24–42` sorted candidates by primary,
noncollapsibility and descending priority for retention, then returned that
sorted order for both inline actions and More. This changes the publisher's
reading order even where every action fits. Web retains the original order.
The implemented correction keeps native slot budgets, candidate selection,
pinned Account/Focus and overflow reachability, then returns selected and
unselected page actions in their original descriptor order. No descriptor
schema or broad web restyling is required.

| Actual publisher | Authored/web order | Former native order difference |
| --- | --- | --- |
| Agents list (`AgentsList.tsx:61–87`) | Agent Store, Automations, Site Agents, New agent | New agent moves first when all fit; priority changes the surviving subset separately. |
| Agent detail (`page/AgentPageHeader.tsx:85–114`) | Copy/Publish when permitted, Open conversation | Open conversation moves before secondary actions when they coexist. Conditional permissions remain authoritative. |
| Connected mailbox (`ConnectedMailPage.tsx:291–296`) | Refresh, New email | A wide native row displays New email before Refresh. Phone retention is a distinct geometry rule. |
| Project dashboard (`ProjectDashboardPage.tsx:173–223`) | Designer, Follow changes, History, Edit; editing inserts Add/Delete then Done | Native ranks Edit ahead of History/Follow; editing ranks Done first and reorders the More entries. |
| Platform skill/folder (`PlatformSkillsPage.tsx:196–213`) | New document/folder, folder actions, Details, Check, Publish, Unpublish | Native moves Check/Publish before the folder/detail group and changes More order. |
| Project board (`ProjectView.tsx:216–347`) | Type/filter and configuration controls, New ticket | Native moves New ticket before other published actions; custom web assignee UI intentionally does not cross the descriptor bridge. |

## Intentional native geometry exception

A text primary consumes two 44px slots. The smallest detail row has two slots;
when there are additional actions, More consumes one. Existing
`mobile/src/lib/native-screen-bar.test.ts` explicitly tests moving that text
primary into More while retaining an icon action. It is not an undiscovered
partition defect, and forcing a third slot would change title/Back geometry.
This audit preserves that behavior. Icon primaries, disabled actions and
Account/Focus must keep their existing retention rules.

## Verification contract and focused results

The mobile Turbo suite passed 219 tests with zero skips on Windows Maxis.
Full mobile TypeScript and scoped helper/test/fixture ESLint passed there.
Partition tests prove retained subsets separately from output order across
budgets 1–4 and infinite width, including text/icon primary, equal priorities,
disabled actions, all descriptor kinds and pinned Account/Focus.

Rendered proof uses the actual owning SPA pages, real published screen-bar
descriptors and the installed iOS native renderer. It covers the changed
outputs below rather than every hypothetical permission/loading permutation.
Desktop web order is unchanged; no native-looking browser mock substitutes
for the native frames.

## Source candidate triage

The syntax inventory (`admin/e2e/header-actions/inventory.mjs`) scans every
admin TS/TSX file and compares array declaration order with native ranking.
It identifies conditional candidates rather than claiming mutually exclusive
branches coexist. Manual review of push/splice-built actions and generated
chat-tool actions covers those named gaps. The walker does not evaluate
dynamic priority/primary expressions or arrays composed through variables.
Shell controls appended to page arrays must also be reviewed even when the
page declares only one action; the tablet shell is listed separately below.
This is a candidate inventory, not proof of complete runtime state coverage.

Root composition was also inspected: `ScreenHeader.tsx:170–179` appends the
root's allowed shell items; `navigation/shell-items.ts` limits non-channel
roots to Recents/Alerts. Both have priority 0, keep their authored relative
order, and precede trailing Help (also priority 0). Channels additionally
pins Focus/Account; their deliberately fixed placement remains unchanged.
These append operations therefore add no separate order-change group beyond
an affected page action group. The tablet shell's interspersed Recents is a
separate affected group.

| Native publisher group | Candidate branches reviewed; rendered boundaries below |
| --- | --- |
| Agents list | Wide inline order changes; two-slot phone output already follows authored order. |
| Agent detail | Editable shared agent with Publish/Open conversation; read-only shared agent with Copy/Open conversation; private/built-in branches remain conditional. |
| Channel header | Joinable channel with Favorite/Join; joined channel; agent and private-assistant conversations with generated tool actions; self-conversation Browser where offered. User-to-user DM without tools already follows rank order. |
| CRM directory | Businesses and a scoped object directory with Fields and Add. The role-only Locations route publishes only Add, so it has no reordered pair. |
| Workflow designer | Excluded: native single navigation renders the actionless larger-screen guard. Designer availability requires split navigation, which disables native page-header publication. |
| Platform skills | Skill root/folder with Details/Check/Publish; published state adds Unpublish; folder state adds folder Details/Archive. Skill home already follows priority. |
| Connected mailbox | Wide inline Refresh/New email, personal and shared. Two-slot phone output already follows authored order; no-compose or open single-phone thread lacks the pair. |
| Project dashboard | Normal and editing, with/without Delete entitlement, inline and More. |
| Project board | New ticket with filters/configuration, including no-type-filter and managed-board branches. The custom assignee picker stays web-only. |
| Trigger detail | Active/paused/error/needs-reauthorization, Run now eligible/ineligible, editable/read-only. Read-only empty actions do not reorder. |
| Task set detail | Draft without imported source: Start/Cancel/Add item/Refresh; other status branches already follow their rank order. This array is built with push calls and is manually reviewed. |
| Tablet shell | Full/compact native row with Back/Forward/Recents/Search/Help/Alerts and optional Focus/Account. The published source places Recents before Search/Help; the former native ranking moved it after them. |

Three syntax candidates are excluded from native impact: FileNodeViewer,
PagePreview and PageEditor pass `bottomActions` to KnowledgePane. Those render
through the web-only ResponsivePageHeader action bar; only KnowledgePane's
separate `actions` property is published by ScreenHeader. They do not require
native recapture for a partition-helper-only change. Workflow designer is also
excluded: `designer-availability.ts` requires split navigation, while
`mobile-shell.ts` publishes native page headers only for single navigation.
The actual phone guard has no actions. Knowledge's draft Save
splice and all generated chat-tool entries were explicitly reviewed.

## Native prerequisite and check status

A matching authorized Firebase Apple client file was recovered from an existing
local native project and validated against the current bundle and Firebase
project without printing its contents. An ignored copy in the assigned worktree
allowed Expo prebuild, CocoaPods and a two-job unsigned Debug simulator build
to pass. The same current bundle was installed on both iPhones and both iPads in
the rendered matrix. No cloud build or release was performed.

On Windows Maxis, the mobile Turbo suite passed 219 tests with zero skips;
full mobile TypeScript checking and scoped helper/test ESLint also passed.
The helper tests cover budgets 1–4 and infinite width, retention separately
from authored order, text-primary overflow, equal priorities, opaque IDs,
disabled items, all descriptor kinds and pinned Focus/Account.

The first actual native dashboard render succeeded after using a loopback SSH
tunnel to the same Maxis admin port. HTTP LAN origins do not expose
`crypto.randomUUID` in WebKit; localhost provides the normal secure context.
No crypto polyfill or product workaround was added. The controlled native
fixture uses the real SPA, HTTP and WebSocket transports, page publishers and
native shell. Matched frames use the matrix below; initial smoke and rejected fixture
diagnostics are excluded from evidence.

Verification is iOS simulator only. No Android build, installed-device behavior,
real-provider activity, push notification or production result is inferred.

## Rendered native matrix

The matched set contains 67 Before/After pairs (134 full simulator PNGs).
All 67 passed independent full-image review after the four wide Dashboard
editing frames were repaired. The manifest verifies matching dimensions,
fixture selections and actual route/title/action-ID signatures; this is not
a claim of complete descriptor identity. Review found the intended order
changes with the same retained action subsets and no unintended layout or
content change. Originals, actual descriptor snapshots, explicit device
metadata and source hashes live in
[evidence/native-headers](evidence/native-headers/native-comparison.json).
Phone means iPhone 17 Pro, 402×874 points; wide phone means iPhone 17 Pro Max,
440×956 points. Both run iOS 26.5. Full tablet is iPad Pro 13-inch (M5),
1032×1376 points; compact tablet is iPad Pro 11-inch (M5), 834×1210 points,
both on iPadOS 26.5. Captures share Nebula, English, Light OS appearance,
default text size and a 09:41 status bar.

| Actual state | Captured outputs | Pairs |
| --- | --- | ---: |
| Dashboard normal, editing, editing without Delete entitlement | Both phones, closed and More | 12 |
| Skills draft/published, root/folder | Both phones, closed and More | 16 |
| Trigger active, paused, reauthorization, active without Run eligibility | Both phones closed; phone More for all four; wide phone active More | 13 |
| Joinable channel and room with Browser/Conversations tools | Phone closed and More | 4 |
| Room with Conversations only; agent, assistant and self conversations | Wide phone closed | 4 |
| Typed board; untyped board | Phone typed closed/More; wide phone untyped closed | 3 |
| Agents list, editable detail, read-only detail | Wide phone closed | 3 |
| Personal/shared mailbox | Wide phone closed | 2 |
| Businesses/scoped Locations object directory | Wide phone closed | 2 |
| Draft task set without source | Wide phone closed and More | 2 |
| Empty Channels root and populated General conversation | Full tablet closed; compact tablet closed and More | 6 |

Unchanged outputs are excluded after genuine descriptor comparison: joined
rooms without tools; joinable three-slot rows; two-slot agent/assistant/self
rows; three-slot rooms with both tools; two-slot rooms with one tool; two-slot
Agents list; role-only Locations; managed board without Create; typed board
three-slot output; task-set non-draft/source branches; read-only empty trigger
actions. Private editable Agent detail shares the same Publish/Open pair;
built-in/read-only private branches have at most one action. Trigger error
shares the paused array. Disabled/pending properties do not change authored
order or retained selection and remain covered by the pure partition tests.
Workflow and Knowledge bottom-action exclusions are explained above.

## Source and runtime provenance

Before serves an exact `c004348f` admin/packages archive and the exact c004
mobile partition helper. All other mobile runtime/native tracked inputs are
unchanged from c004. Both phases reuse one unsigned Debug simulator client;
it is not represented as a binary compiled from c004. Metro runs `--no-dev`
with the same localhost admin origin and native container in both phases.
After serves the complete final admin source restored in the owned Maxis
checkout. A direct Git blob comparison checked all 2,889 tracked admin source/helper
files against the pushed final branch: zero mismatches.
The warm checkout's old HEAD is not used as source provenance.

Warm compiled workspace outputs are reused with an explicit equivalence check:
382 loaded JavaScript files across client-core, schemas, spreadsheet and billing
protocol match ESM emit from exact c004 source after AST normalization, with
zero mismatches. Source-exported screen-bar/sign-in/browser packages are
unchanged. The dependency cache was not rebuilt independently for the base.
The known LandingTeam nullable-href schema source drift is not present in the
reused c004 schema runtime. That landing-page validation branch is outside
these header fixtures; the controlled selected-team paths use non-null links. The evidence provenance JSON records source/helper/binary
hashes and dependency-resolution boundaries.

The initial avatar relay fixture returned HTTP204 and could expose a transient
broken-image glyph. Both phases of the six tablet frames were replaced using
HTTP404 missing-avatar semantics, yielding the same initials fallback. Initial
smoke/rejected diagnostic captures are not part of the 67 pairs. Existing
primary-label ellipsis, OS home-indicator timing and iPad resize chrome remain
native platform behavior; no full-label visibility or push-delivery claim is
made. Presence dots can vary with unchanged activity timing.

Wide Dashboard editing required matched hover state: the unchanged grid CSS
reveals resize handles only on `.react-grid-item:hover`. Moving Edit within
More changed the simulator pointer's landing position relative to the first
metric. A read-only actual DOM observation verified display/block and the
2px handle border, with opacity changing 0→1 after tapping the non-action
metric body. The affected Before frames were replaced with the same hover;
the old missing-menu image was also rejected and recaptured with More open.
No product workaround was introduced for either capture-state difference.
