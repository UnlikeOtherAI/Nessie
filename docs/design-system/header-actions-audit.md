# Header actions and ordering

Extension source baseline: `8ebd915d2b`; final PR comparison baseline: `c004348f`.
This is a source audit. No new header product change or native rendered proof
has been completed yet.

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
imitation of native chrome. The smallest useful matrix is Agents list and
project dashboard normal/editing, using the same publishers on desktop web,
iPhone single layout and iPad wide/compact native rows. Show inline and More;
retain the two-slot text-primary exception. Skills/folder supplies a grouped
More-order case. Match before/final real native screens and record the exact
installed app and hosted source revisions. Tooling and a usable simulator/dev
client must be established before claiming this correction is verified.
