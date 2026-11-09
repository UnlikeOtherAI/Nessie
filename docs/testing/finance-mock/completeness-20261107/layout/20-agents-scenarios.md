# Finance layout review 20 — agents and scenarios

The main layout defect is lost record structure on phones. Receipt proposals,
workbook rows and tag targets become equally spaced paragraphs. The other
changes should reuse Nessie's fields, action styling, record rows and dialogs.
Keep the substantial receipt review and message editors as pages.

## Ownership and revisions

- Reviewer worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-832858a4`.
- Branch: `t3/finance-layout-agent-scenarios`.
- Review environment: Windows on `Maxis`, using committed source and supplied
  headless browser screenshots at 1280×900 and 390×900. No reviewer-run browser
  or native session is claimed.
- Initial HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- Requested product base: `edfd19611e5fc4f5a8ca204300c59ac8f636d802`.
- Current Finance source reviewed: committed
  `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`, read with `git show` from
  `C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107`.
  No mutable product files in that worktree were treated as the final source.
- Both authored JSON variants were parsed for every assigned screen. IDs below
  refer to `admin/src/components/features/finance/data/desktop.json` or
  `mobile.json` at that commit. The assignment list was read from the same
  committed tree.
- Canonical normal-page sources were read in this reviewer's checkout at
  `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`. These are reference examples,
  not a claim that the screenshot shell runs that newer revision. In particular,
  this checkout's `Dialog`/`ConfirmDialog` include later pending/phone-action
  improvements; those should not be mistaken for Finance changes.
- Read the repository instructions, UI design skill, design-system standard and
  catalog, navigation overview, overlay and header contracts, relevant native
  screen-bar/file-export contracts, and Finance guide. The Finance guide was
  also read at `28ae7f9` to avoid treating its retired catalog/reset wording as
  current. Fetched and read the internal Unslop skill for this report.

This review changes no product source, authored data, permissions, API, provider
operation or native build input. No subdelegation, build, server, database,
browser sweep, PR, merge or watch was started. ChatterBox tools were not exposed.

## Evidence key and coverage

All evidence is external to Git. Each named source image below was visually
inspected through `view_image`, either individually or in a labelled pair at
its original pixel dimensions. The pairs were composed with Windows
`System.Drawing`; no dependency installation or product-image editing occurred.

| Key | Absolute evidence root and naming | Revision and limits |
| --- | --- | --- |
| A | `D:\BuildArtifacts\nessie\finance-shared-help-20261107\after\<id>-1280.png` and `<id>-390.png` | `27f06782de29deee515d89f23780045abce49250`, as supplied. All 27 pairs viewed. Existing banners, resets, catalog and state shortcuts are ignored as owned cleanup. First-fold captures do not independently prove lower content. |
| B | `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\before\<id>-<width>-<segment>.png` | `edfd19611e5fc4f5a8ca204300c59ac8f636d802`, per coordinator capture brief. All 56 assigned segments were viewed: 27 desktop and 29 phone. The completed index names `sourceRevision: edfd19611e5fc4f5a8ca204300c59ac8f636d802` and capture-run `revision: 4ecd9d758e0b87b871e4961e3c43192e6f866401`. Some images retain a sidebar skeleton, so they prove the body rather than settled navigation. |
| C | `D:\BuildArtifacts\nessie\finance-completeness-20261107\presentation-copy\after\<id>-<width>.png` | Four viewed: `agent_file` and `agent_file_downloaded`, both widths. Although the brief describes copy-cleaned `28ae7f9` evidence, this folder's `results.json` actually says `revision: 48d9b5669a80b4093166f7033f04d6483b493bee`. These images visibly show the cleaned copy; they are not asserted to be exact-SHA proof of `28ae7f9`. |
| D | `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\after\<id>-<width>-<segment>.png` | `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`, per coordinator capture brief. All 27 desktop segment-0 images viewed individually. The partial index has no embedded sourceRevision and the final index is not yet available; exact final provenance must be checked when that index finishes. All assigned phone images are still unavailable at review cutoff. |

Labelled A pairs are under
`D:\BuildArtifacts\nessie\finance-completeness-20261107\layout-review\20-agents-scenarios\prior-<id>.png`.
Each contains a full 1280×900 image on the left and a full 390×900 image on the
right; no body crop or downsampling hides a column. The assigned desktop B
index entries initially report content viewport/total height `847/847` and one
segment, `0`. These were checked against the actual images and authored content,
not accepted as a visual verdict by themselves.

## Canonical examples and exceptions

Paths and line numbers in this section are from the reviewer's initial HEAD.
Finance implementation line numbers in the findings are from `28ae7f9`.

| Pattern | Actual normal Nessie source | Application here |
| --- | --- | --- |
| Page, toolbar and list | `admin/src/pages/comms/CommsContactsPage.tsx:256` composes `ListToolbar`; `:325` starts the shared header/page; `:371` owns the body; `:391` renders `ContactsTable`. `admin/src/components/shared/ListToolbar.tsx:40` uses shared Input and aligned filtering/count placement. | Capabilities and choice lists need coherent records. Do not introduce filters or search for the two-agent picker merely to resemble Contacts. |
| Paging outside scroller | `CommsContactsPage.tsx:407` closes `PageBody`; `:408` opens `PageFooter`; `:410` uses `PaginationFooter`. `admin/src/components/shared/PageBody.tsx:39` owns scrolling and `:51` owns the non-scrolling footer. `PaginationFooter.tsx:53` suppresses a single default-size page. | No assigned list currently needs pagination: two workbook rows, two proposal rows, three tag targets, five capabilities, two agents, and at most seven review documents. Adding an inert pager would be a defect. If a shared renderer later handles a genuinely paged list, the pager must be a body sibling in PageFooter. |
| Record rows and disclosure | `admin/src/components/shared/RowList.tsx:49` owns the list frame; `:160`, `:164`, `:179` expose trailing, leading and subtitle; `:211` implements Row. `DataTable.tsx:98` and `:104` expose row navigation and its disclosure label; `:305` handles keyboard-open rows; `:352` draws the trailing Open action. | Use RowList for agents, capabilities and the generated attachment; DataTable for actual tabular proposals. A static workbook cell is not a navigation control and must not acquire a fake chevron. Link only an existing authored record destination. |
| Phone decision records | `admin/src/components/shared/DataTable.tsx:124` documents `stackBelowSm`; `:346` labels stacked cells. `docs/standards/design-system.md:255` distinguishes decision tables from scan tables. | Keep the receipt/tag record identity and its values together with a row rule. A workbook is legitimately a horizontally scrolling scan table; a grouped phone preview is also acceptable, provided record boundaries survive. |
| Facts about one object | `admin/src/components/shared/KeyValueList.tsx:43` renders named facts; `:66` is the semantic dl with paired dt/dd. | To, Subject and Attachment are facts about one message, not three financial records in a Field/Value table. Actor and request context also need paired labels and values. |
| Fields and errors | `admin/src/components/shared/FormField.tsx:69` wires label/help/error IDs; `:83` publishes accessibility context; `:89` renders the shared error. `FormControls.tsx:55`, `:74`, `:90` implement Input, Select and Textarea with that context. | Retain authored values and sample outcomes. Use the shared focus ring, chevron, disabled treatment and described errors where an existing validation state exists; do not invent financial validation. |
| Actions | `admin/src/components/shared/FormActions.tsx:30` owns the action group; its contract at `:5` puts the primary rightmost. Shared `.admin-button` classes own shape and semantic colours; see `docs/standards/design-system.md:669`. | Form submits belong beside Cancel/Keep, with one primary. Ordinary navigation actions need not all become form footers or be forced to full width. Coarse-pointer 44px targets must remain. |
| Small task | `admin/src/components/features/comms/crm-records/CreateCrmRecordDialog.tsx:60` uses Dialog and at `:69` hosts the reusable form. `admin/src/components/shared/Dialog.tsx:32` bounds phone height; `:81` describes body/footer scrolling; `:154` uses the overlay owner; `:168` portals; `:178` supplies modal semantics. `ConfirmDialog.tsx:76` uses the same shell and `:101` semantic action classes. | A bounded choice or short reviewed confirmation fits a shared dialog. Preserve Escape/Back, focus return and reachable phone actions. Do not write a second modal shell. |
| Larger editor | `admin/src/pages/comms/CommsRecordDetailPage.tsx:3` delegates to `CrmRecordDetail`; `admin/src/components/features/comms/crm-records/CrmRecordDetail.tsx:147` uses a route header, `:157` PageBody and `:214` the full CrmRecordForm. | A record editor with relationships and multiple sections is a real page. The Finance receipt proposal/queue and invoice/reminder composer should retain enough space to inspect content. No proposal here moves a complex invoice or receipt editor into a tiny popup. |
| Agent identity | `admin/src/components/features/agents/page/AgentPageHeader.tsx:119` uses ScreenHeader and `:122` supplies AgentAvatarQuickEdit. `admin/src/components/shared/AgentAvatar.tsx:46` is the one avatar adapter; `:55` resolves an already-held identity, and `:68` uses IdentityTile. | Actor-owned CFO/PA screens should use the same local illustrative identity consistently, without looking up a real human/agent or adding a server identity store. Financial record pages can retain the Finance mark. The reference page's older subtitle/tabs slots are not a reason to add those to Finance's title row. |

Help remains the shell's shared header/rail and automatic assistant. The authored
Finance scenario conversation is separate from that assistant. None of these
findings asks for another Help button, chat host, context authority, sidebar,
native bar or WebMCP dispatcher.

The copy-cleaned D desktop captures were inspected after the initial findings.
They confirm the same send-metadata, context, action, numeric and Xero recovery
layout issues after banner removal. They also reveal L20-008 below. They do not
replace the explicit phone evidence or cure its record-grouping issue.

## Ranked findings

### L20-001 — P1: preserve record boundaries in phone reviews

**Affected exact nodes:**

- `agent_file`: desktop `table_2399`; phone `section_17486`
  (`paragraph_17479`–`paragraph_17485`) and `section_17494`
  (`paragraph_17487`–`paragraph_17493`).
- `agent_review`: desktop `table_1656`; phone `section_17411`
  (`paragraph_17408`–`paragraph_17410`) and `section_17415`
  (`paragraph_17412`–`paragraph_17414`).
- `agent_tags`: desktop `table_3566`; phone `section_20587`,
  `section_20591`, `section_20595` and their paragraphs `20584`–`20594`.
- `agent_review_queue`, both variants: `paragraph_4180`–`paragraph_4184`,
  `paragraph_4186`, `paragraph_4187`; apply controls `button_4188`,
  `button_4189`, `button_4191` are conditionally visible alternatives, not
  evidence of three simultaneous buttons.

**Observed:** A phone screenshots for all four pages; B desktop segment 0 for
all four; C `agent_file-390.png`. The phone preview runs Harbour Cafe's seven
facts directly into OfficeLab's seven facts. Receipt Current/Proposed and tag
Record/Account/Amount have the same equal-weight paragraph treatment. The queue
is prose about records rather than a record review. Default images show four
queue entries; the JSON's later conditional entries were read but not visually
claimed as exercised states.

**Expected/current:** Records retain identity, a visual boundary and aligned
label/value relationships. The phone authoring replaces tables with unnamed
sections, and `MockNodes.tsx:60`–`:80` supplies generic flex/grid spacing rather
than record semantics. Desktop data tables already have a useful frame.

**Smallest frontend fix:** Adapt these exact authored records into the shared
DataTable/RowList view model once, then render decision rows with
`stackBelowSm` or grouped Row records on phones. Keep the original values,
exclusions, conditionals and apply outcomes. For the workbook, preserve all
seven columns in a horizontal shared viewport or grouped records; do not squeeze
seven columns into 390px. For the queue, show each existing source name and its
proposed action as a row, with a rule between records. Use existing authored
record doorways only; a missing doorway is for the functional auditor to resolve.
Do not add paging to these tiny lists or nest a frame around each cell.

**Verify after implementation:** Open the export preview with both currencies
retained; read all two rows at 390 and 1280. Open the two-receipt proposal and
three-transaction tag review, identify each before/after pair, then Keep and
reopen. Apply the authored receipt proposal and inspect the partial-conflict
result. Exercise the queue's original, separate-copy, damaged and locked source
conditions through their existing flows. These interaction checks are prescribed,
not performed by this source/image reviewer. Scope: frontend only; no backend
or calculation requirement.

### L20-002 — P2: use named facts for the send preview and conversation context

**Nodes:** `agent_send/table_1714`; phone `section_17549`, `section_17552`,
`section_17555`, paragraphs `17547`–`17554`; `agent_received` desktop
`paragraph_8894`, `paragraph_8895`, `paragraph_3132`, `paragraph_8896`,
`paragraph_8897`, phone `paragraph_18025`–`paragraph_18028` and shared
`paragraph_3132`; `agent_request` desktop `paragraph_8221`, `paragraph_8222`,
phone `paragraph_17382`, `paragraph_17383`, shared `badge_1613`.

**Evidence:** A and B segment 0 for these three pages. The send preview draws
a two-column Field/Value table on desktop and literal “Field: To / Value: …”
paragraphs on phone. The received-request page separates “Agent:” from “CFO”
and “Requested action:” from its value into separate vertical blocks. The
request page repeats team context as prose and a badge above its composer.

**Fix:** Use `KeyValueList.tsx:43` for one message's To, Subject and Attachment,
with the existing message textarea and controls below. Pair Actor, Context and
Requested action as named facts in the received state. Keep the request's
dynamic selection context and existing team badge, but group their layout so
the composer follows a compact context block rather than detached labels.
`MockNodes.tsx:41`–`:42`, `:69`–`:80`, `:81`–`:88` currently know only generic
paragraph/table shapes; this needs explicit presentation metadata for these
screen/node IDs, not English content heuristics.

**Verify:** From an issued invoice, review recipient, subject, attachment and
message before Send/Do not send. In separate runs hand off from CFO and PA,
enter a long request, inspect the actor and selected-record context, then return
with Back. The actor and request must wrap together and remain selectable/readable
at 390. Keep the existing authored outcomes and shared assistant untouched.
Scope: frontend; live message delivery is not part of this finding.

### L20-003 — P2: adopt the existing control and record-row contracts

**Affected:** Every assigned page has a body control rendered by
`MockNodes.tsx:29`–`:38` or an interactive section at `:60`–`:70`.
The page table below maps all 27. Exact editable fields are
`agent_export/select_1671,input_1672`, `agent_personal/textarea_2507`,
`agent_reminder/input_2459,textarea_2939`, `agent_report_request/input_3145`,
`agent_request/textarea_1615`, `agent_send/input_1715` (authored as textarea).
`agent_access/checkbox_1726`–`checkbox_1730` already use shared Checkbox and
should retain it. Navigable records include capabilities `section_1627`,
`section_1633`, `section_1639`, `section_1645`, `section_1651`; picker
`section_2497`, `section_2503`; attachment `section_1689`.

**Evidence:** All A pairs, all B desktop segment 0 images, and C attachment
images. Buttons use the renderer's fixed 44px utility geometry everywhere,
independent of normal desktop density; some standalone actions stretch across
the entire content track (`agent_tags`, `agent_report_request`, Xero recovery).
The phone export field displays only the beginning of its long format request.
The source uses text colour as primary background, custom borders/radii and
plain native selects rather than the shared control contract. Labels are
associated, but help/error state does not use FormField context.

**Fix:** Keep runtime callbacks and node attributes; replace the styling path
with `.admin-button` semantic classes, FormField and Input/Select/Textarea.
Use FormActions for actual form/confirmation actions, retaining the authored
cancel/keep decision and one primary. Retain 44px coarse-pointer targets and
allow long phone labels to wrap. A long free-form requested-columns value fits
a shared Textarea better than a single visible line. Do not add validation
states that were not authored. Replace the listed custom interactive sections
with RowList/Row, preserving leading text, description, trailing action and
disclosure. Their current visual content is generally legible; this is a shared
pattern correction, not a request for extra cards or extra buttons.

Canonical source: FormField `:69`–`:94`, FormControls `:55`–`:105`, FormActions
`:30`, RowList `:49` and `:211`. Finance source: MockFields `:9`–`:27`,
MockNodes `:29`–`:38`, `:60`–`:80`.

**Verify:** Keyboard focus and label activation on every listed field; phone
select and long-format editing; cancel/keep versus confirm; existing invalid
states keep their field associations. Check the two-agent picker and attachment
row with pointer, Enter and Space. Review 1280 fine-pointer density and 390
coarse-pointer target size. This review did not run those interactions. Scope:
frontend; no new permissions, API, backend or translations of approved imported
financial copy. Any newly introduced Nessie control wording needs all seven
locales.

### L20-004 — P2: compact choices and confirmations should retain their parent

**Screens/nodes:** `agent_picker/section_2497,section_2503`;
`agent_export/section_1674,button_1675,button_1676`;
`agent_chart/paragraph_1708,paragraph_1709,button_1710,button_1711`;
`agent_credit/paragraph_1902,paragraph_1903,button_1904,button_1905`;
`agent_tags/table_3566,button_3567,button_3568` and the corresponding phone
sections listed in L20-001; `agent_xero/paragraph_2515,paragraph_2516,
button_2517,button_2518`.

**Evidence/current:** A desktop/phone pairs and B desktop segment 0 for all six.
Each currently navigates to a full finance page for a bounded choice, a
two-field file request or a short reviewed proposal. Most of the desktop page
is unused, and the calling invoice/conversation/selection is lost from view.
Blank space by itself is not a defect; the unnecessary task-level navigation is
the reason to change these six.

**Fix:** Host these existing bodies through shared Dialog (`lg` where the file
scope or three tag targets need room) and the existing overlay owner. The tag
rename retains its three target records; the file request retains its scope and
currency explanation. Chart/credit are compact previews leading to their real
larger review pages, not replacements for those editors. Keep direct addresses
and authored Back resolvable through the navigation framework. Do not create
a second modal, a synthetic parent screen, or a new backend action. Preserve
the running/failed/ready file outcomes as states of their existing request;
this report does not prescribe deleting their routes.

Canonical examples: CreateCrmRecordDialog `:60`–`:89`; Dialog `:32`–`:91`,
`:154`–`:184`; ConfirmDialog `:76`–`:112`. Current route-only composition is
FinanceMockScreen `:43`, `:63`, `:87`–`:105`.

**Verify:** Open from the actual calling record/conversation; Escape, scrim,
Cancel and Back return focus to the initiating control without changing the
request. Reopen and confirm the authored outcome. At 390 with a keyboard,
all fields and final actions must remain reachable. Do not force the larger
`agent_send`, `agent_reminder`, receipt proposal or review queue into these
dialogs. Scope: frontend; no provider sign-in or financial operation.

### L20-005 — P2: explain the rejected Xero request before its recovery action

**Nodes:** `xero_delivery_failed/button_3182` precedes `alert_3173`, then
`button_3174` and `button_3175`, in both variants.

**Evidence:** A desktop/phone pair and B `xero_delivery_failed-1280-0.png`.
“Reconnect the same connection” appears first as a broad secondary button,
before the warning explains why it is needed. “Review retained request” then
has primary styling, although reconnecting is the stated remedy. The final
return action points to the same reviewed-request route.

**Fix:** Render the existing warning first, then its Reconnect remedy as the
primary action, with retained-request navigation grouped as secondary actions.
Retain both authored navigation controls rather than silently losing an action;
do not invent a retry or claim that reconnect creates a bill. Use the shared
Notice and action contracts. This is a page-specific order/priority correction
in the presentation adapter, not a global rule moving every alert or button.
Source: FinanceMockScreen `:98`–`:100` retains authored order; MockNodes `:29`
and `:47` own styles. Canonical actions: FormActions `:30`, ConfirmDialog `:101`.

**Verify:** Enter rejected outcome, read the reason before choosing reconnect,
return to the retained OL-1082 request, and Keep in Nessie only. Separately open
the uncertain outcome and retain Check existing outcome as its primary; do not
apply this failure-specific change there. Scope: frontend; real reconnection
and delivery reconciliation remain outside this review.

### L20-006 — P3: actor-owned screens need their actor's shared identity

**Screens:** `agent_access`, `agent_personal`, `agent_request`, `agent_received`.
The authored header icons are desktop `icon_8394`, `icon_10433`, `icon_8212`,
`icon_8884`; phone `icon_17575`, `icon_19487`, `icon_17375`, `icon_18015`.
The renderer overrides them all at FinanceMockScreen `:90` with `credits`.

**Evidence:** All four A pairs and B desktop segment 0 images. The CFO and
Personal assistant headers share the same money-circle mark. The picker
`section_2497`/`section_2503` also presents agent names without the normal
agent identity tile.

**Fix:** Supply the existing illustrative CFO/PA actor to AgentAvatar or
IdentityTile consistently on these actor-owned surfaces and picker rows. Use
the same identity before and after a handoff. `AgentAvatar.tsx:46`–`:80` accepts
an already-held partial identity; do not manufacture a real agent ID, fetch
another team's identities, or persist duplicate human profiles. Other invoice,
file and recovery pages may legitimately use the Finance mark. Keep one
ScreenHeader and one Help/automatic-assistant doorway.

**Verify:** CFO → picker → PA → send request → received state, and the reverse;
identity and authored Back must follow the chosen actor at both widths. Scope:
frontend display only. Resolving live identities would be outside this task.

### L20-007 — P3: align numeric columns through the shared table metadata

**Nodes:** `agent_file/table_2399` Net/Tax/Total columns; `agent_tags/table_3566`
Amount column. Phone counterparts are listed in L20-001.

**Evidence:** A and B desktop images for both pages; C `agent_file-1280.png`.
Money values sit at the left of wide equal columns. Comparing `20.50` with
`100.00` requires following a ragged right edge. These are scan/review values,
not text labels.

**Fix:** Set `align: 'right'` for those exact numeric columns and retain original
currency values and precision. `DataTable.tsx:35` already supports alignment
and `:338` applies tabular numerals. MockNodes `:86` currently drops semantic
column metadata while mapping every value to text. Add explicit presentation
metadata by node/column ID, not currency-string guessing. Do not calculate,
convert, total or invent a footer row.

**Verify:** Compare both workbook rows and all three tag amounts at 1280;
at 390 grouped records or the horizontal viewport must keep value and currency
together. Scope: frontend only; no new financial computation.

### L20-008 — P3: remove the separator left by a removed reviewer-only section

**Nodes:** `agent_export_running/divider_8288`, phone `divider_17452`;
`agent_received/divider_8889`, phone `divider_18020`;
`agent_reminder/divider_10375`, phone `divider_19435`;
`agent_send/divider_8369`, phone `divider_17543`;
`agent_xero/divider_10451`, phone `divider_19504`.

**Evidence:** D desktop segment 0 for all five. After the reviewer-state section
is removed, a lone horizontal rule remains under the final action group. It
suggests another section without content. The corresponding phone divider nodes
remain in the committed source; their final D phone rendering is not yet
visually verified.

**Fix:** In `mock-presentation.ts:7`–`:15`, remove the separator structurally
associated with the exact removed reviewer-only section. Keep financial section
dividers. Do not restore the state selector or replace it with another notice.
`FinanceMockScreen.tsx:98`–`:100` currently renders the remaining content nodes
unchanged. Shared Section (`PageBody.tsx:86`) provides normal grouping without a
trailing empty section marker.

**Verify:** Open the file progress, received request, reminder, invoice send and
Xero draft-review states from their ordinary entry points at both widths. The
last real action should end the content, while authored financial separators
and Back remain. Scope: frontend cleanup only; no data or provider operation.

## Every assigned page

`A d/p` means both full source screenshots were viewed in the labelled pair.
`B d0` and `D d0` mean desktop segment 0 was also individually viewed. `B p0` means phone
segment 0 was viewed in a labelled sheet; `B p0/1` includes the individually
viewed additional segment. All assigned B segments are now viewed. Final D
availability is listed below.
`C d/p` is the additional focused copy-cleaned pair with the metadata caveat.
All controls receive L20-003; “retain body” means no further page-specific
restructuring beyond that shared correction. No row claims runtime actions
were exercised by this reviewer.

| ID / current title | Desktop evidence viewed | Phone evidence viewed | Current layout verdict → owning shared pattern | Create/edit decision | Issues |
| --- | --- | --- | --- | --- | --- |
| `agent_access` — CFO · tool access | A d; B d0; D d0 | A p; B p0 | Five readable permissions, clear Save/Open; retain body → Section, shared Checkbox, FormActions, actor identity | Page: a settings destination; no new create flow | L20-003, L20-006 |
| `agent_capabilities` — What the agent can do | A d; B d0; D d0 | A p; B p0/1 | Five readable destinations; descriptions wrap without overflow → RowList/Row with disclosure | N/A; keep explanatory page | L20-003 |
| `agent_chart` — Build a chart with an agent | A d; B d0; D d0 | A p; B p0 | Short request/proposal and two actions → shared Dialog; larger chart preview remains its own surface | Dialog for this compact preview | L20-003, L20-004 |
| `agent_credit` — Prepare credit note · INV-014 | A d; B d0; D d0 | A p; B p0 | Short scope/payment explanation and Review → shared Dialog; credit editor remains separate | Dialog for proposal, page for substantive review | L20-003, L20-004 |
| `agent_denied` — The agent cannot access this | A d; B d0; D d0 | A p; B p0 | Warning precedes two useful remedies; retain body → Notice and shared actions | N/A; existing recovery state | L20-003 |
| `agent_export` — Ask for a file | A d; B d0; D d0 | A p; B p0 | Two fields fit a bounded task; format request clips visually on phone → Dialog lg, FormField, Select, Textarea | Dialog for scope/format request | L20-003, L20-004 |
| `agent_export_done` — Your file is ready | A d; B d0; D d0 | A p; B p0 | File and exclusions readable; attachment metadata wraps beside action → RowList/Row with filename, subtitle, disclosure | N/A; request result | L20-003 |
| `agent_export_failed` — File creation needs attention | A d; B d0; D d0 | A p; B p0 | Warning, retained-selection explanation and Retry/Review readable; retain body → Notice/actions | N/A; recovery state | L20-003 |
| `agent_export_running` — Creating your file | A d; B d0; D d0 | A p; B p0 | Progress label and return action readable; ignore removed state shortcut → existing request progress state | N/A; retain request state | L20-003, L20-008 |
| `agent_file` — Attachment preview | A d; B d0; C d; D d0 | A p; B p0; C p | Desktop table useful but amounts left-aligned; phone loses row boundaries → shared scan DataTable or grouped preview records | Page/reader; no small editor | L20-001, L20-003, L20-007 |
| `agent_file_downloaded` — File | A d; B d0; C d; D d0 | A p; B p0; C p | Cleaned state is filename and two return controls; retain body → existing file/request result; no fabricated download confirmation | N/A; file result | L20-003 |
| `agent_personal` — Personal assistant · conversation | A d; B d0; D d0 | A p; B p0 | Message field and send/change fit; retain composer page with shared controls and actor identity | Page; conversation composer | L20-003, L20-006 |
| `agent_picker` — Choose an agent | A d; B d0; D d0 | A p; B p0 | Only two choices; full page unnecessary → Dialog with RowList and shared agent identities | Dialog; no agent creation | L20-003, L20-004, L20-006 picker rows |
| `agent_received` — Finance conversation | A d; B d0; D d0 | A p; B p0 | Actor/request labels detach from values → KeyValueList in existing result state, actor identity | N/A; retain conversation state | L20-002, L20-003, L20-006, L20-008 |
| `agent_reminder` — Review reminder · INV-013 | A d; B d0; D d0 | A p; B p0 | Recipient, subject, suggestion, optional replacement and send decision readable → shared composer fields/actions | Page; substantial editable message/recovery flow | L20-003, L20-008 |
| `agent_report_request` — CFO · income and spending | A d; B d0; D d0 | A p; B p0 | Filter/exclusion summary readable; long question in one line and two broad return controls → shared field/actions, retain report context | Page within existing report conversation; no speculative new submit | L20-003 |
| `agent_request` — CFO · conversation | A d; B d0; D d0 | A p; B p0 | Repeated context block before message; help rail already shared → compact named context, shared Textarea/actions, actor identity | Page; conversation composer | L20-002, L20-003, L20-006 |
| `agent_result` — Category changes applied | A d; B d0; D d0 | A p; B p0 | Partial success and unchanged Eurotrain remedy are readable; retain body → existing result with shared actions | N/A; result state | L20-003 |
| `agent_review` — Review receipt suggestions | A d; B d0; D d0 | A p; B p0 | Desktop Current/Proposed table useful; phone loses record boundaries → DataTable with stacked decision rows | Page; review and conflict decision | L20-001, L20-003 |
| `agent_review_queue` — CFO · review current documents | A d; B d0; D d0 | A p; B p0 | Default four entries are prose, conditional source cases read in JSON → record rows and existing Apply/Keep | Page; multi-document review | L20-001, L20-003 |
| `agent_send` — Send invoice to Oak & Co | A d; B d0; D d0 | A p; B p0/1 | Field/Value table is wrong shape for one message; phone repeats generic labels → KeyValueList plus shared message editor | Page; message approval with readable content | L20-002, L20-003, L20-008 |
| `agent_sent` — Invoice message sent | A d; B d0; D d0 | A p; B p0 | Recipient, unpaid status and two next destinations readable; retain body → existing result/actions | N/A; sent result | L20-003 |
| `agent_tags` — CFO · organise tags | A d; B d0; D d0 | A p; B p0 | Three targets useful; phone boundaries weak and desktop amount alignment poor → stacked shared decision table inside Dialog lg | Dialog for this three-target rename confirmation | L20-001, L20-003, L20-004, L20-007 |
| `agent_xero` — Prepare OfficeLab draft bill | A d; B d0; D d0 | A p; B p0 | Short reviewed amount/source/destination plus two actions → shared confirmation Dialog | Dialog; reviewed draft request only | L20-003, L20-004, L20-008 |
| `xero_delivery_failed` — Xero draft not created | A d; B d0; D d0 | A p; B p0 | Reconnect precedes reason and has weaker styling than Review → Notice first, remedy primary, retained-request actions secondary | N/A; keep recovery state | L20-003, L20-005 |
| `xero_delivery_uncertain` — Check Xero draft | A d; B d0; D d0 | A p; B p0 | Warning correctly precedes Check existing outcome; retain body and action meaning → Notice/shared actions | N/A; uncertain outcome state | L20-003 |
| `xero_draft_reconnect` — Reconnect Northstar Studio Xero | A d; B d0; D d0 | A p; B p0 | Retained-request explanation and return action fit; retain body → existing recovery state/shared actions | N/A; no live provider work | L20-003 |

## No additional restructuring and scope limits

No page-specific body redesign is requested for `agent_access`,
`agent_capabilities`, `agent_denied`, `agent_export_done`,
`agent_export_failed`, `agent_export_running`, `agent_file_downloaded`,
`agent_personal`, `agent_reminder`, `agent_report_request`, `agent_result`,
`agent_sent`, `xero_delivery_uncertain` or `xero_draft_reconnect` beyond the
shared control/row work and explicitly mapped identity changes. Their text is
readable and their main actions fit the supplied sample state. No assigned page
is an unconditional implementation pass because every page uses L20-003's
bespoke body-control path.

Do not restore removed mock banners, resets, the All mock screens catalog or
prototype-state shortcuts. The cleaned attachment screenshots are evidence that
copy cleanup and record-layout cleanup are separate tasks. Do not label a local
navigation outcome as a real download, provider authentication, delivered email
or posted financial operation. Functional completeness, arbitrary calculations,
request progress/reconciliation, and durable downloads belong to the existing
functional auditors; this report does not certify them or ask for an API.

Keep the selected-team and view-only boundaries, superuser rollout, flat menu
icons, authored Back, global automatic assistant and WebMCP. Dialog conversion
must use the existing navigation/overlay owner and preserve these boundaries.
No native build is in scope. Browser screenshots cannot certify installed-shell
keyboard, native Back or file-export behavior.

## Final evidence audit

Completed baseline visual review: 27 distinct pages, all 54 desktop/phone
layouts; 54 A screenshots, 56 B full-scroll screenshots and four C screenshots,
for 114 distinct source images before D. The labelled sheets are derivatives
and are not added to that source-image count. Every assigned B segment was
viewed: desktop segment 0 for every page; phone segments 0 and 1 for
`agent_capabilities` (scrollTop 0/19; content height 866) and `agent_send`
(scrollTop 0/7; content height 854); phone segment 0 for every other page.
Desktop content viewport height is 847. No B segment remains unreviewed. The
report does not count JSON parsing or screenshot existence as visual
verification.

The 27 D desktop images bring the distinct source-image total to **141**.
All available assigned D desktop segments were viewed; each is segment 0.
At the 2026-11-07 21:09 UTC checkpoint, the capture sweep had not reached this group's phone pages. The following exact
D images remain unavailable and unverified: width **390**, segment **0**, for
`agent_access`, `agent_capabilities`, `agent_chart`, `agent_credit`,
`agent_denied`, `agent_export`, `agent_export_done`, `agent_export_failed`,
`agent_export_running`, `agent_file`, `agent_file_downloaded`, `agent_personal`,
`agent_picker`, `agent_received`, `agent_reminder`, `agent_report_request`,
`agent_request`, `agent_result`, `agent_review`, `agent_review_queue`,
`agent_send`, `agent_sent`, `agent_tags`, `agent_xero`, `xero_delivery_failed`,
`xero_delivery_uncertain`, `xero_draft_reconnect`. Any further phone segments
cannot yet be enumerated because those pages have not been captured. Their
baseline full-scroll review is complete; exact final phone rendering is unclaimed.
The C revision mismatch and D's pending final provenance index remain explicit
evidence limits.

The reviewer did not operate live user flows; the ranked findings name the
main/recovery paths the coordinator must verify after fixes. Lightweight checks
cover the optional analysis script's syntax, all 27 unique disposition rows and
whitespace. Product tests, builds and native checks were not run for this
report-only change. No durable artifact is stored in a worktree slated for
cleanup other than the two committed review files.
