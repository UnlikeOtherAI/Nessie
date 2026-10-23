# Header actions and ordering

Extension source baseline: `8ebd915d2b`; final PR comparison baseline: `c004348f`.
The native partition now preserves authored order after ranked selection.
Focused checks and actual native rendered verification are in progress.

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

`mobile/src/lib/native-screen-bar.ts:24–42` sorts candidates by primary,
noncollapsibility and descending priority for retention, then returns that
sorted order for both inline actions and More. This changes the publisher's
reading order even where every action fits. Web retains the original order.
The proposed narrow correction keeps native slot budgets, candidate selection,
pinned Account/Focus and overflow reachability, then returns selected and
unselected page actions in their original descriptor order. No descriptor
schema or broad web restyling is required.

| Actual publisher | Authored/web order | Current native order difference |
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

## Proposed verification before implementation

Independent verification owns the durable descriptor/web consumer assertions.
The mobile helper needs pure partition tests proving selection separately from
output order, with text/icon primary, equal priorities, disabled items,
collapse-never, Account/Focus and infinite-width tablet cases.

A changed native helper requires actual native rendered evidence, not a browser
imitation of native chrome. Cover every materially reordered state in the
publisher ledger below using the owning page publishers, iPhone single layout
and iPad wide/compact native shell rows. Show inline and More; retain the
two-slot text-primary exception. Desktop web order remains unchanged. Match before/final real native screens and record the exact
installed app and hosted source revisions. Tooling and a usable simulator/dev
client must be established before claiming this correction is verified.

## Complete source candidate triage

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

| Native publisher group | Material states requiring matched native proof |
| --- | --- |
| Agents list | Wide inline and phone More with Store/Automations/Site Agents/New agent. |
| Agent detail | Editable shared agent with Publish/Open conversation; read-only shared agent with Copy/Open conversation; private/built-in branches remain conditional. |
| Channel header | Joinable channel with Favorite/Join; joined channel; agent and private-assistant conversations with generated tool actions; self-conversation Browser where offered. User-to-user DM without tools already follows rank order. |
| CRM directory | Business/location directories with Fields and Add; read-only/no-Add branches have no reordered pair. |
| Workflow designer | New workflow (Test/Create); version conflict (Test/Take theirs/Keep mine). Saved nonconflicting workflow has only Test. |
| Platform skills | Skill root/folder with Details/Check/Publish; published state adds Unpublish; folder state adds folder Details/Archive. Skill home already follows priority. |
| Connected mailbox | Compose-capable mailbox Refresh/New email inline and overflow; no-compose or open single-phone thread lacks that pair. |
| Project dashboard | Normal and editing, with/without Delete entitlement, inline and More. |
| Project board | New ticket with filters/configuration, including no-type-filter and managed-board branches. The custom assignee picker stays web-only. |
| Trigger detail | Active/paused/error/needs-reauthorization, Run now eligible/ineligible, editable/read-only. Read-only empty actions do not reorder. |
| Task set detail | Draft without imported source: Start/Cancel/Add item/Refresh; other status branches already follow their rank order. This array is built with push calls and is manually reviewed. |
| Tablet shell | Full/compact native row with Back/Forward/Recents/Search/Help/Alerts and optional Focus/Account. The published source places Recents before Search/Help; native ranking moves it after them. |

Three syntax candidates are excluded from native impact: FileNodeViewer,
PagePreview and PageEditor pass `bottomActions` to KnowledgePane. Those render
through the web-only ResponsivePageHeader action bar; only KnowledgePane's
separate `actions` property is published by ScreenHeader. They do not require
native recapture for a partition-helper-only change. Knowledge's draft Save
splice and all generated chat-tool entries were explicitly reviewed.

## Native prerequisite status

The existing iPhone 17 Pro simulator is booted on iOS 26.5. Xcode and CocoaPods
are available; an offline mobile dependency install completed. No Nessie app
is installed and no reusable documented debug artifact or Metro server exists.
The authorized debug-client preparation stopped at Expo iOS prebuild:
`GoogleService-Info.plist` is absent from both this worktree and the primary
checkout, and no `NESSIE_IOS_GOOGLE_SERVICES_PLIST` file path is configured.
The Firebase plugin reports ENOENT copying that client file into the generated
project. Existing Nessie DerivedData and documented temporary artifact roots
also yielded no current client file. The two subsequently located Downloads
configs and both historical simulator apps use the retired `com.km.nessie`
bundle. The current app is `com.unlikeotherai.nessie`; the Apple publishing
guide documents that migration, and mobile.md explicitly requires a matching
Firebase registration. These historical files are not substituted for the
current configuration. No configuration was fabricated and no Firebase
plugin was removed. Native product changes and native proof remain blocked on
an authorized existing Apple client-configuration file path.


Authenticated EAS inspection found `NESSIE_IOS_GOOGLE_SERVICES_PLIST` in both
preview and production, type file, visibility SECRET. The supported CLI
`env:pull` deliberately skips SECRET values and `env:get` rejects them;
no environment values were printed or visibility changed. The completed iOS
build query filtered to `com.unlikeotherai.nessie` returned no builds. The
latest ten completed iOS builds all belong to `com.km.nessie`, with the newest
from 2026-09-03. An existing current-bundle artifact therefore could not supply
the missing configuration. Native implementation remains unapplied until a
matching authorized local client file is available, so no unverified native
UI change is included.


The current client configuration was subsequently found in an existing local
native project. Its bundle and Firebase project were checked internally and
match the current app. An ignored copy in the assigned worktree allowed Expo
prebuild and CocoaPods installation to pass. A bounded, unsigned Debug
simulator build is in progress; no cloud build or release was requested.
