# Finance code review 14 — retained invoice lines

All **33 assigned pages** were traced at target
`2b95de5b0118f879d9f94ef9ac20a95d52c14790`. Six functional groups remain:
line edits are ignored, draft deletion misses both variants, recorded payments
create no cash entry, several previews omit saved notes, sent invoices require
another send to reach payment after reopening, and route resolution permits
wrong variants and completed steps. These are frontend findings; none requires
a financial backend or provider.

| Implementation order | Finding | Severity | Existing finding relationship |
| --- | --- | --- | --- |
| 1 | C14-001 — Save checkpoints fields without updating the invoice line | P1 | New functional finding; L14-002 concerned control presentation only. |
| 2 | C14-003 — Create and allocate marks Paid without creating its cash entry | P1 | Invoice counterpart of 03-008; that report reproduced the supplier case only. |
| 3 | C14-006 — Routes bypass retained variant and terminal lifecycle | P1 | 03-002 remains broken for retained drafts; additional stale-route manifestations. |
| 4 | C14-002 — Delete confirms success but retains the variant draft | P1 | 03-005 is partly implemented, still broken for both assigned variants. |
| 5 | C14-005 — A reopened sent invoice has no payment doorway | P1 | New functional gap; keep separate from provider/lost-send finding 03-003. |
| 6 | C14-004 — Notes survive Save but disappear from most previews | P2 | 03-009 is partly fixed; preview continuity remains incomplete. |

P1 means an advertised local task fails or contradicts another ordinary
surface. It does not imply a real payment or financial loss in this fixture.
Repeated assertions below are manifestations of these six groups, not new
finding counts.

## Ownership and evidence

- Exact owned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-ec047f05`.
- Branch: `t3/finance-functional-code-review-3`.
- Starting HEAD/report base: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- Product source: **only** `2b95de5b0118f879d9f94ef9ac20a95d52c14790`, read
  with `git -C C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107 show <pin>:<path>`.
  The report checkout's newer main was never substituted for that source.
- RIO source: `UnlikeOtherAI/receiptsinorder.com@8ab43b823902270d9e891396360b607b0309c3e1`,
  read using `git show` in `C:\Users\ondre\Projects\receiptsinorder.com`.
- ezBookkeeping source: `mayswind/ezbookkeeping@ec335702d633074e8963a9a7e81123c910d73992`,
  read using `git --git-dir=<cache> show` in the supplied read-only bare cache.
- Environment: Maxis, Windows, Node `v24.19.0`. No install, build, package suite,
  typecheck, database, API, worker, browser/server, native or provider operation.
  No other agent transcript or state was read. No delegation or ChatterBox
  capability was used; no board tools were exposed.
- Owned executable evidence: `admin/e2e/finance-mock/code-round-2/14/probe.mjs`.
  It imports the exact pinned TypeScript reducers, projections, form setter,
  inventory and store with Node's native type stripping and VM modules. Every
  product read is `git show`, including JSON/defaults; dependencies are not
  borrowed. The only React substitute is a `useSyncExternalStore` read adapter
  returning `getSnapshot()`. Actual pinned team-context activation/reset code
  runs; React rendering, effects and user gestures do not.
- Final probe: **93 assertions; 57 passed, 36 failed**, six finding groups.
  Exit 1 is intentional while those expectations fail. `node --check` passed.
  Results and complete page/control inventory:
  `D:\BuildArtifacts\nessie\finance-completeness-20261107\code-round-2\14-invoice-design-remainder\results.json`.
  No helper remains running.

Read inputs include target AGENTS, Finance mock guide, delivery ledger, original
01/02/03/04 comparison reports, prior L14 layout report, original proposal and
journey audit, assigned desktop/phone data and YAML. Unslop was fetched from
`UnlikeOtherAI/nessie-skills/skills/unslop/SKILL.md` before writing. The delivery
ledger's 179 open entries and coordinator's focused passes are checkpoints,
not proof that these pages work.

**Static proof** below means traced source. **Executed probe** means actual
pinned non-UI code ran, with expected/observed values in `results.json`.
Neither is browser acceptance or upstream execution. No visual approval, live
SSO, autonomous assistant or native/provider behavior is claimed.

## Benchmark and authored mapping

| Key | Immutable implementation evidence | Applicable local behavior and limit |
| --- | --- | --- |
| B1 — edit/readback | [RIO create form state and submit:14–55][R-create]; [amount and notes controls:195–239][R-fields]; [invoice detail fields/lines:142–196][R-read]; [update consumes amounts/notes:346–379][R-update] | Editable values belong to the same invoice readback. RIO's frontend submit is explicitly a TODO/simulation and its detail has a null invoice/TODO saves ([17–64][R-todo]); no working upstream invoice GUI is asserted. The API is implementation evidence for data semantics, not a request to copy a backend. |
| B2 — lifecycle/recovery | [RIO mark-paid:409–437][R-paid]; [draft-only deletion:440–462][R-delete] | Payment lifecycle and draft removal are record decisions, not navigation labels. Local state must retain them and prevent a paid record from reopening as an editable draft. RIO has no verified equivalent of these authored design/handbook variants. |
| B3 — cash record | [EZ income/expense/transfer types:23–28][E-types]; [account/time/amount and client-session fields:164–179][E-model]; [save updates/invalidate related list/account/statistics state:1214–1265][E-save] | A promised new incoming movement must exist once in the local ledger; invoice allocation refers to that entry. EZ supplies ledger semantics, not an invoice/payment-allocation subsystem. Its server calls, durable storage and real accounts are deferred backend work. |
| B4 — notes | [RIO textarea:232–239][R-fields]; [read:188][R-read]; [update:377–379][R-update] | Invoice notes are separate from line descriptions and email messages. Local save/edit/preview continuity is in scope. |
| A — authored extension | [proposal financial integrity][A-proposal]; [journey audit, rounds 1–5][A-audit] | Preserve the retained line and its tax through draft/issue/PDF/send/payment; reopen the exact variant; return PDF to its originating lifecycle; avoid repeated completed actions; keep obligations separate from cash. These are Nessie-authored capabilities, not claimed upstream screens. |

The proposal's older RIO `6d946a…` reference was not used. There is no requirement
to copy an upstream login, CRM, subscription, catalogue, budget, export section,
supplier policy engine, tax filing or server persistence. A finite £540 or £60
review is valid when its controls reflect that finite choice. Free editable
financial inputs followed by a contradictory Save result are the C14-001 defect.

## Shared code path and invariants

The home is **Finance → Invoices**. In-context entry is New invoice → Add
invoice line → remove Printed handbook (`invoice_design_only`) or remove Design
services (`invoice_line_removed`) → retained-line editor/draft. The ordinary
Invoices row and existing Clients → Oak & Co row must reopen the same INV-015.

Both widths use the desktop financial body ([inventory:3–7][T-inventory]);
phone-specific contextual controls remain. Every assigned phone counterpart
was inspected: the same six editor fields are retained, and the other 31 pages
have no authored financial input/select/checkbox/textarea. The new notes field
is added to both editors by [FinanceRecordActions:16–29][T-actions]. Thus the
matrix covers both widths' functional code, not independent rendered approval.

An input goes through [MockFields:13–34][T-fields] →
`runtime.field` ([screen:107–115][T-screen-fields]) →
`setFinanceSearch` ([18–22][T-search]), which stores non-search values as
`fields[screen:id]`. Buttons call the same `runtime.act` as the page-tool
observer; [applyFinanceCommand:9–29][T-command] applies authored flags, then
receipt/ledger/business/report reducers, then destination resolution. In these
33 pages, only business invoice operations add relevant changes. Receipt,
ledger and report reducers contain no retained-line save/payment handler.

Readback goes through `projectFinanceRecords`, business projection,
`financePresentation`, field values and visibility bindings. Ordinary list
search/pagination also project records before filtering/combining them
([finance-search:27–69][T-list]); they cannot repair the missing invoice model.
`FinanceRecordRows` dispatches the row's real actions ([35–45][T-row]); there is
no hidden row-specific mutation. `FinancePage` re-resolves the requested route
on snapshot updates, but its [resolver:19–24][T-page] has only the incomplete
business mapping described in C14-006.

For **every matrix row**, selected-team change resets fields, saved fields,
notes, movements and lifecycle via [mock-store:12–30][T-store]. Executed probes
activated a different admitted team for each of the 33 pages and observed
empty fields/notes and default Draft status. This verifies state retirement,
not live entitlement. It does **not** retire a stale `_paid` route; C14-006
records that contradiction without claiming cross-team identity leakage.

All assigned pages retain shared route navigation and ordinary Help/global
assistant adaptation; prototype Help/chat controls are removed by
`financePresentation` and the shell owns assistance. No replacement assistant
or WebMCP dispatcher is proposed. Restricted authored menus have no invoice
doorway; these probes do not establish direct-route authorization, actor
permissions or live UOA policy. Existing superuser rollout is preserved.

Every row also has its contextual Switch team action, which navigates to the
authored `team_switch` without a financial mutation. Phone context adds Finance
menu; `FinanceMockScreen:69–74` sends it to the shared `/finance` root before
command reduction. The external inventory records both widths' exact context
IDs/actions for all 33 pages. These authored navigation examples do not change
UOA membership; actual selected-team retirement was probed separately above.

The twelve PDF routes are authored read-only summaries with a return action,
not uploaded/generated PDF blobs. No assigned page has a file picker or
Download action. `FinanceMockScreen:75–85` only invokes local source download
for `_download` destinations; none occurs here. Shared `AttachmentViewer`
retains team-context download ownership and clears attachments on retirement
([72–94,236][T-viewer]); `LocalAttachmentPreview:14–25` revokes its object URL.
Those mechanisms do not synthesize invoice bytes. No file-ownership failure or
missing real PDF generation is counted from this scope. No assigned page owns
pagination; the owning invoice list uses the shared footer.

## Per-page functional coverage matrix

Each page link is its **target-pinned authored YAML**; control numbers below
mean `button_<number>`. `Back` is the header's authored action, consumed by
`ScreenHeader` → the same command path. D means `invoice_design_…`; R means
`invoice_remainder_…`. `V` sets `invoice_015_view`, variant, status and summary;
`S` sets `invoice_015_sent=true`. A bare arrow is navigation with **no record
mutation**. All rows inherit the shared team reset/actor/file limits above.
Fields are explicitly listed where present; “none” includes no selects or
checkboxes. **Pass** is code support for the named finite behavior only.

| Page / comparison | Fields, actions and local mutation | Ordinary readback and recovery disposition |
| --- | --- | --- |
| [invoice_design_current][P01] — B2/A | None. 3470 visible when Paid reasserts `V=design_paid`; 3471 visible when Issued → D-issued. Back12906 → invoices. Bound summary reads saved state. | Pass for its own issued/paid variant. No Draft doorway on this route; wrong/stale variant routes remain unchecked (C14-006). |
| [invoice_design_draft][P02] — B1/B2/B4/A | None. 3430 → D-issue; 3431 → D-draft_pdf. Back12753 → design_only. Shared Delete opens confirmation; confirm sets `draft_deleted`. | Ordinary Invoices reopens D-draft. Lines remain fixed despite edits (C14-001); Delete leaves row/route (C14-002); note absent on detail (C14-004); Clients opens standard draft (C14-006). Keep draft cancels without a command. |
| [invoice_design_draft_pdf][P03] — B1/B4/A | None. 3450 and Back13788 → D-draft; no state change. | Pass: Draft pill, £450/£90/£540 finite summary and saved note. Return preserves draft flags. Edited line remains wrong (C14-001); stale draft still permitted (C14-006). |
| [invoice_design_edit][P04] — B1/B4/A | `input_3460` description, `3461` net, `3462` VAT; added `finance-invoice-notes`. 3464 sets `V=design_draft`, saves field checkpoint and note only. Back12719 → design_only; Discard restores this screen's saved keys. | Pass: values remain in editor and scoped Discard restores checkpoint. Fail: saved line/total unchanged, invalid amount accepted (C14-001); note incomplete downstream (C14-004). Back retains unsaved fields rather than implicitly discarding; explicit Discard is reachable. |
| [invoice_design_issue][P05] — B1/B2/A | None. 3434 sets `V=design_issued`; 3435 → D-issue_pdf. Back12770 → D-draft, no issue. | Pass: default issued £540 selection and ordinary list variant persist. C14-001 feeds wrong custom line. Revisited completed issue can downgrade Paid to Issued (C14-006). |
| [invoice_design_issue_pdf][P06] — B1/B4/A | None. 3450 and Back13805 → D-issue; no state change. | Pass: exact issue-review return and Draft-not-issued badge. No issue occurs on preview. Note missing (C14-004), custom line ignored (C14-001), completed-review guard missing (C14-006). |
| [invoice_design_issued][P07] — B2/A | None. 3438 → D-send; 3439 → D-issued_pdf. Back12787 → invoices. Sent/not-sent paragraph consumes `invoice_015_sent`. | Pass: Issued and sent flag persist. Fail: ordinary reopening after send offers another send and no payment (C14-005). No lifecycle guard for stale Paid route (C14-006). |
| [invoice_design_issued_pdf][P08] — B1/B4/A | None. 3450 and Back13822 → D-issued; no mutation. | Pass: issued £540 summary, saved note, exact originating route. Note coverage here alone does not close C14-004; amount edits remain C14-001. Stale lifecycle return is C14-006. |
| [invoice_design_only][P09] — B1/A | None. 3458 → D-edit; 3459 Restore handbook → invoice_lines; 3472 sets `V=design_draft` and checkpoints note path. Back12702 → invoice_lines. | Pass: finite remove/restore navigation; 3472 retains design variant. Restore/Back only display two-line editor and do not commit restored lines; its Save is the later commit. Revisited paid invoice can be made Draft here (C14-006). |
| [invoice_design_paid][P10] — B2/B3/A | None. 3456 and Back12889 → invoices; no mutation. | Pass: Invoices reopens D-paid with £0 outstanding and hides a payment action on this page. Fail: there is no created £540 movement (C14-003); stale history and team-reset route still display Paid (C14-006). |
| [invoice_design_payment][P11] — B3/A | None; fixed £540/Main account/5 November. 3452 → D-payment_review; Back12855 → D-issued, no cash mutation. | Pass: review/Back does not post cash. Completed route is still writable/reachable (C14-006); issued return requires send to recover payment doorway (C14-005). |
| [invoice_design_payment_review][P12] — B2/B3/A | None. 3454 sets `V=design_paid` only. Back12872 → D-payment, no posting. | Fail: promised one £540 cash entry/allocation does not exist (C14-003). Paid flags persist through list; review not retired after completion (C14-006). |
| [invoice_design_pdf][P13] — B1/B4/A | None. 3450 and Back12838 → D-issued. No authored status pill or download. | Pass: finite £540 summary and return. Generic summary is not inferred Draft/Issued from a missing badge. Saved note missing (C14-004), edited line missing (C14-001), stale lifecycle unguarded (C14-006). |
| [invoice_design_send][P14] — B2/A | None; recipient/attachment/amount are finite authored review. 3443 sets `S` → D-sent; 3444 → D-send_pdf. Back12804 → D-issued without setting S. | Pass: explicit approval sets local sent flag; Back does not. Reopened sent invoice leads back here to reach payment (C14-005); no completed-step guard (C14-006). No provider send claim. |
| [invoice_design_send_pdf][P15] — B1/B4/A | None. 3450 and Back13839 → D-send; no S or issue mutation. | Pass: issued £540 summary and exact approval return. Saved note missing (C14-004), custom line wrong (C14-001); stale approval return unguarded (C14-006). |
| [invoice_design_sent][P16] — B2/B3/A | None. 3447 → D-payment; 3448 → D-sent_pdf. Back12821 → D-issued; no new send. | Pass: within continuous flow payment is reachable and S retained. Fail: Back/list reopening loses this payment doorway (C14-005); old sent route remains after payment (C14-006). |
| [invoice_design_sent_pdf][P17] — B1/B4/A | None. 3450 and Back13856 → D-sent; no mutation. | Pass: exact sent-state return without resending. Saved note missing (C14-004), custom line wrong (C14-001); stale completed context unguarded (C14-006). |
| [invoice_remainder_current][P18] — B2/A | None. 3470 when Paid reasserts `V=remaining_paid`; 3471 when Issued → R-issued. Back12736 → invoices. Bound summary reads state. | Pass for matching issued/paid handbook variant. No Draft doorway on this route; mismatched/stale variant unchecked (C14-006). |
| [invoice_remainder_draft][P19] — B1/B2/B4/A | None. 3430 → R-issue; 3431 → R-draft_pdf. Back12549 → invoice_line_removed. Shared Delete confirms `draft_deleted`. | Pass: Invoices reopens R-draft. Custom line ignored (C14-001); Delete ineffective (C14-002); detail note missing (C14-004); Clients reopens two-line standard draft (C14-006). Keep draft mutates nothing. |
| [invoice_remainder_draft_pdf][P20] — B1/B4/A | None. 3450 and Back13703 → R-draft; no mutation. | Pass: Draft £60/£0/£60 summary, saved note, exact draft return. Custom quantity/price still ignored (C14-001); stale draft admitted (C14-006). |
| [invoice_remainder_edit][P21] — B1/B4/A | `input_3423` description, `3424` quantity, `3425` unit price; added notes. 3427 sets `V=remaining_draft`, saves checkpoint and note only. Back12532 → invoice_line_removed. Discard restores scoped keys. | Pass: editor field retention/Discard. Fail: quantity 2 × £70 still reads one £60 handbook; invalid input saves (C14-001). Saved notes only partly projected (C14-004). Back preserves unsaved fields until Discard. |
| [invoice_remainder_issue][P22] — B1/B2/A | None. 3434 sets `V=remaining_issued`; 3435 → R-issue_pdf. Back12566 → R-draft, no issue. | Pass: default £60 issue/list selection. Custom line ignored (C14-001). A revisited issue step can downgrade Paid to Issued (C14-006). |
| [invoice_remainder_issue_pdf][P23] — B1/B4/A | None. 3450 and Back13720 → R-issue; no mutation. | Pass: exact review return, Draft-not-issued badge and fixed £60 summary. Notes absent (C14-004), line edits absent (C14-001); stale completion guard absent (C14-006). |
| [invoice_remainder_issued][P24] — B2/A | None. 3438 → R-send; 3439 → R-issued_pdf. Back12583 → invoices. Sent/not-sent paragraph reads S. | Pass: issue/sent flags persist. Fail: sent ordinary reopening has no payment action and requires another approval (C14-005). Paid/stale routes not canonicalized (C14-006). |
| [invoice_remainder_issued_pdf][P25] — B1/B4/A | None. 3450 and Back13737 → R-issued; no mutation. | Pass: issued £60 summary, saved note and exact route. Custom line ignored (C14-001); other previews still omit notes (C14-004); stale lifecycle return unguarded (C14-006). |
| [invoice_remainder_paid][P26] — B2/B3/A | None. 3456 and Back12685 → invoices; no mutation. | Pass: paid-list reopening retains R-paid and £0 outstanding. Fail: no £60 cash movement (C14-003); stale history/team-reset route retains static Paid outcome (C14-006). |
| [invoice_remainder_payment][P27] — B3/A | None; fixed £60/Main account/5 November. 3452 → R-payment_review. Back12651 → R-issued without cash change. | Pass: preview/Back does not post. Fail: completed route not retired (C14-006); return to issued loses payment doorway unless send is repeated (C14-005). |
| [invoice_remainder_payment_review][P28] — B2/B3/A | None. 3454 sets `V=remaining_paid` only. Back12668 → R-payment, no posting. | Fail: confirmed new £60 movement and allocation are absent (C14-003). Paid flags persist, but completed review remains actionable (C14-006). |
| [invoice_remainder_pdf][P29] — B1/B4/A | None. 3450 and Back12634 → R-issued. No status pill/download. | Pass: finite £60 summary and exact return. Note absent (C14-004), custom line wrong (C14-001), stale lifecycle unguarded (C14-006). No real PDF bytes asserted. |
| [invoice_remainder_send][P30] — B2/A | None; finite accounts@oak.example/INV-015.pdf/£60 review. 3443 sets S → R-sent; 3444 → R-send_pdf. Back12600 → R-issued without S mutation. | Pass: explicit local approval, safe pre-approval Back. Reopening after send offers this again to regain payment (C14-005); no completed-step guard (C14-006). |
| [invoice_remainder_send_pdf][P31] — B1/B4/A | None. 3450 and Back13754 → R-send; no mutation. | Pass: exact send-approval return and issued £60 summary. Saved note missing (C14-004), line edits ignored (C14-001), stale approval admitted (C14-006). |
| [invoice_remainder_sent][P32] — B2/B3/A | None. 3447 → R-payment; 3448 → R-sent_pdf. Back12617 → R-issued; no resend on Back. | Pass: continuous-flow payment and S retained. Fail: normal Back/list reopening loses payment doorway (C14-005); route remains after payment (C14-006). |
| [invoice_remainder_sent_pdf][P33] — B1/B4/A | None. 3450 and Back13771 → R-sent; no mutation. | Pass: exact sent return without sending. Note missing (C14-004), custom line ignored (C14-001), stale completed context unguarded (C14-006). |

## Findings and smallest fixes

### C14-001 — P1 — Save does not consume either retained line's edited values

**Static proof and executed probe.** [Design editor:71–117][P04] supplies
`input_3460/3461/3462` and `button_3464`; [handbook editor:71–117][P21]
supplies `input_3423/3424/3425` and `button_3427`. Fields do reach the session.
The save reducer [business-record:40–46][T-save] copies them to `savedFields`
and saves notes, but never reads a line field. `FinanceRecords` has no invoice
line/amount record ([13–31][T-records]). Draft/issue/send tables and PDF
paragraphs retain authored constants. No other reducer consumes these IDs.

**Deterministic failure:** set design description to `Brand consultation`, net
`500.00`, VAT `100.00`; Save retained line → draft still shows Design services,
£450/£90/£540 rather than £500/£100/£600. Set handbook description `Booklets`,
quantity `2`, price `70.00`; Save → one Printed handbook £60 rather than £140.
Both invalid `NaN` saves also navigate to draft. Inputs are text and their IDs
are absent from the field-error map; there is no blocking validation path.
The editor reopens with the changed checkpoint, further contradicting its
unchanged financial readback.

**Smallest frontend fix:** retain one INV-015 local line model (description,
quantity/unit amount or explicit net/VAT), validate finite decimal values and
GBP minor units, and derive editor/defaults, draft, issue, all previews,
send review and payment amount from it. Preserve explicit zero VAT and the
other line's removal. Save commits; Discard restores the last committed line.
No tax-rate provider or general tax engine is needed for explicit net/VAT or
the authored zero-rated handbook.

**Impact:** both variants, invoice/Clients summaries, all 12 preview routes and
the later payment review. Selected-team reset must retire this model with the
existing session. B1/A establishes the expected semantics; this is not a text
similarity or visual finding. L14-002's primitive migration does not fix it.

### C14-003 — P1 — Create and allocate has no corresponding incoming movement

**Static proof and executed probe.** Both [payment reviews:71–101][P12]
([handbook][P28]) promise a new Main-account income dated 5 November.
`button_3454` only writes paid/view/variant/summary flags through the generic
command loop. [Business reducer:15–31][T-cash] creates movements for INV-013
and a supplier payment, not INV-015. Ledger reducers also have no 3454 handler.
[Movement projections:65–68,126–128][T-ledger] therefore have nothing to add.

**Deterministic failure:** complete either review at the pinned source. Status
becomes Paid and the paid list row is retained, but
`Object.keys(session.records.movements).length` is **0**, not 1. The ordinary
Transactions and Main account authored rows contain no conditional INV-015
payment either; source inspection confirms no £540/£60 entry. There is also no
retained payment/allocation identity to inspect or unlink. This is a missing
promised cash record, not a proven double posting.

**Smallest frontend fix:** create one stable locally keyed incoming movement
with date/account/currency/actual amount and a separate allocation referencing
INV-015. Make repeated confirmation return that same result. Project it through
the existing ledger row/detail and reciprocal invoice history. An existing
payment link must reuse its movement; issuing/sending alone must add none.

**Impact:** Transactions, Main account and allocation readback. The existing
income report is scoped to **1–4 November**, so a 5 November payment is not
expected to change that report. B3/A supplies the ledger/obligation separation.
This extends 03-008's mechanism to the two assigned invoice variants; it does
not reassert the supplier defect after the new supplier reducer.

### C14-006 — P1 — Route resolution admits the wrong variant and finished steps

**Static proof and executed probe.** [businessDestination:63–69][T-destination]
only handles the literal `invoice_draft` alias and only redirects it when the
status is not Draft. It ignores `invoice_015_view` while Draft and all assigned
variant routes. `FinancePage` uses this resolver on every snapshot; generic
commands have no lifecycle admission guard before applying authored flags.

**Ordinary failure:** create Design-only draft (£540) or handbook-only draft
(£60), open existing Clients → Oak & Co → INV-015. The projection updates its
summary ([business:78–81][T-client]), but the authored row remains
`section_2789 → invoice_draft`. Because the status is Draft, that route remains
the **standard two-line £600** draft. The probe resolves both cases to
`invoice_draft`, not their retained variant. Thus 03-002 is still broken for
drafts even though issued/paid aliases now use `invoice_015_current`.

**Recovery failures:** after payment, browser history/direct stable addresses
still resolve `_draft`, `_issue` and `_payment_review` to themselves. Re-running
`button_3434` changes Paid back to Issued; revisiting the retained-line review
can set Draft again. No issue/payment revision or completed-step gate prevents
it. After actual pinned team-context retirement, session status resets to
Draft, but `resolveFinanceDestination('invoice_design_paid', reset)` still
returns `invoice_design_paid` (same for handbook), whose paragraph_3455 says
Paid. This proves a stale route/result, not a leak of arbitrary previous-team
data or a live UOA authorization breach.

**Smallest frontend fix:** resolve every INV-015 detail alias through the same
record/variant/lifecycle mapping, including Draft and terminal states. Admit
edit/issue/payment commands only for their valid local status and current
context; stale completion should open the retained current result. After team
retirement, resolve the old invoice route against the reset team's current
fixture or its owning list. Keep legitimate draft/issue/send preview returns
at their exact parent while that step remains valid.

**Impact:** Clients and Invoices read the same line/lifecycle, Back/history,
direct links, notes, deletion from a stale draft and selected-team recovery.
Do not implement another navigation framework or identity authority. A/B2
establish the expected record decision. This is one route/lifecycle group;
the separate C14-005 concerns the wrong available action on a valid sent record.

### C14-002 — P1 — Confirming Delete leaves both retained drafts available

**Static proof and executed probe.** The shared draft doorway now exists
([FinanceRecordActions:17,31–39][T-actions]). Cancel/Keep draft only closes the
confirmation, which is correct. Confirm calls `finance-delete-draft-confirm`;
[business:33][T-delete] sets `draft_deleted=true`. However the list projection
only removes rows targeting `invoice_draft`/`invoice_015_current`
([76–77][T-hide]), and the destination guard only retires literal
`invoice_draft`. Design/handbook rows target their own draft routes.

**Deterministic failure:** review either retained draft; confirm Delete draft;
return to Invoices. The exact `invoice_design_draft` or
`invoice_remainder_draft` row remains even through the full local
projection/search/pagination pipeline. Resolving that route still returns the
deleted draft, with Review issue available. Retrying Delete merely sets the
same flag; it cannot remove the row. This is not a missing confirmation UI.

**Smallest frontend fix:** scope deletion to the INV-015 record, remove every
variant/list/Clients doorway and retire its edit/draft/preview/issue routes;
enforce Draft status before deletion. Keep unrelated invoices/cash/evidence.
Saving a deliberate new local draft may create/revive a fixture record, but
normal reopening must not silently resurrect a confirmed deletion.

**Impact:** both retained drafts, Clients, search results, previews and stale
issue links. 03-005's scoped Discard is fixed by code; its deletion requirement
remains broken here. B2's draft-only deletion is the benchmark semantic, not a
request for real database deletion.

### C14-005 — P1 — Normal sent-invoice reopening requires another send to reach payment

**Static proof and executed probe.** [Send:100–112][P14] sets only S and opens
D-sent; [handbook send][P30] does the same. The Invoices row retains
`design_issued`/`remaining_issued` and points to the corresponding `_issued`
page. That is valid as an issued lifecycle, but the [issued action:114–132][P07]
([handbook][P24]) always offers `button_3438 Review customer email`, never
payment. Only the `_sent` page's `button_3447` has Record payment. The sent
flag changes a paragraph, not this action. Both `_sent` header Back actions
also return to `_issued`.

**Deterministic failure:** issue → review email → Send reviewed message → Back
→ Invoices → reopen the same INV-015. It says sent, but has no Record payment.
To reach payment by its ordinary controls, approve Send reviewed message again.
The probe finds payment absent and review email present in both variants.
No real email is sent in this audit; the false repeat approval remains a
functional defect in the approved finite journey.

**Smallest frontend fix:** derive the issued record's available action from S:
retain the reviewed sent outcome and offer Record payment without another send.
Keep a deliberate resend a separately named/reviewed action if required;
ordinary Back/reopening must not force it. Do not add a provider or mailbox.

**Impact:** both valid sent variants, list/current/Clients reopening, payment
doorway and send-preview return. No upstream working email engine is claimed;
this follows A's retained sent decision. 03-003's uncertain-provider recovery
is a different path and is not reopened as a duplicate finding.

### C14-004 — P2 — Saved invoice notes are omitted from most previews

**Static proof and executed probe.** Added notes are a real field and
[Save:40–46][T-save] consumes them. However
[projectBusinessRecord:118–121][T-notes] whitelists only each variant's
`draft_pdf` and `issued_pdf`, plus standard invoice surfaces. It excludes the
assigned variant draft detail, generic `_pdf`, `_issue_pdf`, `_send_pdf` and
`_sent_pdf`. All render the same invoice, not a separate note-free document.

**Deterministic failure:** save `design note` or `remainder note` in its editor.
The record and draft/issued PDF summaries contain it. Open the issue-review
preview, send-approval preview or sent preview: the saved note disappears.
The probe verifies positive readback on the two included previews and absence
on all five excluded surfaces per variant. No new email-message input or
generated PDF is involved.

**Smallest frontend fix:** project the same saved invoice note into one shared
invoice detail/preview composition for every lifecycle, including draft/issue/
issued/send/sent/generic summaries. Keep unsaved edits separate until Save and
preserve Discard. Keep each note attached to its invoice.

**Impact:** ten excluded page surfaces and the content a person reviews before
issue/send. B4 is the invoice-owned metadata reference. 03-009 is partly fixed,
not absent everywhere and not complete. L14-005's document hierarchy work is
separate visual work.

## Prior finding disposition and verified support

| Prior ID | Target disposition within this assignment | Evidence / limit |
| --- | --- | --- |
| 03-002 | **Still broken in part.** Issued/paid standard alias now redirects through current view; retained Draft alias opens standard two-line invoice. | C14-006; exact alias probes for both draft variants. No global closure of INV-014 or every Clients state. |
| 03-005 | **Fixed-by-code in part; still broken deletion.** Scoped save/discard checkpoint and confirmation doorway exist. | Two positive Discard probes; C14-002 for ineffective deletion. Cancel callback is source-inspected, not a clicked dialog test. |
| 03-008 | **Invoice counterpart still broken; supplier outside this page assignment.** | C14-003. Target business reducer now adds supplier movement; no claim that original supplier failure persists. |
| 03-009 | **Fixed-by-code in part; still broken preview continuity.** | Notes control/save and draft/issued previews pass; C14-004 records excluded previews. |
| 03-001/003/004/006/007 | **Not reaccepted globally.** Target includes reducers/copy changes for several of these. | Their unrelated invoice/supplier/copy flows are outside the 33-page assignment. No duplicate findings added. |
| 01-*/02-* | **No global disposition from this ownership.** | Read as cross-record invariants; C14-003 keeps cash separate from invoice status and source evidence. |
| 04-004 | **Relevant search implementation present by code; full search acceptance unverified here.** | Shared list setter/projection/filter/paging read; deletion probe uses full list pipeline. It cannot correct C14-001/002. |
| L14-001 | **Still unimplemented by code, visually unverified.** | Assigned compact tasks remain route pages. Only newly added draft Delete uses shared ConfirmDialog. Kept as the existing layout finding, not a new code group. |
| L14-002 | **Shared primitive migration fixed-by-code; final visual acceptance unverified.** | MockFields uses FormField/Input/Select/Textarea; MockNodes uses shared button roles/FormActions. Financial validation remains C14-001. |
| L14-003 | **Table/body migration fixed-by-code; visual acceptance unverified.** | One desktop-derived responsive table; numeric alignment in MockNodes:98–105. No claim this fixes edited line semantics. |
| L14-004 | **Owning icon mapping fixed-by-code; visual acceptance unverified.** | finance-navigation:5–14 and screen header use invoice owner/fileSpreadsheet. |
| L14-005 | **Still a summary-only composition; visually unverified.** | Twelve preview paragraphs/return actions retained. No demand for real PDF generation. Functional note omissions are C14-004. |

Supported verified-by-code/probe capabilities are: all 33 IDs remain present;
both phone field sets survive canonical-body projection; finite line removal
and restore doorways remain; Save retains editor checkpoints and notes; scoped
Discard restores the saved numeric value; default issue and paid variants
survive ordinary Invoices reopening; explicit send sets S; merely previewing
or going Back does not send/create cash; draft/send/sent PDF return destinations
are exact; and actual team-context changes retire local fields/notes/lifecycle
for every assigned page. Invalid-data recovery, ordinary sent reopening,
cash readback and deleted/stale routes remain the findings above.

## Replay and limits

```powershell
node --experimental-vm-modules admin/e2e/finance-mock/code-round-2/14/probe.mjs
node --check admin/e2e/finance-mock/code-round-2/14/probe.mjs
git diff --check
```

The code probe intentionally returns nonzero for the 36 failed expectations.
It starts no service and needs no installed dependencies. Results name the
product revision separately from the report worktree's HEAD. Browser clicks,
focus, dialogs, Back integration, responsive pixels, shared assistant and page
tool execution need coordinator verification at its final integrated revision.
The reported earlier typecheck, 21 unit cases, 30 presentations and 12 smoke
flows were not rerun or promoted into acceptance of these six defects.

Only this report and its owned probe were changed. Product code, shared docs,
generated data, coordinator checkout, upstreams, identity authority and native
inputs were left untouched. No PR, merge or watch is part of this assignment.

[R-create]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/CreateInvoicePage.tsx#L14-L55
[R-fields]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/CreateInvoicePage.tsx#L195-L239
[R-todo]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/InvoiceDetailPage.tsx#L17-L64
[R-read]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L142-L196
[R-update]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L346-L379
[R-paid]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L409-L437
[R-delete]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L440-L462
[E-types]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/models/transaction.go#L23-L28
[E-model]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/models/transaction.go#L164-L179
[E-save]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/stores/transaction.ts#L1214-L1265
[A-proposal]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/README.md#L38-L47
[A-audit]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/journey-audit.md#L40-L68
[T-inventory]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-inventory.ts#L3-L7
[T-actions]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceRecordActions.tsx#L16-L44
[T-fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/MockFields.tsx#L13-L34
[T-screen-fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceMockScreen.tsx#L107-L115
[T-search]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-search.ts#L18-L22
[T-command]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-transition.ts#L9-L29
[T-list]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-search.ts#L27-L69
[T-row]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceRecordRows.tsx#L35-L45
[T-page]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/pages/FinancePage.tsx#L19-L24
[T-store]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-store.ts#L12-L30
[T-viewer]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/shared/AttachmentViewer.tsx#L72-L94
[T-save]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/business-record.ts#L40-L46
[T-records]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-records.ts#L13-L31
[T-cash]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/business-record.ts#L15-L31
[T-ledger]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/ledger-record.ts#L65-L128
[T-destination]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/business-record.ts#L63-L69
[T-client]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/business-record.ts#L78-L81
[T-delete]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/business-record.ts#L33
[T-hide]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/business-record.ts#L76-L77
[T-notes]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/business-record.ts#L118-L121
[P01]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_design_current.yaml#L71-L124
[P02]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_design_draft.yaml#L71-L111
[P03]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_design_draft_pdf.yaml#L71-L90
[P04]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_design_edit.yaml#L71-L117
[P05]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_design_issue.yaml#L71-L127
[P06]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_design_issue_pdf.yaml#L71-L90
[P07]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_design_issued.yaml#L71-L132
[P08]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_design_issued_pdf.yaml#L71-L90
[P09]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_design_only.yaml#L71-L119
[P10]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_design_paid.yaml#L71-L85
[P11]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_design_payment.yaml#L71-L85
[P12]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_design_payment_review.yaml#L71-L101
[P13]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_design_pdf.yaml#L71-L85
[P14]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_design_send.yaml#L71-L121
[P15]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_design_send_pdf.yaml#L71-L90
[P16]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_design_sent.yaml#L71-L111
[P17]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_design_sent_pdf.yaml#L71-L90
[P18]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_remainder_current.yaml#L71-L124
[P19]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_remainder_draft.yaml#L71-L111
[P20]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_remainder_draft_pdf.yaml#L71-L90
[P21]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_remainder_edit.yaml#L71-L117
[P22]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_remainder_issue.yaml#L71-L127
[P23]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_remainder_issue_pdf.yaml#L71-L90
[P24]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_remainder_issued.yaml#L71-L132
[P25]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_remainder_issued_pdf.yaml#L71-L90
[P26]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_remainder_paid.yaml#L71-L85
[P27]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_remainder_payment.yaml#L71-L85
[P28]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_remainder_payment_review.yaml#L71-L101
[P29]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_remainder_pdf.yaml#L71-L85
[P30]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_remainder_send.yaml#L71-L121
[P31]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_remainder_send_pdf.yaml#L71-L90
[P32]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_remainder_sent.yaml#L71-L111
[P33]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_remainder_sent_pdf.yaml#L71-L90
