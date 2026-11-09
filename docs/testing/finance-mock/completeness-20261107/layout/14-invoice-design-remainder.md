# Finance layout review 14 — invoice design and remainder

All 33 assigned pages were inspected at desktop 1280 and phone 390. The layouts
are readable, but compact line edits and approval steps should use Nessie's
shared dialogs. The renderer also bypasses shared field/action styling, drops
monetary alignment, and gives every invoice the generic currency icon.

This is a layout review, not functional acceptance. The coordinator owns fixes.
No product, generated data, API, database, provider, identity or native source was changed.

## Ownership and revisions

- Worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-6e6b773f`.
- Branch: `t3/invoice-design-review`.
- Base HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- Assigned product base: `edfd19611e5fc4f5a8ca204300c59ac8f636d802`.
- Finance source reviewed: `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`, read with
  `git show` from the coordinator repository. Mutable coordinator files were
  not treated as final product source.
- Authored `desktop.json`, `mobile.json`, manifest, presentation adapter,
  copy adapter, screen renderer, fields and node renderer were read for the
  exact 33-page assignment. Desktop and phone are separately authored layouts.
- Normal Nessie sources cited below were read in this worktree at base HEAD;
  the Finance sidebar icon map was also checked at `28ae7f9`.
- Host: Windows Maxis. Review method: source plus existing headless captures,
  viewed through `view_image` as labelled, unscaled desktop/phone pairs.

## Evidence and coverage

Evidence prefixes used in every page row:

| Prefix | Exact directory and filename rule | Revision and limits |
| --- | --- | --- |
| A | `D:\BuildArtifacts\nessie\finance-shared-help-20261107\after\<screenId>-<width>.png` | `27f06782de29deee515d89f23780045abce49250`; prior first-fold captures. Finance body parity with the assigned base was supplied by the coordinator. This does not establish identical final shell pixels. |
| B | `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\before\<screenId>-<width>-0.png` | Completed `results.json` records source revision `edfd19611e5fc4f5a8ca204300c59ac8f636d802` and capture-harness revision `4ecd9d758e0b87b871e4961e3c43192e6f866401`. Every assigned capture has exactly segment 0. |
| C | `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\after\<screenId>-<width>-<segment>.png` | Coordinator-declared copy-cleaned source `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`. All 33 desktop segment-0 images were individually viewed; all 33 phone captures were still unavailable at delivery. The sweep's partial manifest does not yet embed its revision metadata. |

The labelled contact sheets are outside Git at
`D:\BuildArtifacts\nessie\finance-completeness-20261107\layout-review\14-invoice-design-remainder\`:
`<screenId>-prior-pair.png` contains A desktop and phone;
`<screenId>-before-pair.png` contains B desktop and phone. Each source screenshot
is placed at its original resolution, with a label above it. All 66 sheets were
visually inspected, representing 132 distinct input screenshots and all 66
assigned page/width layouts twice. These pages are short; no assigned B record
has additional scroll segments. Source inspection also found no long body
hidden below these first folds. A further 33 C desktop screenshots were viewed
individually with `view_image`, bringing the distinct input count to **165**.

B/C captures contain a loading sidebar and omit the header Help doorway in their
fixture shell. A captures show the settled Finance sidebar and shared Help/chat
doorway. That difference is an evidence limitation, not a Finance regression.
The removed mock notice, reset links and mock-screen catalogue visible in A/B
are owned by the existing copy cleanup and are excluded from findings.

The C desktop images confirm removal of the mock notice, catalogue and reset
links. They still show the layout issues below. C phone pixels are not claimed
as verified; each missing page/width is recorded in its inventory row.

## Canonical Nessie patterns actually compared

| Decision | Current source evidence | Application and legitimate exception |
| --- | --- | --- |
| Page, toolbar, list, footer | `admin/src/pages/comms/CommsContactsPage.tsx:261`, `:266`, `:371`, `:408`; `admin/src/components/shared/ListToolbar.tsx:40`; `PageBody.tsx:30`, `:39`, `:51` | Contacts puts filters above rows in `PageBody` and paging in sibling `PageFooter`. No assigned page contains a paged record list; do not add a pager to its one invoice line. |
| Record tables and disclosure | `admin/src/components/shared/DataTable.tsx:98`, `:104`, `:130`, `:338`, `:346`, `:352`; `admin/src/pages/admin/SiteAgentsPage.tsx:87` | `align="right"` gives financial values tabular numerals; `stackBelowSm` provides shared phone records; an openable row gets its shared trailing action. The assigned line summaries are read-only snapshots with separate authored actions, so a chevron is not mandatory. Do not invent row navigation. |
| Paging visibility | `admin/src/components/shared/PaginationFooter.tsx:56`; `docs/standards/design-system.md:784` | One page at the normal size hides the pager. Where actual paging exists, it belongs outside the content scroller. Neither a PDF summary nor a three-field form needs paging. |
| Fields and error semantics | `admin/src/components/shared/FormField.tsx:61`, `:83`; `FormControls.tsx:55`, `:60`; `admin/src/pages/project/settings/ProjectGeneralSection.tsx:109` | Labels, help, error association and focus styling have one owner. The project page is a real multi-section editor; its page composition and shared fields are the precedent for larger forms. Its autosave behavior is not a reason to change authored invoice Save behavior. |
| A small item in a dialog | `admin/src/components/features/comms/crm-records/CreateCrmRecordDialog.tsx:60`, `:66`, `:69` | A bounded form uses `Dialog size="lg"` and the existing form body. The two retained-line editors here have only three inputs, unlike a whole invoice editor. |
| Larger editor stays a page | `admin/src/pages/admin/SiteAgentsPage.tsx:157`, `:191`, `:216` | The larger site-agent editor groups setup, instructions, installation and host identity in a route page, with shared form actions and a separate delete confirmation. Do not apply this review's dialog decision to complex invoice or receipt editors elsewhere. |
| Dialog and confirmation | `admin/src/components/shared/Dialog.tsx:46`, `:86`, `:154`, `:168`, `:227`; `ConfirmDialog.tsx:74`, `:77` | One portal, Back/Escape/focus owner, bounded viewport and optional fixed footer. A short final decision can use `ConfirmDialog`; a preview link plus summary and commit action fits `Dialog` with an action footer. Help must remain the shared dialog-aware global rail. |
| Action groups | `admin/src/components/shared/FormActions.tsx:9`, `:28`; `ConfirmDialog.tsx:92`, `:102` | Use shared action roles and a compact right-aligned commit group. Phone actions can stack when labels need room; retain 44px touch targets. |
| Header identity | `admin/src/pages/comms/CommsContactDetailPage.tsx:108`; `admin/src/pages/admin/SiteAgentsPage.tsx:222`; `admin/src/layouts/admin-shell/FinanceSidebarContent.tsx:11` | One `ScreenHeader` renders Back, the owning mark, title and actions. Invoices already has `fileSpreadsheet` in the sidebar. Native headers consume the same descriptor; do not create a second header or publisher. |

Read: `AGENTS.md`, `skills/ui-design/SKILL.md`, design-system standard and source
catalogue, navigation overview, overlays and relevant native-shell sections,
and `docs/testing/finance-mock.md`. Unslop was fetched from
`UnlikeOtherAI/nessie-skills/skills/unslop/SKILL.md` and applied to this report.
No delegation was used; this assignment explicitly prohibits it.

## Ranked findings

### L14-001 — Put the ten compact tasks in shared dialogs

**Priority:** first. **Affected:** both `invoice_*_edit`, both `invoice_*_issue`,
both `invoice_*_send`, both `invoice_*_payment` and both
`invoice_*_payment_review` rows in the inventory below (`*` is design/remainder).

**Current:** `FinanceMockScreen.tsx:87` always constructs a full route page.
Each line editor has three inputs and Save. Each issue/send step has one line,
a short summary and two actions. Payment and payment review have one paragraph
and one action. Their desktop bodies occupy a small top strip of a 1008px-wide
page, with full-width buttons, while separating a single compact decision from
the invoice being considered.

**Exact authored nodes:** design editor `input_3460`, `input_3461`, `input_3462`,
`paragraph_3463`, `button_3464`; remainder editor `input_3423`, `input_3424`,
`input_3425`, `paragraph_3426`, `button_3427`. Issue: `table_3432`,
`paragraph_3433`, `button_3434`, `button_3435`. Send: `table_3440`,
`paragraph_3441`, `paragraph_3442`, `button_3443`, `button_3444`. Payment:
`paragraph_3451`, `button_3452`; review: `paragraph_3453`, `button_3454`.
These IDs are screen-qualified; some intentionally repeat across variants.
Phone substitutes for the two tables are enumerated under L14-003.

**Visual evidence:** A/B for every affected row; particularly
`B/invoice_design_edit-1280-0.png`, `B/invoice_remainder_edit-390-0.png`,
`B/invoice_design_issue-1280-0.png`, `B/invoice_remainder_send-390-0.png`,
`B/invoice_design_payment_review-390-0.png` using the defined B directory.

**Smallest fix:** add a presentation classification for these exact existing
screen IDs. Reuse `Dialog` with shared fields/action groups for the line edits;
use a roomy `lg` dialog for issue/send so the summary and preview remain
readable. Use one shared dialog frame for the existing payment/review steps;
the final short confirmation can use `ConfirmDialog`. Keep authored targets,
sample outcomes and checkpoints. Closing goes through the authored Back
destination and shared overlay owner. Do not build another modal primitive,
erase the review step, or put a whole invoice editor in this small-item flow.
Canonical examples are the CRM dialog, `Dialog` and `ConfirmDialog` cited above.

**Verify after implementation:** enter from retained-line Edit, Review issue,
Review customer email and Record payment; inspect all fields/summary/preview,
then complete each existing sample path. On 390 with the keyboard open, reach
Save/Cancel and the last action without clipped content. Cancel, Escape, scrim,
Back and preview-return must restore the owning invoice and draft appropriately;
Help/chat must open above the modal with one focus owner. This is frontend-only;
no provider send, invoice posting or bank mutation is requested.

### L14-002 — Reuse shared field and action roles instead of full-width custom controls

**Priority:** second. **Affected:** all 33 pages' buttons, including the
conditional current-state buttons, and the six inputs in the two editor pages.

**Current/source:** `MockNodes.tsx:29` chooses a custom rounded button class and
uses `--tx`/`--main` for the primary role; `:36` renders it directly. The
unqualified grid in `:73` stretches every action across the content column.
`MockFields.tsx:11`, `:16`, `:25` render another field class/label/input path,
outside `FormField` and `FormControls`. Thus fields cannot inherit the shared
field context's described/invalid state, and buttons do not inherit the
canonical accent, role and pointer-density contract. The screenshots show the
wide pill stack clearly; the missing error association is a source finding,
not a screenshot claim about an exercised invalid submission.

**Exact nodes:** editor inputs and Save IDs under L14-001; `button_3430`–
`button_3435`, `button_3438`–`button_3439`, `button_3443`–`button_3444`,
`button_3447`–`button_3448`, `button_3450`, `button_3452`, `button_3454`,
`button_3456`, `button_3458`–`button_3459`, `button_3470`–`button_3472` where
present in the exact screen rows. Shared context buttons also use this renderer.

**Visual evidence:** A/B across the inventory; a clear example is
`B/invoice_design_only-1280-0.png` (three full-width actions), both editors,
and `B/invoice_remainder_sent-1280-0.png` (commit/preview stack).

**Smallest fix:** use `FormField` and `Input` for authored fields, retaining IDs,
values, callbacks, labels and Help references. Use `.admin-button` role classes
for actions; compose adjacent form/decision actions through `FormActions` or
the dialog footer. Keep the primary action visually distinct and rightmost on
wide layouts. A full-width phone action is legitimate when it helps touch use;
do not replace its 44px target with a small desktop control. Do not invent new
financial validation or calculations. If an authored validation state exists,
show it through the shared field error association.

**Verify:** compare the shared focus ring, primary/secondary roles and control
baselines in the same theme; tab through both editors; type, cancel/reopen and
save the existing sample values. Inspect authored errors if available, and
preserve SDK-visible native controls and stable IDs. No backend work is needed.

### L14-003 — Keep invoice-line records structured and align money to the right

**Priority:** third. **Affected:** design/remainder draft, issue, issued, send
and sent: ten pages, twenty layouts.

**Current/source:** `MockNodes.tsx:84` uses the shared table frame, correctly,
but `:86` drops all semantic alignment when mapping columns. Net/VAT/Total are
left-aligned in each desktop table. The phone data replaces each table with
four independent paragraphs, all using the paragraph style at `:41`; the
monetary values do not have a shared numeric edge or a distinct total.

**Exact nodes, desktop:** `table_3428` (draft), `table_3432` (issue),
`table_3436` (issued), `table_3440` (send), `table_3445` (sent), each in both
invoice families. Numeric columns are `c1`, `c2`, `c3`.
**Phone groups:** design draft `paragraph_21625`–`paragraph_21628`; issue
`paragraph_21644`–`paragraph_21647`; issued `paragraph_21663`–`paragraph_21666`;
send `paragraph_21682`–`paragraph_21685`; sent
`paragraph_21701`–`paragraph_21704`. Remainder draft
`paragraph_21432`–`paragraph_21435`; issue `paragraph_21451`–`paragraph_21454`;
issued `paragraph_21470`–`paragraph_21473`; send
`paragraph_21489`–`paragraph_21492`; sent `paragraph_21508`–`paragraph_21511`.

**Visual evidence:** A/B for all ten inventory rows; inspect
`B/invoice_design_draft-1280-0.png` beside
`B/invoice_design_draft-390-0.png` and the equivalent remainder pair.

**Smallest fix:** preserve the existing `DataTable` frame; supply explicit
right alignment for these monetary columns so the shared table applies
tabular numerals (`DataTable.tsx:338`). Project the known authored phone line
group through the same invoice-line presentation with `stackBelowSm`, or a
shared labelled value layout with a clear Total. Preserve both authored
amount variants. Use exact screen/node metadata, not a heuristic over arbitrary
user text. Keep one record boundary, no nested cards, no added pagination.
These rows have no authored row-open action, so disclosure is not required.

**Verify:** read Line/Net/VAT/Total in both widths for all ten states, confirm
£450/£90/£540 and £60/£0/£60 remain correctly associated, then use the existing
issue/send/payment/preview doorways. Narrow layouts must retain every value
without making the decision action depend on a sideways scroll. Back from the
preview must return to the same state. No computation or API change is requested.

### L14-004 — Give invoices the existing invoice mark

**Priority:** fourth. **Affected:** every page in this report, both widths.

**Current/source:** `FinanceMockScreen.tsx:90` gives every non-receipt screen
`credits`. Invoices already uses `fileSpreadsheet` in
`FinanceSidebarContent.tsx:11` at the reviewed source revision. The prior
settled-shell images visibly show the invoice destination and its detail
heading carrying different concepts.

**Exact rendered node:** the owning `ScreenHeader.leading` of all 33 screen IDs
below. The authored top-row icon is discarded with that row; this shared
header chooses the visible mark. Adding a second body icon would not correct
the owner.

**Visual evidence:** every A/B pair, e.g.
`A/invoice_design_issued-1280.png`, `A/invoice_remainder_edit-390.png`.

**Smallest fix:** share the owning Finance destination's icon mapping with the
header, so invoice detail, line edit, approval and preview retain the invoice
mark. Keep one `ScreenHeader`, its Help action and authored Back. A preview may
use the existing document/file identity if deliberately defined by the shared
viewer; it must not fall through to the unrelated currency default.

**Verify:** navigate Invoices → retained line → Edit → draft → preview and
return at both widths. Verify the same owning mark and single header Help
doorway, including overflow. Native code/build changes are unnecessary.

### L14-005 — Give the twelve file summaries readable document hierarchy

**Priority:** fifth, presentation polish after the shared renderer corrections.
**Affected:** all twelve `_pdf` pages in the inventory below.

**Current:** a filename title, optional existing Draft/Issued pill, one
dot-separated sentence and a dominant full-width Return button. Desktop
leaves almost the entire surface blank; on phone client/due date and the
total run together at the same weight. This is a summary, not visible PDF
content. Functional file delivery remains the benchmark auditors' concern.

**Exact nodes/source:** `paragraph_3449`, `button_3450` in all twelve screens;
existing badges `badge_3898`–`badge_3902` and `badge_3905`–`badge_3909` where
authored. Paragraph and button
rendering is `MockNodes.tsx:36`, `:41`; page ownership is
`FinanceMockScreen.tsx:87`. Evidence: all A/B PDF rows, especially both
`invoice_design_draft_pdf` and `invoice_remainder_sent_pdf` pairs.

**Smallest fix:** reuse one read-only invoice summary composition inside
`PageBody`: separate the already supplied customer/due metadata from line and
Net/VAT/Total, retain the existing status pill, and give the total clear weight.
Use a plain `Section`/labelled values rather than several nested panels. Keep
the authored return action, styled as secondary and sized for its content on
desktop. This calls for no generated PDF bytes, upload, new download action,
extra financial data, or paper decoration. A true document viewer is a
legitimate separate surface, not a paginated management table.

**Verify:** open each preview from its actual draft/issue/issued/send/sent
parent, inspect its amount and existing status, then return to that exact
parent. Check 390 wrapping and reachability; do not infer issued status for the
two generic preview routes that have no authored pill. Backend/file delivery
is outside this finding.

## Per-page disposition

Every A, B and C1280 entry below was visually viewed. `B s0` and `C s0` mean the
exact segment-0 filename rules above for this row's screen ID and width; no
available assigned B/C capture has segment 1 or later. `C390 missing` explicitly
means that row's copy-cleaned phone file/segments were not available or viewed.
The same ID selects the unscaled labelled A/B contact sheet. `002/004` means
L14-002 and L14-004, and similarly for other numbers.
Create/edit describes the recommended owning surface, not an implemented change.

| Screen ID / authored title | Desktop evidence | Phone evidence | Current verdict → owning shared pattern | Create/edit decision | Findings |
| --- | --- | --- | --- | --- | --- |
| `invoice_design_current` — INV-015 · current Design services state | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Two short state lines fit; keep simple `PageBody` and existing conditional doorways | Not applicable; record/state page | 002/004 |
| `invoice_design_draft` — INV-015 · Design services draft | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | One-line table frame passes; align money and share phone record presentation | Page; issue opens dialog | 002/003/004 |
| `invoice_design_draft_pdf` — INV-015.pdf · £540.00 | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Draft pill retained; flat summary → shared read-only summary `Section` | Not applicable; preview page | 002/004/005 |
| `invoice_design_edit` — Edit retained Design services | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Three aligned but bespoke fields → `FormField`/`Input` in shared `Dialog` | Dialog; bounded retained-line edit | 001/002/004 |
| `invoice_design_issue` — Issue Design services INV-015? | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | One line, approval and preview → roomy shared decision dialog | Dialog; issue confirmation | 001/002/003/004 |
| `invoice_design_issue_pdf` — INV-015.pdf · £540.00 | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Draft preview readable but flat → same read-only summary | Not applicable; preview page | 002/004/005 |
| `invoice_design_issued` — INV-015 · issued · £540.00 | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Keep sent/not-sent context; align one-line record and nearby actions | Page; send opens dialog | 002/003/004 |
| `invoice_design_issued_pdf` — INV-015.pdf · £540.00 | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Issued pill retained; shared read-only summary | Not applicable; preview page | 002/004/005 |
| `invoice_design_only` — INV-015 · Design services remains | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Summary fits; three wide actions → shared action group near retained line | Page; line edit opens dialog | 002/004 |
| `invoice_design_paid` — INV-015 · paid · £540.00 | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Short result/remaining amount fits; retain lean body, shared return styling | Not applicable; result page | 002/004 |
| `invoice_design_payment` — Payment · Design services INV-015 | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | One payment summary and next step → shared payment dialog | Dialog; payment review step | 001/002/004 |
| `invoice_design_payment_review` — Review £540.00 incoming entry | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Short consequence and commit → `ConfirmDialog` | Dialog; final local confirmation | 001/002/004 |
| `invoice_design_pdf` — INV-015.pdf · £540.00 | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Generic preview has no status pill; structured summary without invented status | Not applicable; preview page | 002/004/005 |
| `invoice_design_send` — Send Design services INV-015 | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | One line, recipient, attachment and approval fit roomy shared dialog | Dialog; reviewed-send decision | 001/002/003/004 |
| `invoice_design_send_pdf` — INV-015.pdf · £540.00 | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Issued pill plus flat sentence → shared summary, preserve send return | Not applicable; preview page | 002/004/005 |
| `invoice_design_sent` — INV-015 · sent · £540.00 | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | One-line record fits; align money, group record-payment and preview | Page; payment opens dialog | 002/003/004 |
| `invoice_design_sent_pdf` — INV-015.pdf · £540.00 | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Issued pill retained; shared summary with exact sent-parent return | Not applicable; preview page | 002/004/005 |
| `invoice_remainder_current` — INV-015 · current remaining-line state | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Two state lines fit; keep simple body and conditional doorways | Not applicable; record/state page | 002/004 |
| `invoice_remainder_draft` — INV-015 · remaining-line draft | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | One-line table frame passes; align £60/£0/£60 and phone labels | Page; issue opens dialog | 002/003/004 |
| `invoice_remainder_draft_pdf` — INV-015.pdf · £60.00 | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Draft pill retained; shared read-only summary | Not applicable; preview page | 002/004/005 |
| `invoice_remainder_edit` — INV-015 · edit Printed handbook | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Description/quantity/unit price fit; use shared fields and modal actions | Dialog; bounded line edit | 001/002/004 |
| `invoice_remainder_issue` — Issue remaining-line INV-015? | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | One line, approval and preview → roomy shared dialog | Dialog; issue confirmation | 001/002/003/004 |
| `invoice_remainder_issue_pdf` — INV-015.pdf · £60.00 | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Draft pill retained; shared summary, exact issue return | Not applicable; preview page | 002/004/005 |
| `invoice_remainder_issued` — INV-015 · issued · £60.00 | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Preserve sent/not-sent context; align record and group actions | Page; send opens dialog | 002/003/004 |
| `invoice_remainder_issued_pdf` — INV-015.pdf · £60.00 | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Issued pill retained; shared read-only summary | Not applicable; preview page | 002/004/005 |
| `invoice_remainder_paid` — INV-015 · paid · £60.00 | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Short result fits; keep lean body, shared return styling | Not applicable; result page | 002/004 |
| `invoice_remainder_payment` — Payment · remaining-line INV-015 | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Payment summary and next step → shared payment dialog | Dialog; payment review step | 001/002/004 |
| `invoice_remainder_payment_review` — Review £60.00 incoming entry | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Short consequence and commit → `ConfirmDialog` | Dialog; final local confirmation | 001/002/004 |
| `invoice_remainder_pdf` — INV-015.pdf · £60.00 | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Generic preview: no invented status; shared labelled summary | Not applicable; preview page | 002/004/005 |
| `invoice_remainder_send` — Send remaining-line INV-015 | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Line, recipient, attachment and approval fit roomy shared dialog | Dialog; reviewed-send decision | 001/002/003/004 |
| `invoice_remainder_send_pdf` — INV-015.pdf · £60.00 | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Issued pill retained; shared summary, exact send return | Not applicable; preview page | 002/004/005 |
| `invoice_remainder_sent` — INV-015 · sent · £60.00 | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | One-line record fits; align money, group payment and preview actions | Page; payment opens dialog | 002/003/004 |
| `invoice_remainder_sent_pdf` — INV-015.pdf · £60.00 | A1280; B1280 s0; C1280 s0 | A390; B390 s0; C390 missing | Issued pill retained; shared summary, exact sent-parent return | Not applicable; preview page | 002/004/005 |

## Preserve, no-change decisions and limits

No page is an unconditional no-change pass because L14-004 affects every
header. No body expansion is requested for `invoice_design_current`,
`invoice_remainder_current`, `invoice_design_paid` or `invoice_remainder_paid`:
their short state/result content is readable at both widths. Apply only the
shared control/identity corrections. Keep the compact retained-line summary
on `invoice_design_only`; it needs no new dashboard or metadata panels.

Verified visual passes across the assigned states: readable labels and values,
no visible page-wide horizontal clipping, consistent outer page gutters, no
nested card construction, reachable visible final actions, and useful existing
Draft/Issued preview distinctions. The existing desktop line table is already
the shared `DataTable`; fix its supplied semantics rather than replacing it.
Its one row justifies neither search nor pagination. Page footer placement is
a verified source standard, not a missing feature in these pages.

The same home and doorways remain: Invoices owns INV-015; retained-line Edit,
Review issue, Review customer email, Record payment and PDF actions are the
in-context entry points. Preserve the flat icon menu, authored Back routes,
selected-team/view-only state, superuser rollout and shared automatic
assistant/WebMCP. Imported English financial copy remains approved; newly
introduced Nessie controls must use the existing translations in all seven
languages. Do not restore notices, reset/catalogue controls or prototype-state
shortcuts.

The fresh-navigation current-state capture displays the common initial
`invoice_015_summary` rather than proving every post-action state. The design
capture's £540 retained-line text and initial Draft £600 summary are visible;
their state consistency belongs to the existing functional audit, not a request
to invent financial computation here. Conditional paid/issued buttons were
source-reviewed; alternate states were not clicked in this read-only review.

This review did not run a browser, install dependencies, start a server, run a
build/typecheck/test suite, access a database or exercise a financial API. The
user explicitly assigned source plus existing-image inspection. Proposed main
and recovery checks above remain implementation acceptance work. Keyboard,
focus, cancellation, SDK operations, live SSO and native chrome were not
functionally verified by screenshots.

## Delivery checkpoint

- Actual reviewed pages: **33/33**; layouts: **66/66**.
- Visually reviewed input screenshots: **165** (66 A, 66 B, 33 C desktop),
  through 66 labelled, original-resolution pair sheets and 33 individual images.
- B segments inspected: **66/66 available**, one per page/width; no additional
  assigned segments in the capture manifest.
- C segments inspected: **33/33 available**, all desktop1280 segment 0.
  **33 gaps:** every exact screen ID in the page inventory at phone390, segment
  0 and any subsequent segments not yet enumerated by the unfinished sweep.
  These files were absent, not merely skipped. No copy-cleaned phone or final
  keyboard/overlay behavior is claimed as verified.
- Report ownership: this file only, plus the optional read-only extractor in
  `admin/e2e/finance-mock/layout-review/14/review-inputs.cjs`.
- External outputs remain solely in the assigned group 14 evidence directory.
- No product changes, PR, merge or watch were made. The coordinator integrates
  this review and implements the shared fixes.
