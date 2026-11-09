# Finance layout review 15: invoice issue and delivery

The invoice pages need five shared presentation fixes: compact decision dialogs,
normal action geometry, shared form fields, structured invoice lines, and clearer
failure-action ordering. Keep document previews and the seven-field invoice
settings editor on pages. The payment disclosures and short history already have
readable layouts; they do not need pagination.

This is a review report. No product, generated data, permissions, provider, API,
financial operation, or native application was changed.

## Ownership and revisions

- Worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-783e10de`.
- Branch: `t3/review-invoice-issue-delivery`.
- Starting HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- Requested product baseline: `edfd19611e5fc4f5a8ca204300c59ac8f636d802`.
- Reviewed Finance source: committed tree
  `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`, read with `git show` from
  `C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107`.
  The coordinator's mutable working files were not treated as final source.
- Canonical normal Nessie sources: this review worktree's starting HEAD.
  The report names these separately because shared shell/dialog work has advanced
  since the requested product baseline.
- Scope: all 31 assignment IDs, each at 1280 and 390 pixels; no delegation.
- Only this report is committed. Analysis and contact sheets live under
  `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout-review\15-invoice-issue-delivery`.

I read the repository instructions, `skills/ui-design/SKILL.md`, the design
standard and source catalog, navigation overview, page-type, overlay and relevant
native screen-bar/Back contracts, and the Finance mock guide. I fetched and used
`UnlikeOtherAI/nessie-skills/skills/unslop/SKILL.md` for this report. The explicit
no-subdelegation instruction governs this review.

## Evidence and how to read the page matrix

All visual claims below are image inspection, not claims that I ran a browser
or exercised a financial operation. The final coverage section records the
capture manifests, counts and limits.

Evidence roots:

- **B**: `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\before`;
  manifest `sourceRevision` `edfd19611e5fc4f5a8ca204300c59ac8f636d802`;
  capture harness HEAD `4ecd9d758e0b87b871e4961e3c43192e6f866401`.
- **A**: `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\after`;
  manifest `sourceRevision` `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`;
  capture harness HEAD `9247c184236d96f708a925b36139549fe5a11b81`.
- **H**: `D:\BuildArtifacts\nessie\finance-shared-help-20261107\after`;
  source `27f06782de29deee515d89f23780045abce49250`, the supplied prior Help sweep.
- **C**: `D:\BuildArtifacts\nessie\finance-completeness-20261107\presentation-copy\after`.
  Its actual `results.json` labels the revision
  `48d9b5669a80b4093166f7033f04d6483b493bee`; it must not silently be relabelled
  as `28ae7f94`. It includes `invoice_preview` among its 15 pages.

`B1280:0` means the exact file `B/<screenId>-1280-0.png`; `H390` means
`H/<screenId>-390.png`. Segment numbers explicitly enumerate the images viewed.
`initial-1280-01.png` through `initial-1280-16.png` in the exclusive external
directory are labelled, unscaled, two-image contact sheets of B desktop images.
`initial-390-01.png` through `initial-390-11.png` are labelled, unscaled,
three-image sheets of H phone images. `before-390-01.png` through
`before-390-11.png` contain all 33 B phone segments, including the lower
preview/settings segments. I inspected these with `view_image` at
original resolution. `after-1280-01.png` through `after-1280-16.png` contain
all 31 A desktop segments; `after-390-01.png` through `after-390-11.png`
contain all 31 A phone segments. The first invoice desktop/phone, both lower B phone
segments, both focused C preview images, and the final A phone settings/preview
images were also opened individually.

The old banners, reset/catalog links, sample-account wording and review shortcuts
in B/H images are owned by the coordinator's copy cleanup. They are excluded from
the findings. The committed presentation adapter already removes or replaces
them. The A desktop images confirm their removal. Actual statuses such as
Draft, Issued, Paid, Overdue, and Uncertain are financial information and should
remain. The older H images do not establish pixel-perfect current shell
appearance. The capture fixture uses 900px-high browser viewports, en-GB and
Nessie theme (`layout-review-sweep.mjs:23`); it is not a signed-in production or
native session. The fixture supports an optional shared assistant, while this
sweep does not request that option (`fixture.tsx:34`). Missing fixture Chat
actions and sidebar loading skeletons are therefore not reported as product
defects or proof about the live global assistant.

## Canonical examples and legitimate exceptions

Paths here are repository relative. Line references are to the source revision
specified above, not a moving checkout.

| Concern | Actual normal Nessie evidence | Rule for these pages |
| --- | --- | --- |
| List composition | `admin/src/pages/comms/CommsContactsPage.tsx:261` and `:266` compose `ListToolbar`; `:327` owns the header; `:371` opens `PageBody`; `:392` renders `ContactsTable`; `:408` puts `PaginationFooter` in sibling `PageFooter`. `admin/src/components/features/comms/contacts/ContactsTable.tsx:199` uses the shared `DataTable`. | Preserve one header and body. Do not copy the contacts page wholesale into an invoice detail. |
| Table records | `admin/src/components/shared/DataTable.tsx:36` supports numeric alignment; `:130` supports `stackBelowSm`; `:338` applies right alignment and tabular numerals; `:346` supplies phone labels; `:352` supplies a real disclosure control for openable rows. | Invoice line summaries are read-only rows, so they need no fake disclosure or row action. Related payment/invoice records do need the existing chevron. |
| List toolbar | `admin/src/components/shared/ListToolbar.tsx:40` composes a shared search field, filters and optional count. | None of these one/two-line invoice summaries needs invented search, filters or counts. |
| Paging | `admin/src/components/shared/PageBody.tsx:39` owns the body scroller; `:51` defines the non-scrolling `PageFooter`. `PaginationFooter.tsx:53` hides a one-page strip at normal page sizes. `docs/standards/design-system.md:782` states the ownership rule. | No assigned page needs a new pager. If history later becomes genuinely paged, put its pager outside `PageBody`; do not append Previous/Next to a node stack. |
| Fields and errors | `admin/src/components/shared/FormField.tsx:61` creates field context and links the label/help/error; `:84` provides the described-by and invalid state; `FormControls.tsx:55`, `:74`, `:90` render shared Input, Select and Textarea. | Reuse their control, focus, disabled and accessible-error contracts. Keep authored values, bindings and sample outcomes; do not invent financial validation or a backend. |
| Form actions | `admin/src/components/shared/FormActions.tsx:29` places a form's actions together; `admin/src/styles.css:5682` and `:5742` define the base fields/buttons; the final One control system block at `:8750`, `:8774` and `:8818` owns their final shared appearance. `docs/standards/design-system.md:850` retains 44px coarse-pointer targets. | Natural-width desktop buttons; wrapping or stacking is deliberate on phone. Use the shared primary/secondary/danger treatments. |
| Compact creation | `admin/src/components/features/comms/crm-records/CreateCrmRecordDialog.tsx:60` uses `Dialog size="lg"` and `:69` hosts the existing record form; it retains pending and cancel handling. | A small amount/reason or confirmation task should use this shell, not a new modal system. |
| Larger detail editor | `admin/src/components/features/comms/crm-records/CrmRecordDetail.tsx:147` owns `ScreenHeader`, `:157` opens `PageBody`, `:214` renders the Details form. `CrmRecordForm.tsx:198` composes real fields with per-field errors and `:211` renders save status. | The invoice settings editor and document previews legitimately retain pages. This is not a direction to copy CRM autosave/API behavior into Finance. |
| Confirmation and modal ownership | `admin/src/components/shared/ConfirmDialog.tsx:72` initially focuses Cancel; `:77` composes `Dialog`; `:101` chooses the semantic confirm style. `Dialog.tsx:154` uses `useOverlay`, `:168` uses `OverlayPortal`, `:183` announces a dialog, `:227` keeps a supplied footer outside its body scroller. | Keep focus, Escape, Back, scrim, title, viewport scroll and return focus under the existing overlay owner. Route entry/deep links must still reach the same authored task. |
| Related records | `admin/src/components/shared/RowList.tsx:49` owns record-list framing and `:211` owns a shared row with title, subtitle, trailing data and native link/button semantics. | The existing invoice/payment disclosure shape is already readable. A renderer refactor should reuse this family without turning a single related record into a table. |
| Header, Help and native bridge | Finance's committed `FinanceMockScreen.tsx:88` already uses `ScreenHeader`, and `:104` uses `FinanceHelpLayout`. `docs/navigation/native-shell.md:200` assigns one publisher/renderer to `ScreenHeader`; `:225` describes modal suspension of native controls. | Keep that system, authored Back, the selected-team controls, automatic assistant and WebMCP. Do not add body Help controls, custom native bars or a second Finance navigation system. |

A short page is not automatically defective. A stable record outcome or a
three-event history can be short and useful. An invoice preview may retain a
document-shaped read-only summary. The defects below concern action geometry,
decision context and line structure, not whitespace alone.

All five findings below were reconfirmed in the corresponding A desktop and
phone image paths from the page matrix. No finding depends on the removed banner
or review catalog.

## Ranked findings

### L15-001 — P2: compact decisions leave their invoice context for full pages

Affected screens and exact authored nodes (desktop and phone reuse these body
IDs):

- `invoice_015_cancel`: `input_1863`, `button_1864`, `button_1865`.
- `invoice_cancel`: `alert_2440`, `button_1020`, `button_1021`.
- `invoice_credit`: `input_1023`, `input_1024`, `button_1026`, `button_1027`,
  with recorded-decision guard `button_4011` preserved.
- `invoice_credit_review`: `paragraph_1772`, `paragraph_1773`, `button_1774`,
  `button_1775`, with guard `button_4007` preserved.
- `invoice_issue`: `paragraph_967`, `table_3412`, `alert_968`, `button_969`,
  `button_970`, `paragraph_3413`.
- `invoice_pdf_request` and `invoice_issued_pdf_request`: `paragraph_3138`,
  `paragraph_3139`, `button_3140` in each distinct screen.

**Current:** the generic page renderer at committed `FinanceMockScreen.tsx:87`
puts every task into a full page. A desktop `invoice_015_cancel-1280-0.png`,
`invoice_credit_review-1280-0.png`, `invoice_issue-1280-0.png` and
`invoice_issued_pdf_request-1280-0.png`, plus their A phone counterparts, show
one decision consuming a full navigation destination. The small credit form has
only two fields; the cancellation has one. This is a mismatch with the requested
small-task presentation, not a missing financial API.

**Expected / smallest fix:** add an explicit presentation classification for
these screen IDs in the shared Finance presentation layer, retaining their
authored nodes, callbacks, state guards and stable entry routes. Host cancellation
and the amount/reason credit task in `Dialog`; use the same dialog's review step
or a deliberate confirmation for credit. `invoice_issue` needs a roomy `lg`
dialog with its two complete line records and a fixed action footer, not a tiny
confirmation that drops the invoice basis. The PDF request dialog keeps the CFO
task context and the authored file-result destination. Do not replace it with
the global assistant or introduce a second conversation service. The normal
examples are `CreateCrmRecordDialog.tsx:60`, `Dialog.tsx:227` and
`ConfirmDialog.tsx:77`.

**Verify:** enter each task from the invoice/preview control, inspect the complete
summary, cancel with the explicit button, Escape, Back and close control, and
confirm the authored success outcome. Check return focus and retained form values.
At 390px, scroll to both line records and keep Issue/Keep as draft reachable above
the keyboard/safe-area boundary. Re-enter a recorded credit and preserve its
guard. No backend/provider operation is in scope. Do not convert the larger
invoice settings form or document previews into this dialog class.

### L15-002 — P2: Finance actions bypass shared styles and stretch into bars

**Scope:** the 30 pages in the matrix that have body actions. Their exact body
button IDs are listed in the node register below. `invoice_history` has no body
button and needs no page-specific action-layout change; its common context
controls receive only any central renderer-style change.

**Current:** committed `MockNodes.tsx:29` assembles a separate `min-h-11
rounded-lg` button contract; `:31` paints primary actions with `--tx`/`--main`
instead of the shared semantic action style. `:73` and the surrounding page
grids stretch standalone buttons to the full track. Examples in A include
`invoice_012-1280-0.png` (`button_2876`),
`invoice_paid-1280-0.png` (`button_3729` through `button_3731`),
`invoice_issued_pdf_ready-1280-0.png` (`button_3142`, `button_3143`),
`invoice_settings-1280-0.png` (`button_2482`) and
`reminder_sent-1280-0.png` (`button_2466`). Short navigation actions become
664px or 1008px horizontal strips. Other actions on the same pages remain
natural width simply because they happen to be in an authored row. Cancellation
also looks like an ordinary secondary action rather than a deliberate destructive
confirmation.

**Expected / smallest fix:** use `.admin-button` and its semantic variants in the
existing button renderer, with shrink-to-content alignment for standalone
desktop actions. Compose form commit/cancel controls with `FormActions`; compose
related navigation actions as one wrapping row. Preserve the callbacks and every
authored financial control. Use the existing danger style for the actual Cancel
invoice confirmation. Phone actions may stack/full-width where a long label
needs it; do not force a narrow unwrappable row. Source examples:
`styles.css:5742`/`:8818`, `FormActions.tsx:29`, `ConfirmDialog.tsx:101`.

**Verify:** inspect primary, secondary, destructive, focus and coarse-pointer
states at both widths. Specifically check the long reconnect-return labels,
the invoice record action cluster, the settings Save action and already-recorded
credit guards. All targets remain at least 44px on touch. Keep WebMCP references
on the same controls. No additional actions, menus or backend work are needed.

### L15-003 — P2: the settings editor and small forms miss shared field behavior

**Affected:** `invoice_015_cancel/input_1863`;
`invoice_credit/input_1023,input_1024`; and
`invoice_settings/input_2473,input_2474,input_2475,input_2476,input_2477,input_2478,input_2479`.

**Current:** committed `MockFields.tsx:11` supplies custom field styling and
`:15` builds a separate label/control structure. The labels are associated with
their controls, which is good, but they do not inherit the shared focus,
described-by, invalid and disabled contract. In A
`invoice_settings-390-0.png`, the payment-instructions value in `input_2476` is
cut to one input line; the only way to read the rest is to move within the field.
The old B/H layout puts Save below the initial phone fold; B segment 1 confirms
that it is reachable by ordinary scrolling. In A, removing the banner brings
Save into the initial 390px fold; there is no remaining lost-Save finding. The
desktop prefix/next-number pair is aligned and can remain paired.

**Expected / smallest fix:** render the authored text controls through
`FormField` and `Input`/`Textarea`, retaining explicit IDs and runtime field
callbacks. Use a short shared Textarea for payment instructions (and an address
textarea if multiline address content is supported); do not invent more fields.
Keep `invoice_settings` as a page with logical business/payment/numbering
sections and one shared action row. Use existing error/help semantics whenever
an authored error state exists. This review does not request new validation
rules, arbitrary financial calculation, persistence or API errors.

Canonical implementation: `FormField.tsx:61`, `FormControls.tsx:55` and `:90`;
the larger actual editor is `CrmRecordDetail.tsx:214` with
`CrmRecordForm.tsx:198`.

**Verify:** tab through labels and controls, read the full payment instructions
without horizontal text hunting, change both numbering fields and Save through
the existing outcome. Inspect phone scrolling with the keyboard and the final
Save button. Verify authored error/help text is linked to the appropriate
control if present. No UOA-owned identity field or server store is introduced.

### L15-004 — P2: invoice lines lose numeric hierarchy and a shared phone row shape

**Affected exact screens/nodes:** `invoice/table_2419`;
`invoice_issue/table_3412`; `invoice_issued/table_3414`;
`invoice_preview/table_3416`; `invoice_issued_preview/table_3416`;
`invoice_overdue/table_2454`. In mobile JSON those same `table_*` IDs are
authored stacks whose child paragraphs hold each column label/value.

**Current:** committed `MockNodes.tsx:84` uses `DataTable`, but `:86` forwards
only column key/header/render; it drops semantic numeric alignment. A
`invoice_issue-1280-0.png` and both preview images show Net/VAT/Total
left-aligned across widely separated columns. The A phone images render each
line as four equally weighted paragraphs. On the two-line previews the line
name, amount components and next line have only spacing to distinguish them.
This is readable text, but weaker than a shared labelled mobile
record structure.

**Expected / smallest fix:** keep one shared invoice-line presentation mapping
for these authored table nodes. Mark Net/Tax/VAT/Total columns as right-aligned
with tabular numerals (`DataTable.tsx:338`). Keep the authored phone record
summary, but give it shared row boundaries and labelled value alignment through
the shared record-list family (`RowList.tsx:49`, `:211`). Give each line a clear
name and total and preserve every net/tax/total value. The data is already
structured; do not interpret free text to infer money semantics. Use explicit
column/node metadata. The design standard distinguishes decision-table stacking
from scan-table scrolling (`design-system.md:255`): do not blindly apply
`stackBelowSm` to every financial table. No invented pagination, row disclosure,
edit affordance or calculator belongs on these one/two-row read-only summaries.

**Verify:** compare desktop and phone for every affected screen, especially the
two different tax treatments on INV-015. Both complete lines, each tax and the
£600.00 basis remain visible; no horizontal page overflow. Draft/issued status,
PDF request, Issue and Back still lead to their authored destinations.

### L15-005 — P2: failed-delivery recovery puts an action before its explanation

**Affected exact nodes:** `invoice_delivery_failed/button_3176,alert_3167,button_3168,button_3169`
and `reminder_failed/button_3179,alert_3170,button_3171,button_3172`.

**Current:** A desktop and A phone images place Reconnect first, then the
failure notice, then two large buttons leading to the same reviewed request.
The primary emphasis lands on Review retained request while the action needed
to resolve rejected mailbox access is secondary and above its explanation.
The source confirms the duplicate route destinations; no live provider behavior
is inferred from the images. The order is authored data plus the undifferentiated
node stack at committed `MockNodes.tsx:17`/`:73`.

**Expected / smallest fix:** present the Notice first. Follow it with a compact
shared recovery action row that emphasizes Reconnect and keeps Review retained
request as the secondary inspection action. Preserve the additional Return to
reviewed request control and its destination, but present it as secondary
navigation below that row rather than as a third competing action bar. This
retains the authored controls and sample failure/recovery path. Reuse Notice and
shared action CSS; no new provider connection logic is requested. The shared
action/feedback examples are `FormActions.tsx:29`, `:57` and
`styles.css:5742`.

**Verify:** enter both rejected-access states, read the reason before choosing
an action, reconnect to the existing retained-request outcome and return to the
same reviewed request. Then inspect each uncertain-delivery sibling: Check
existing outcome must remain the primary action, with no new retry/send shortcut.
Do not actually reconnect a provider or send a message in this frontend review.

## Page-by-page disposition

`Page` means keep a dedicated owning page. `Dialog` means a compact task opened
from its existing owning record/preview, retaining stable routing and authored
Back. `N/A` means a read-only state, result or history with no create/edit form.
L15-002 is a shared renderer change wherever body buttons exist; it is not an
instruction to redesign 30 different pages.

| ID / authored title | Desktop evidence viewed | Phone evidence viewed | Current layout verdict | Proposed owning shared pattern | Create/edit decision | Findings / pass |
| --- | --- | --- | --- | --- | --- | --- |
| `invoice` — INV-014 · Oak & Co | B1280:0; A1280:0 | B390:0; A390:0; H390 | Useful totals, related payment with chevron, actions and one read-only line. Phone values fit. | ScreenHeader + Section; shared related-record row; numeric line summary. | Page; Record payment remains its own authored task. | L15-002, L15-004. Related-row disclosure visually passes. |
| `invoice_012` — INV-012 · paid | B1280:0; A1280:0 | B390:0; A390:0; H390 | Clear short paid summary; Open customer stretches across the desktop. | Plain record summary + natural-width navigation action. | N/A; retain paid record state. | L15-002. |
| `invoice_013_paid` — INV-013 · paid | B1280:0; A1280:0 | B390:0; A390:0; H390 | Readable paid outcome; return action is oversized. | Shared status/summary and secondary navigation. | N/A. | L15-002. |
| `invoice_015_cancel` — Cancel INV-015? | B1280:0; A1280:0 | B390:0; A390:0; H390 | One reason field and two decisions occupy a page; destructive choice lacks semantic treatment. | Dialog + FormField + FormActions/danger confirmation. | Dialog. | L15-001, L15-002, L15-003. |
| `invoice_015_cancelled` — INV-015 · cancelled | B1280:0; A1280:0 | B390:0; A390:0; H390 | Cancellation and retained-history consequence are clear; return action stretches. | Shared record outcome, status and secondary return. | N/A; retain state. | L15-002. |
| `invoice_015_current` — INV-015 · Oak & Co | B1280:0; A1280:0 | B390:0; A390:0; H390 | Current summary plus a single full-width Open invoice. | Compact shared summary + ordinary navigation action; retain every conditional destination. | N/A; not an editor. | L15-002. No redirect/flow removal proposed. |
| `invoice_015_paid` — INV-015 · paid | B1280:0; A1280:0 | B390:0; A390:0; H390 | Amount/account outcome is clear; primary return is a desktop bar. | Record summary + ordinary return action. | N/A. | L15-002. |
| `invoice_cancel` — Credit or cancel invoice | B1280:0; A1280:0 | B390:0; A390:0; H390 | Clear payment-related cancellation refusal; tiny choice takes a whole page. | Dialog/Notice over the invoice, shared actions. | Dialog. | L15-001, L15-002. |
| `invoice_credit` — Credit INV-014 | B1280:0; A1280:0 | B390:0; A390:0; H390 | Two-field amount/reason task; explanation fits; regular labels but custom controls. | Dialog + shared fields/actions; retain CFO handoff and recorded guard. | Dialog. | L15-001, L15-002, L15-003. |
| `invoice_credit_review` — Credit note · INV-014 | B1280:0; A1280:0 | B390:0; A390:0; H390 | Amount/consequence and two stretched decisions. | Same credit dialog's review step / shared confirmation. | Dialog review. | L15-001, L15-002. |
| `invoice_credited` — INV-014 · credited | B1280:0; A1280:0 | B390:0; A390:0; H390 | Clear credit outcome; original payments and refund-state branches retained in source. | Shared record outcome + ordinary history/refund navigation. | N/A; refund task stays separate. | L15-002; conditional branches source-reviewed only. |
| `invoice_delivery_failed` — Invoice email not sent | B1280:0; A1280:0 | B390:0; A390:0; H390 | Reconnect appears above reason; three action bars compete. | Notice then shared recovery actions and secondary return. | N/A; recovery state. | L15-002, L15-005. |
| `invoice_delivery_uncertain` — Check invoice delivery | B1280:0; A1280:0 | B390:0; A390:0; H390 | Notice correctly leads to Check existing outcome; buttons stretch on desktop. | Keep Notice + outcome-check action + secondary return. | N/A; retain state page. | L15-002. Recovery hierarchy otherwise passes. |
| `invoice_history` — INV-014 · history | B1280:0; A1280:0 | B390:0; A390:0; H390 | Three readable chronological events; no pointless frame, table or pager. | Keep plain semantic history list; preserve conditional recorded events. | N/A. | Verified visual pass; no page-specific change. |
| `invoice_issue` — Issue INV-015? | B1280:0; A1280:0 | B390:0; A390:0; H390 | Complete two-line issue review; phone paragraphs weaken line boundaries. | Roomy Dialog with shared line records and fixed shared action footer. | Dialog confirmation, not a tiny popup. | L15-001, L15-002, L15-004. |
| `invoice_issued` — INV-015 · Oak & Co | B1280:0; A1280:0 | B390:0; A390:0; H390 | Clear issued/not-sent state and actions; line table lacks numeric/phone hierarchy. | Keep record page, shared action row and shared line summary. | Page; issue/payment/cancel tasks stay contextual. | L15-002, L15-004. |
| `invoice_issued_pdf_ready` — Issued INV-015.pdf | B1280:0; A1280:0 | B390:0; A390:0; H390 | File metadata is clear; two desktop-wide return/preview strips. | Shared file-result summary + ordinary preview/return actions. | N/A; preserve file outcome. | L15-002. No new PDF bytes/download claimed. |
| `invoice_issued_pdf_request` — CFO · issued invoice PDF | B1280:0; A1280:0 | B390:0; A390:0; H390 | One contextual request and one action consume a full page. | Shared task Dialog retaining CFO context and result route. | Dialog. | L15-001, L15-002. |
| `invoice_issued_preview` — Issued invoice preview | B1280:0; A1280:0 | B390:0; A390:0; H390 | Document information belongs on a page; line records need structure. | Read-only document page, shared lines and action row. | Page; no edit form. | L15-002, L15-004. Copy cleanup confirmed in A. |
| `invoice_mailbox_reconnect` — Reconnect Studio mailbox for INV-015 | B1280:0; A1280:0 | B390:0; A390:0; H390 | H phone title wraps safely; A title and the long return action fit without collision. | Keep shared recovery page/Notice and ordinary return action. | N/A; no provider form added. | L15-002. Title wrapping passes. |
| `invoice_overdue` — INV-013 · overdue | B1280:0; A1280:0 | B390:0; A390:0; H390 | Status and remaining amount clear; single line and detached full-width payment action. | Keep record page; shared line summary and action cluster. | Page; existing payment/reminder doorways. | L15-002, L15-004. |
| `invoice_paid` — INV-014 · paid | B1280:0; A1280:0 | B390:0; A390:0; H390 | Paid amount clear; three independent action bars; credit/refund branches retained. | Shared record outcome + grouped history/refund/return actions. | N/A. | L15-002; alternate branches source-reviewed only. |
| `invoice_payment` — Invoice payment · £450.00 | B1280:0; A1280:0 | B390:0; A390:0; H390 | Linked invoice row and chevron are readable; View account stretches. | Keep detail page; shared RowList/Row on renderer consolidation; ordinary View account. | N/A; not a new-payment editor. | L15-002. Related-row disclosure visually passes. |
| `invoice_pdf_ready` — INV-015.pdf | B1280:0; A1280:0 | B390:0; A390:0; H390 | Draft PDF status is relevant; metadata/preview/return fit; actions stretch. | Shared file-result summary with draft state and ordinary actions. | N/A. | L15-002. Keep draft/issued distinction. |
| `invoice_pdf_request` — CFO · invoice PDF | B1280:0; A1280:0 | B390:0; A390:0; H390 | Compact request and Create PDF action take a full page. | Shared task Dialog preserving CFO context. | Dialog. | L15-001, L15-002. |
| `invoice_preview` — Invoice preview | B1280:0; A1280:0; C1280 | B390:0,1; A390:0; H390; C390 | Appropriate document page; final phone summary fits; Issue remains a separate stretched bar. | Shared read-only line records and action row; preserve draft state. | Page; Issue opens contextual confirmation. | L15-002, L15-004; complete segment review recorded below. |
| `invoice_settings` — Invoice details | B1280:0; A1280:0 | B390:0,1; A390:0; H390 | Seven fields justify a page; instructions remain clipped inside phone input; final Save is visible in the first fold. | PageBody/Section + FormField/Input/Textarea + FormActions. | Page, not a small dialog. | L15-002, L15-003; full-scroll follow-up recorded below. |
| `reminder_failed` — Reminder not sent | B1280:0; A1280:0 | B390:0; A390:0; H390 | Reconnect precedes reason; review/return actions compete. | Notice first, shared recovery action row, secondary navigation. | N/A; recovery state. | L15-002, L15-005. |
| `reminder_mailbox_reconnect` — Reconnect Studio mailbox for INV-013 | B1280:0; A1280:0 | B390:0; A390:0; H390 | H title wraps without collision; A title and recovery content fit. | Keep shared recovery state and ordinary return action. | N/A; no sign-in/provider UI invented. | L15-002. Title wrapping passes. |
| `reminder_sent` — INV-013 · reminder sent | B1280:0; A1280:0 | B390:0; A390:0; H390 | Sent reminder and unpaid invoice clearly distinguished; return action oversized. | Shared outcome summary + ordinary return action. | N/A. | L15-002. Keep reminder/payment distinction. |
| `reminder_uncertain` — Check reminder delivery | B1280:0; A1280:0 | B390:0; A390:0; H390 | Warning and Check existing outcome have correct order; actions stretch. | Keep existing Notice/check/return hierarchy with shared controls. | N/A. | L15-002. No new retry/send action. |

## Exact body-action node register for L15-002

IDs apply within the named screen in both authored layout JSON files. Conditional
buttons remain conditional. This register includes source-only alternate states;
their existence is not a claim that the default screenshot displayed them.

| Screen | Body action node IDs |
| --- | --- |
| `invoice` | `button_990`, `button_991`, `button_992`, `button_993`, `button_1980`, `button_3290`, `button_3959`, `button_3960`, `button_3963`, `button_3964` |
| `invoice_012` | `button_2876` |
| `invoice_013_paid` | `button_2777` |
| `invoice_015_cancel` | `button_1864`, `button_1865` |
| `invoice_015_cancelled` | `button_1869` |
| `invoice_015_current` | `button_3743` through `button_3752`, each with its existing visibility condition |
| `invoice_015_paid` | `button_1771` |
| `invoice_cancel` | `button_1020`, `button_1021` |
| `invoice_credit` | `button_1026`, `button_1027`, `button_4011` |
| `invoice_credit_review` | `button_1774`, `button_1775`, `button_4007` |
| `invoice_credited` | `button_3995`, `button_3996`, `button_3999`, `button_4000` |
| `invoice_delivery_failed` | `button_3176`, `button_3168`, `button_3169` |
| `invoice_delivery_uncertain` | `button_3159`, `button_3160` |
| `invoice_issue` | `button_969`, `button_970` |
| `invoice_issued` | `button_974`, `button_975`, `button_976`, `button_2416`, `button_2417` |
| `invoice_issued_pdf_ready` | `button_3142`, `button_3143` |
| `invoice_issued_pdf_request` | `button_3140` |
| `invoice_issued_preview` | `button_964`, `button_965` |
| `invoice_mailbox_reconnect` | `button_3178` |
| `invoice_overdue` | `button_2455`, `button_2456`, `button_2768` |
| `invoice_paid` | `button_3729`, `button_3730`, `button_3731`, `button_3972`, `button_3973`, `button_3976`, `button_3977` |
| `invoice_payment` | `button_1013` |
| `invoice_pdf_ready` | `button_3142`, `button_3143` |
| `invoice_pdf_request` | `button_3140` |
| `invoice_preview` | `button_964`, `button_965`, `button_2433` |
| `invoice_settings` | `button_2482` |
| `reminder_failed` | `button_3179`, `button_3171`, `button_3172` |
| `reminder_mailbox_reconnect` | `button_3181` |
| `reminder_sent` | `button_2466` |
| `reminder_uncertain` | `button_3162`, `button_3163` |

## No-change decisions and boundaries

- `invoice_history` needs no page-specific layout change. Its three event items
  in `list_1029` are readable at both widths; an event is not an actionable
  record, so no fake chevron, DataTable or pager is requested.
- Keep the readable related-record disclosures in `invoice/section_989` and
  `invoice_payment/section_1011`; if their shared renderer changes, adapt them
  to `RowList`/`Row` while preserving title, subtitle, amount/status and chevron.
  Do not introduce a table for a single linked record.
- Keep document previews as document pages and invoice settings as a proper
  editor page. Do not turn a complex invoice/receipt editor elsewhere into a
  tiny popup by analogy with this review's compact amount/reason task.
- Keep successful/failed/uncertain state information, the PDF draft/issued
  distinction, sent-but-unpaid distinction, refund guards, original payment
  linkage and all current sample outcomes.
- All five findings are frontend presentation work. Real delivery, attachment
  bytes, provider authentication, money posting, arbitrary accounting math,
  API integrations and SSO storage are outside this tranche. No such work is
  needed to address these findings.
- New Nessie controls require all seven translations. Imported English financial
  copy is approved. Do not restore banners, resets, the All mock screens catalog
  or prototype-state shortcuts to make verification easier.
- Preserve the selected-team/view-only boundary, superuser rollout, flat Finance
  menu and icons, authored Back, shared Help/global assistant and WebMCP. A dialog
  conversion must use the existing overlay/route system rather than bypass it.

## Final coverage and limitations

Reviewed on Maxis using the coordinator's existing Playwright Finance-fixture
captures at 1280×900 and 390×900, en-GB, Nessie theme. I inspected the images with
view_image; I did not run another browser or screenshot server.

- **31/31 pages, 62/62 desktop/phone layouts** have individual dispositions.
- **159 original screenshots visually inspected:** B 64 (31 desktop + 33 phone),
  A 62 (31 desktop + 31 phone), H 31 phone, and C 2 invoice-preview images.
  Contact-sheet derivatives and repeated individual opens are not added to this
  original-image count.
- B results.json labels product source
  edfd19611e5fc4f5a8ca204300c59ac8f636d802 and capture harness
  4ecd9d758e0b87b871e4961e3c43192e6f866401. A results.json labels product source
  28ae7f94a73a8b2800e1033e348d0b7837ee99d8 and capture harness
  9247c184236d96f708a925b36139549fe5a11b81.
- **No missing assigned B/A page-width or scroll segment.** B has extra segment 1
  for invoice_preview at 390px (scrollTop 28; body total 875px) and
  invoice_settings at 390px (scrollTop 60; body total 907px); both were inspected
  in contact sheets and individually. Every other B layout has segment 0 only.
  Every assigned A layout has segment 0 only; all content fits its 847px body.
  Both manifests report no horizontal overflow for the assigned layouts, which
  agrees with the visual inspection. This is supplied fixture evidence, not a
  locally rerun test claim.
- Current cleanup removes the old preview/settings scrolling requirement at the
  fixture viewport. A settings Save is visible; payment-instructions text still
  clips inside its single-line control. The five findings remain applicable.
- The external viewed-evidence.json in the exclusive evidence directory records
  every original path, segment and manifest revision. No screenshot is in Git.

Source review covers all 31 desktop and all 31 mobile definitions, including
conditional branches. A selective comparison found no body financial-button or
field ID/label differences across the two authored variants; the six table nodes
are deliberately transformed into stacks in mobile data. Default screenshots do
not prove every alternate paid/credited/refunded branch. Those branches were
source-reviewed, not clicked through. No screenshot of the normal Contacts/CRM
pages was taken; the canonical comparison is their actual source at starting HEAD.
The H shell and C metadata revision differ from A and remain separately labelled.

This assignment exercised read-only source and screenshot review. No live
sign-in, selected-team transition, view-only interaction, keyboard/focus journey,
provider operation or financial flow was manually executed. The proposed main,
cancel and recovery checks above are implementation acceptance checks for the
coordinator. I did not install dependencies, compile, build, typecheck, run a
package test suite, start a database/API server or build/install a native app.
Report verification checked all assignment IDs appear exactly once in the page
matrix, every cited assigned screenshot exists, and the staged diff contains only
this report. Product UI checks remain with the implementing coordinator.
