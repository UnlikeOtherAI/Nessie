# Finance functional code review 03 — receipt currency and lines

Nine functional finding groups remain at `2b95de5b0118f879d9f94ef9ac20a95d52c14790`: six P1 and three P2. Currency edits can produce a different Ready amount, precision recovery does not repair the pending value, six currency states lack a product doorway, and receipt-line edits do not produce coherent totals. New-line creation now retains its four inputs; that closes the narrow missing-line assertion in 01-007 by code, without completing the line workflow.

| Fix order | ID | Severity | Functional gap |
| --- | --- | --- | --- |
| 1 | C03-001 | P1 | Currency review commits a different amount/category/identity. |
| 2 | C03-002 | P1 | Invalid currency amounts become Ready; correction does not repair the draft. |
| 3 | C03-006 | P1 | Added lines do not enter totals or Ready eligibility. |
| 4 | C03-007 | P1 | KWD line readback becomes rounded GBP. |
| 5 | C03-005 | P1 | Existing Paper line edits are never saved. |
| 6 | C03-004 | P1 | Six currency states have no product doorway. |
| 7 | C03-003 | P2 | Completed reviews reopen as Needs review. |
| 8 | C03-008 | P2 | New-line validation accepts nonfinite/excess-precision values. |
| 9 | C03-009 | P2 | Saved additions have no correction/removal path. |

## Ownership and evidence boundary

- Owned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-34e46464`.
- Owned branch: `t3/finance-code-functional-audit`; starting HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- Exact product target: `UnlikeOtherAI/Nessie@2b95de5b0118f879d9f94ef9ac20a95d52c14790`, on the coordinator's `fix/finance-completeness-20261107` branch. Every product read used `git -C C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107 show <target>:<path>`. The newer report-worktree base was never substituted for the target.
- Original references: RIO `UnlikeOtherAI/receiptsinorder.com@8ab43b823902270d9e891396360b607b0309c3e1`, read from `C:\Users\ondre\Projects\receiptsinorder.com`; ezBookkeeping `mayswind/ezbookkeeping@ec335702d633074e8963a9a7e81123c910d73992`, read from the coordinator's `.artifacts\benchmarks\ezbookkeeping.git` bare cache. Both were read-only. The older RIO proposal pin was not used.
- Inputs read: target AGENTS, [Finance mock contract][contract], [delivery ledger][delivery], original [01 receipts][prior01], [02 ledger][prior02], [03 business][prior03], [04 reports/agent][prior04], [prior layout 03][prior-layout], [proposal][proposal] and [journey audit][journey]. Unslop was fetched from `UnlikeOtherAI/nessie-skills/skills/unslop/SKILL.md` through `gh api` before report composition.
- Host: Windows Maxis, Node `v24.19.0`. No dependencies, server, browser, screenshot sweep, package test, typecheck, database, API, worker, native build, upstream app, SSO session or provider was run. No ChatterBox tools were available. No helper remains running.
- Only this report and `admin/e2e/finance-mock/code-round-2/03/probe.mjs` are owned deliverables. No product source, generated inventory, other reports or shared docs were edited. No subdelegation, PR, merge or watch.

Evidence labels: **static proof** means immutable source inspection; **executed probe** means the target's unchanged pure TypeScript functions ran from Git objects; **unverified** means no browser/host claim. The probe uses Node's type stripping and VM modules, with no borrowed dependencies. It runs the real transition/reducer/projection/search/presentation code. Only React's hook boundary and the team-context reader are stubs for the store-retirement check. It does not simulate React rendering or a real selected-team switch.

External evidence: `D:\BuildArtifacts\nessie\finance-completeness-20261107\code-round-2\03-receipt-currency-lines\results.json` and `run.log`. The final run records **36 expectations: 14 pass, 22 fail**, grouped below; repeated manifestations are not separate findings. `results.json` records target revision, report-worktree base, host, Node version, all ten page inventories and SHA-256 hashes of the 19 immutable source objects loaded. Exit zero means observation collection completed; inspect `passed`, not the process exit, for behavior. One initial harness attempt lacked VM `TextDecoder`; it failed before collection and was corrected without changing target code.

## Benchmark mapping and scope

| Supported capability | Implementation evidence at the original pins | Approved Finance mapping and limits |
| --- | --- | --- |
| Receipt field correction and consistent readback | [RIO `ReceiptReviewPage.tsx:283–311`][rio-patch] updates the form and matching detail/list caches; [314–389][rio-save] builds the field patch, saves, rolls back on error and separately changes Ready status. | Review/source/amount/category/Ready are document work. A local saved amount and status must agree across entry points. RIO's PATCH endpoint is evidence of semantics, not a backend requirement for Nessie. |
| Zero, unknown and arithmetic | [RIO `ReceiptReviewPage.tsx:184–279`][rio-calculate] distinguishes blank from finite zero and computes missing components. Its formatter uses `toFixed(2)` at 193–197. | Nessie's explicit [money contract][proposal-money] and authored JPY/KWD examples govern its stricter precision requirement. Do not copy RIO's two-place formatter into KWD. A full automatic VAT engine is not required; honest local totals or an explicit unresolved/mismatch state are. |
| Currency identity and precision | [ez currency definitions:539–545][ez-jpy], [595–601][ez-kwd] declare JPY fraction 0 and KWD fraction 3; [currency helper:4–10][ez-fraction] reads that metadata. [AmountInput:138–156][ez-validation] rejects nonfinite values; [294–315][ez-format] formats with the selected currency. | Preserve original amount/currency and reject unsupported minor units locally. Important upstream limit: [ez numeral constants:3–5][ez-numeral] cap stored amount precision at two places; its metadata alone does not prove end-to-end three-place KWD entry. The authored Nessie KWD journey is the authority for three places. |
| FX versus document completion | [ez transaction editor:220–243][ez-fx] derives conversion from actual account currency/rates and omits it when rates are missing. | Eurotrain can become Ready in EUR while reporting conversion remains unresolved. The 1 November receipt and the 2 November Euro cloud report transaction are different records. Saving the latter's dated rate is not proof the former has a rate. |
| Save/retry and explicit draft policy | [ez EditDialog:893–937][ez-save] submits the current model and handles its result; [store:1246–1267][ez-readback] refreshes affected projections. [Cancel:1110–1146][ez-cancel] has an explicit draft-retention policy. | Use one local record and a scoped draft/checkpoint. No request to copy upstream settings or API persistence. A retained draft is not automatically a defect, but there must be a usable way to abandon/correct line work. |
| Receipt lines | RIO's [implemented invoice read endpoint:150–196][rio-lines] retains source pages and line items. Neither benchmark is claimed to have this exact receipt-line editor. | [Add line][a-line-new] and [Line items][a-lines] are authored Nessie capabilities. Their explicit rule is that document total matches lines before Ready. Do not waive contradictory free-input results because the renderer is named Mock. |

Older reports documented fixed sample outcomes and excluded arbitrary calculations. This round explicitly requires useful frontend effects for supported editable inputs. The findings below concern those accepted inputs, existing authored outcomes and local recovery. They require no financial API, OCR, bank posting, tax filing, provider request, new identity/CRM/settings surface or durable server state.

## Common execution path

[FinanceMockScreen.tsx:61–65][runtime] projects the selected canonical screen, then applies list projection. Its [107–115 field callback][runtime-field] namespaces each edit by screen through [setFinanceSearch:18–22][search]. [MockFields:13–34][fields] displays the retained string and passes changes through that callback. These are real edits, but retaining a form string is not saving a financial record.

[applyFinanceCommand:9–29][transition] first applies authored state/navigation and form effects, then receipt/ledger/business/report reducers. [receipt-record.ts:5–10,18–59][receipt] maps receipt fields only for OfficeLab `receipt_review` and `receipt_edit_ready`; the special-currency forms and existing line editor have no field-consuming reducer. [Projection:74–109][receipt-project] only appends new lines as paragraphs. The other reducers/projections were inspected: none supplies the missing currency/line behavior. [FinanceRecordActions:16–44][extra-actions] adds invoice/payment actions only; it supplies no hidden receipt-line recovery.

All ten original desktop and phone records were inspected. Their sixteen editable field/select IDs are identical in both authored variants; there are no checkboxes in this ownership area. [financeInventory:3–7][inventory] actually uses the desktop financial body for phones and retains phone context. The executed inventory probe confirms this for each of the ten pages; it is not a responsive/rendering approval.

## Per-page functional coverage

“Retained field” below means only `session.fields[screen:id]`. Every row includes its own fields and actions; none is representative sampling. Authored references point to the exact target YAML and named nodes. Common Help/context behavior follows the next section.

| Page and authored reference | Field/action consumption and local mutation | Ordinary readback and recovery verdict | Related findings |
| --- | --- | --- | --- |
| `kwd_precision_error` — [YAML:71–92][a-kwd-error]; phone `m_kwd_precision_error` `input_3498` at 70 | `input_3498` is editable but only retained. `button_3499` (“Use original 12.345 KWD”) navigates to `receipt_kwd`; it neither commits that original nor replaces an already dirty `receipt_kwd:input_2004`. | **Broken, executed probe:** pending `12.3456` survives the Use original action. With a clean destination the default `12.345` appears, which can falsely look repaired. Header `button_11403` returns to Receipts without mutation; no separate Cancel. Error is attached unconditionally by ID, even after valid edits. No ordinary incoming product edge. | C03-002, C03-004; L03-001 association fixed by code, dynamic recovery still broken. |
| `receipt_fx` — [YAML:71–128][a-fx]; phone fields at 72/78 | `input_1992` amount and `select_1993` category retain strings. Category initially offers Travel; [report projection:73–76][report] adds active local categories, so a newly created Rail category is genuinely selectable. `button_1995` sets `euro_ready=true` and navigates; neither field is consumed. `button_1996` opens Exchange rates without posting or changing the document. | **Partly working:** default Ready status reaches ordinary Receipts/Ready queue and leaves Review queue. **Broken probe:** `72.34`/Rail becomes the fixed €49.00/Travel result; invalid text also becomes Ready. Header `button_6001` returns to Review queue, retaining the draft. Exchange-rate navigation preserves the draft but returns through its own authored report flow; it does not save this receipt. | C03-001, C03-002, C03-003; extends 01-003, separate from 04-002's Euro cloud rate. |
| `receipt_fx_ready` — [YAML:71–92][a-fx-ready] | No editable fields. Badge `badge_1998`, amount/category/link paragraph `paragraph_1999` are fixed. `button_2001` and header `button_9199` go to Receipts. | **Status works on main list; values broken:** both return actions preserve `euro_ready`. The real Ready row opens this result, but neither the result nor list consumes corrected amount/category. Suppliers → Eurotrain → ET-432 still opens Needs review. No new cash movement is created. | C03-001, C03-003. |
| `receipt_jpy` — [YAML:71–109][a-jpy]; phone fields at 68/74 | Supplier `input_2013` and total `input_2014` only retain strings. `button_2016` only navigates to `receipt_jpy_ready`; it saves no receipt fields or status and validates nothing. | **Broken probe:** corrected supplier/1500 reads as Tokyo Stationery/1200 on Ready. `1200.50` also reaches Ready instead of correction. Header `button_9274` returns to Receipts; ordinary list has no Tokyo row. The removed reviewer Invalid precision action is not a replacement entry point. | C03-001–004. |
| `receipt_jpy_ready` — [YAML:71–88][a-jpy-ready] | No fields. `paragraph_2020` fixes 1200 JPY; `button_2021` goes to Receipts. Header `button_9301` goes back to `receipt_jpy`. | **Broken probe/static:** header Back immediately shows Needs review and permits Mark ready again, even on the unchanged default journey. Receipt list has no retained Tokyo record. No posting/link is invented, which is correct. | C03-001, C03-003, C03-004. |
| `receipt_kwd` — [YAML:71–109][a-kwd]; phone fields at 68/74 | Supplier `input_2003` and total `input_2004` only retain strings. `button_2006` only navigates to `receipt_kwd_ready`. | **Broken probe:** corrected supplier/13.456 reads as Kuwait Supplies/12.345. Four-place `12.3456` reaches Ready; the error route is not selected by validation. Header `button_9223` returns to Receipts. No ordinary Kuwait row/entry exists. | C03-001–004. |
| `receipt_kwd_ready` — [YAML:71–88][a-kwd-ready] | No fields. Fixed `paragraph_2010` preserves three places only for its authored 12.345 fixture. `button_2011` returns to Receipts; header `button_9250` returns to review. | **Broken probe/static:** header Back reopens Needs review and repeated Mark ready; no retained completed state or list row. Static three-place copy is not evidence that the edited three-place amount survived. | C03-001, C03-003, C03-004. |
| `receipt_line_new` — [YAML:71–134][a-line-new]; phone controls at 63/75/81/87 | Save `button_342` consumes description `input_336`, quantity `input_337` (default 1), price `input_338`, and tax treatment `select_340` (default Standard VAT). It appends `{description,quantity,price,tax}` and clears this draft. All five offered tax treatments are retained verbatim. Cancel `button_343` and Back `button_5500` only navigate to `receipt_lines`. | **Working probes:** added line appears; blank price, negative price and NaN are rejected with draft retained; zero price is accepted; repeated consumed Save adds no duplicate. **Broken:** Infinity and excess GBP precision are accepted; tax choices affect only the appended label; totals/Ready ignore the new line. Cancel adds nothing but silently retains its draft. Saved appended line has no edit/remove doorway. | C03-006–009; 01-007 narrow missing-row assertion fixed by code. |
| `receipt_lines` — [YAML:71–166][a-lines]; phone fields at 91/97/109/115 | Paper quantity `input_324`, price `input_325`, net `input_327`, tax rate `input_328` retain strings. Save `button_332` only navigates to `receipt_review`; it writes no line record/checkpoint or totals. Add `button_333` opens the new-line form. Compare `button_334` opens `receipt_source`. `tab_bar_323` opens Details/Line items/History through the shared runtime navigator. | **Broken probe:** 3 × 25.00, net 75.00, 0% still has fixed £100 + £20 = £120, even after Save/reopen. Edits and appended lines survive same-team navigation as different data structures, with no coherent summary. Details/History/source return through the authored receipt state, not a dedicated line-return state; the retained line strings are not discarded. KWD receipt lines render as GBP. No line pager or extra confirmation exists. | C03-005–009; functional follow-ons to 01-007 / L03-004. |
| `receipt_precision_error` — [YAML:71–92][a-jpy-error]; phone `input_2445` at 70 | `input_2445` only retains its string. `button_2446` (“Correct JPY amount”) only navigates to `receipt_jpy`; it does not transfer the corrected input. | **Broken probe:** typing valid 1501 then correcting opens default 1200; a dirty prior JPY review value would win instead. Header `button_9325` returns to Receipts without claiming completion. The field error never reevaluates. No ordinary incoming product edge or invalid-amount dispatch exists. | C03-002, C03-004; L03-001 association fixed by code. |

### Context, team, access and related adapters

Every row has an authored Switch team button. Exact desktop / phone Switch team / phone Finance-menu IDs, in page-matrix order:

| Page | Desktop | Phone |
| --- | --- | --- |
| `kwd_precision_error` | `button_11421` | `button_20351`, `button_20352` |
| `receipt_fx` | `button_6019` | `button_15269`, `button_15270` |
| `receipt_fx_ready` | `button_9217` | `button_18367`, `button_18368` |
| `receipt_jpy` | `button_9295` | `button_18436`, `button_18437` |
| `receipt_jpy_ready` | `button_9319` | `button_18457`, `button_18458` |
| `receipt_kwd` | `button_9244` | `button_18391`, `button_18392` |
| `receipt_kwd_ready` | `button_9268` | `button_18412`, `button_18413` |
| `receipt_line_new` | `button_5518` | `button_14811`, `button_14812` |
| `receipt_lines` | `button_5494` | `button_14790`, `button_14791` |
| `receipt_precision_error` | `button_9343` | `button_18478`, `button_18479` |

These actions navigate to the fictional team scenario; phone menu controls are intercepted at [runtime:69–74][runtime] and open the shared `/finance` root. They do not mutate UOA or the admitted team. A real team-context generation change is a separate boundary: [mock-store:12–27][store] replaces fields, checkpoints, records and authored state and increments epoch. The **executed, boundary-stubbed** retirement probe proves lines/drafts disappear for A → B → A; [team-content-context:30–48][team] supplies the actual retirement mechanism in the app. No live selected-team/SSO claim is made.

The renderer retains shared `useOpenRoute`/ScreenHeader Back, Help layout and ordinary SDK-observed controls; no page-specific privileged dispatcher or new actor/identity operation exists. These ten Studio pages contain no explicit read-only variant or actor selection. The [superuser rollout definition][rollout] and its [authenticated navigation consumer][rollout-consumer] were inspected; no live-account access test ran. Restricted-scenario deep-link enforcement is **unverified here**, not waived or declared broken. No finding requests a read-only escape or a restored reviewer selector.

Source comparison from `receipt_lines` reaches the existing original route. [Runtime:75–84][runtime] handles its authored download by local SVG blob, shared attachment viewer and contextual download; [AttachmentViewer:89–99][viewer-download] uses the captured content context, and [231–249][viewer-retire] clears on team retirement. [LocalAttachmentPreview:14–25][local-preview] revokes its object URL. This is relevant static adapter coverage, not a new claim of a downloaded file or arbitrary uploaded-byte ownership. The ten owned pages have no file picker or direct download field. No separate attachment defect is counted.

No assigned detail/form is a paged collection: [finance-search:6–15,27–31][search] gives these IDs no pagination; [runtime:154–163][runtime] mounts the shared footer only for a list result. No pager is missing from receipt lines.

## Ranked findings

P1 means a supported task is unreachable or its financial result contradicts accepted input/state. P2 means incomplete lifecycle/recovery or narrower validation. This is frontend severity; no actual monetary loss or production posting is alleged. Every fix below stays in the selected team's local session and requires ordinary desktop/phone flow verification by the coordinator.

### C03-001 — P1 — Currency review ignores accepted supplier, amount and category edits

**Target:** [receipt-record.ts:5–10,18–31][receipt]; [projection:74–109][receipt-project]; [finance-transition.ts:12–28][transition]. Authored nodes: FX `input_1992`, `select_1993`, `button_1995`, `paragraph_1999`; JPY `input_2013/2014`, `button_2016`, `paragraph_2020`; KWD `input_2003/2004`, `button_2006`, `paragraph_2010`, in their linked YAML above.

**Expected/actual path:** the shared field callback accepts a review value, but none of these three screen IDs appears in the receipt field map. FX commits only its boolean; JPY/KWD commit nothing. Their Ready paragraphs and headings are never projected from these fields. The input remains in its editor namespace, so navigating back can deceptively show an edit that the reviewed result never used.

**Executed examples:** EUR 72.34 and an actually selectable locally created Rail category produce “€49.00 EUR · Travel”; JPY 1500 plus Corrected supplier produces Tokyo Stationery/1200; KWD 13.456 plus Corrected supplier produces Kuwait Supplies/12.345. Probe IDs: `receipt_fx-save`, `receipt_jpy-save/supplier`, `receipt_kwd-save/supplier`, with `fx-category-option` proving the Rail option is supported.

**Smallest fix:** retain a local receipt record per authored document, map the supported controls to it, and project its saved fields into Ready/list/supplier readback. A deliberately fixed original-confirmation action can remain fixed, but editable review controls must not silently commit a different value. Keep receipt status independent of cash/link/reconciliation. **Impact:** receipt list, review/Ready queues, supplier document rows and subsequent reopening; the original EUR/KWD/JPY amounts must not be copied into a second cash record. **Prior mapping:** extends 01-003's cross-surface correction family; that report's specific two OfficeLab editors now share a record, so this is not a claim its exact original reproduction remains broken. **Classification:** executed frontend data-consumption defect; no backend requirement.

### C03-002 — P1 — Precision validation and correction do not govern Ready

**Target:** [MockFields.tsx:13–34][fields] attaches errors by fixed node ID, not current value; [receipt reducer:18–59][receipt] has no currency/precision correction branch; [transition:12–28][transition] accepts the Ready navigation. Authored nodes: `input_2014/button_2016`, `input_2004/button_2006`, `input_2445/button_2446`, `input_3498/button_3499` and their alerts.

**Executed paths:** JPY `1200.50` → Mark ready → `receipt_jpy_ready`; KWD `12.3456` → Mark ready → `receipt_kwd_ready`; EUR `not a number` → Ready with `euro_ready=true`. On the JPY correction screen, enter valid `1501` → Correct JPY amount → review shows `1200`. Seed pending KWD review `12.3456`, then Use original 12.345 KWD → review still shows `12.3456`. These probes deliberately prepare the exact error-state inputs; they do not claim those error screens are reachable from ordinary navigation (C03-004).

**Expected:** validate finite decimal values at the document currency's precision, preserve zero versus blank, keep invalid values in correction, and transfer the explicit corrected/original value to the owning draft. The KWD button is a legitimate finite original-confirmation action; it need not adopt arbitrary text typed into its field, but it must actually set the named original. The JPY free correction must not discard valid entered yen.

**Smallest fix:** one local amount parser/validator used by review and correction, plus explicit correction transitions that update/replace the owning amount. Reevaluate field errors; never silently round. **Impact:** all three review/Ready pairs and their error routes; a false Ready document must not enter usable totals. **Prior mapping:** L03-001's missing field association is fixed by shared FormField, while this newly traced validation/recovery defect remains. **Classification:** executed frontend validation/transition defect. No OCR, server validation or tax calculation requested.

### C03-003 — P2 — Completed currency reviews reopen as unfinished

**Target:** [receiptDestination:62–71][receipt-destination] resolves no currency lifecycle; [reducer:18–59][receipt] never records JPY/KWD Ready. Authored JPY/KWD Ready headers `button_9301` / `button_9250` return to their unconditional Needs review screens. Eurotrain supplier row `section_3224` / `text_3220` in [supplier_eurotrain.yaml][a-euro-supplier] always targets `receipt_fx` and says needs review.

**Executed:** JPY/KWD Mark ready changes no authored state; header Back immediately offers Needs review/Mark ready again. FX's main Receipts/Ready-queue path correctly retains `euro_ready`, but Suppliers → Eurotrain → ET-432 still resolves to Needs review with `euro_ready=true` (`fx-supplier-reopen`). This reproduces with the default amounts too: the absence of a status transition is independent of C03-001's edits.

**Smallest fix:** save document status once and resolve every ordinary doorway, including supplier rows and authored Back, from that status; an explicit review-again action may intentionally reopen editing. **Impact:** these documents' owning lists/details/supplier rows, not invoice or cash state. **Prior mapping:** same continuity principle as 01-004, but that prior item concerns captured OfficeLab pages and is not re-counted here. **Classification:** executed frontend lifecycle gap, partly inherited from the authored YAML; not an upstream status API request.

### C03-004 — P1 — Six currency states have no ordinary product entry

**Target:** [mock-presentation.ts:7–14][presentation] correctly removes reviewer-only state sections; [FinancePage.tsx:18–22][page] correctly refuses `review_*` catalogue pages. Nothing replaces those doors. Relevant authored pages are the JPY/KWD review/Ready/error YAML linked in the matrix.

**Static proof and executed inventory probe:** after presentation filtering, all six non-catalogue incoming edges to the set `{receipt_jpy, receipt_jpy_ready, receipt_precision_error, receipt_kwd, receipt_kwd_ready, kwd_precision_error}` originate inside that same set. They are the two Ready actions, two Ready Back actions and two error-recovery actions. There is **no external product edge**. The removed Invalid precision buttons and `review_receipts_5/9` catalogue links were the only outside sources in the original inventory. Neither combined receipt-list source supplies Tokyo or Kuwait, and the record projection appends no such receipt. Phone uses the same body; its extra context only opens Switch team/Finance menu. Probe: `currency-doorways`.

**Expected/smallest fix:** give the supported document examples a record doorway in the existing Receipts surface and route invalid entered amounts into their real correction state. Reuse the selected-team list and local receipt records; do not restore a catalogue, reviewer-state button, disclaimer or duplicate page. **Impact:** six of ten assigned pages, on both widths. A direct known URL or a probe fixture is not the owning in-context doorway. **Prior mapping:** new functional Rule-zero gap exposed by removing reviewer-only controls; not a request to reverse the layout cleanup. **Classification:** complete static incoming-edge proof plus executed pinned inventory inspection, not a clicked browser journey.

### C03-005 — P1 — Save line items consumes none of Paper's editable values

**Target:** [receipt-record.ts:5–11,18–59][receipt] contains no `receipt_lines` field map or `button_332` save; [mock-form-state.ts:5–19][form-state] has no checkpoint effect for it. Authored [receipt_lines.yaml:99–148][a-lines] defines quantity, unit price, net, tax and the save action; `paragraph_331` is fixed.

**Executed:** enter quantity 3, price 25.00, net 75.00, tax 0%; Save line items opens receipt review. `records.office` remains net100/tax20/total120, `records.receiptLines` remains empty, and reopening Paper retains the four new strings beside the unchanged £100 + £20 = £120 summary. No mismatch is shown. Probe: `line-edit`.

**Smallest fix:** represent the existing Paper line in the same owned line data as added lines; commit its supported fields through an explicit save/checkpoint, derive coherent totals or a visible mismatch/unknown state, and project the saved values on reopen. Do not automatically change an original document amount without review. **Impact:** line editor, receipt Details, Ready eligibility and related receipt readback; no ledger payment mutation. **Prior mapping:** functional consequence adjacent to L03-004 and 01-007, but their original “added row absent” reproduction is fixed. **Classification:** executed frontend save/readback defect, not a request for a general tax engine.

### C03-006 — P1 — Added lines never enter totals or the Ready decision

**Target:** [receipt-record.ts:45–52,106–108][receipt-add] appends the four strings and renders a paragraph only; [save branch:21–31][receipt] has no line-total/unknown-tax check. Authored `paragraph_341` in [receipt_line_new.yaml:106–109][a-line-new] explicitly requires matching lines before Ready; `paragraph_331` in [receipt_lines.yaml:129–132][a-lines] remains constant.

**Executed:** add Shipping, quantity1, £5.00, Zero rated. The appended row exists, but the summary remains £100 net + £20 tax = £120, rather than reflecting the additional £5 or explaining a mismatch against original £120. Return to Details → Mark ready: `office_ready=true`, destination `receipt_ready_unlinked`. All five tax-treatment options are stored verbatim, but have the same fixed summary and permit Ready, including Unknown. Probe IDs `line-add`, `line-total`, `tax-*`.

**Smallest fix:** derive line totals from the local line records with explicit supported tax semantics; unresolved tax/amount or a mismatch keeps the receipt in review with a correction doorway. Finite authored outcomes are acceptable only if the controls accurately describe the supported result. Keep the document original and any linked cash movement separate. **Impact:** totals, status, receipt list/queues and subsequent use of that reviewed document. **Prior mapping:** 01-007's missing added-line readback is fixed by code; this is the remaining arithmetic/admission gap, not another count of “Shipping absent.” **Classification:** executed frontend integrity defect. No posting, tax filing or external calculation service needed.

### C03-007 — P1 — Line readback changes the owning currency and rounds KWD

**Target:** [receipt-record.ts:106–108][receipt-project] calls `financeMoney(line.price)` without a currency; [finance-records.ts:87–89][money] defaults to GBP. The OfficeLab save mapping does retain its selected currency at [receipt-record.ts:6–7,24–31][receipt], but line presentation never reads it. Authored controls: `receipt_review/select_289` (offered KWD), `receipt_line_new/input_338`; affected result `receipt-added-line-0`, plus fixed GBP `paragraph_331`.

**Executed:** select the actual “KWD — Kuwaiti dinar” option in OfficeLab, Save changes; add Three-place line at `12.345`. Saved receipt currency is KWD and stored line price remains `12.345`, but ordinary line readback is **“Three-place line · 1 × £12.35 · Standard VAT”**. Probe `line-document-currency`. This is a currency/precision change in output, not locale formatting or conversion.

**Smallest fix:** carry the owning receipt's currency code into line totals and money formatting, preserving its minor units; never treat currency selection as permission to convert. **Impact:** OfficeLab Details/list/Ready formatting needs the same currency audit so a line fix does not leave contradictory summaries. No other team's currency or global preference should be changed. **Prior mapping:** extends 01-003's supported currency field and the authored KWD precision requirement; no separate upstream KWD calculator is asserted. **Classification:** executed frontend currency provenance defect.

### C03-008 — P2 — New-line numeric validation accepts Infinity and unsupported precision

**Target:** [receipt-record.ts:46–52][receipt-add] uses `Number(quantity) > 0` and `Number(price) >= 0`, with no finite/decimal/precision check. [MockFields.tsx:15–21,31–34][fields] has no line-field validation feedback. Authored controls: `input_337`, `input_338`, save `button_342`.

**Executed:** quantity `Infinity`, price5.00 saves; quantity1, price `Infinity` saves; GBP unit price `0.001` saves. The latter remains in storage but the GBP formatter shows two-place money, hiding the extra precision. Blank/negative/NaN prices correctly stay on the form, with the draft available, and explicit zero succeeds. Probe `line-infinite-quantity`, `line-infinite-price`, `line-excess-gbp-precision`, with passing `line-blank/negative/nan/zero` comparisons.

**Smallest fix:** validate finite decimal quantity and monetary input at the owning currency's supported precision, identify the invalid field and retain its draft for retry. Do not silently clamp or round. **Impact:** newly added line data and every downstream summary; the same validator should serve C03-002/C03-007 without copying unrelated transaction/settings code. **Prior mapping:** new code-level validation gap in the newly introduced 01-007 reducer; not separate findings for each malformed string. **Classification:** executed frontend validation defect.

### C03-009 — P2 — An added line has no local correction or removal path

**Target:** [ReceiptLine type and initial records:4,13–31][record-types] carry no existing-line model/identity; [receipt-record.ts:45–52,106–108][receipt-add] only appends, then renders a noninteractive paragraph. [mock-form-state:5–19][form-state] has no line discard/reset effect; [FinanceRecordActions:16–44][extra-actions] offers no receipt-line action. Authored nodes are `button_342/343`, existing `section_330`, and generated `receipt-added-line-*`.

**Executed/static:** save Shipping5.00, reopen Line items: the added line has no handler or editor/removal doorway (`line-added-recovery`). An accidental saved addition cannot be corrected through Paper's editor, which addresses separate retained fields and also has C03-005. Cancel correctly creates no line, but retains Shipping/5.00 when Add line is reopened (`line-cancel`); there is no scoped discard action. Retaining a draft can be intentional, so that observation is a draft-policy decision, not a second counted defect. Repeating Save after a successful append is correctly rejected because the consumed draft was cleared (`line-repeat`).

**Smallest fix:** give each local line an identity and a reachable shared edit/remove/discard path on its owning receipt; reuse the existing line form and preserve/checkpoint the caller. Define whether Cancel abandons or retains a draft, and provide a way to abandon it without reloading/resetting the whole session. **Impact:** receipt-local correction and totals only; deleting/unlinking evidence, an invoice or cash is not appropriate recovery. **Prior mapping:** functional follow-on to 01-007 and L03-004's missing row/editor doorway. **Classification:** source-proven missing recovery with executed record/readback probe. No global reset or backend CRUD requirement.

## Prior findings and supported capabilities

These are scoped dispositions, not closure of the coordinator's 179-item ledger. Browser verification at the target remains unclaimed.

| Existing ID | Target disposition and evidence |
| --- | --- |
| 01-007 | **Fixed by code for its exact missing-added-line assertion.** Executed Shipping readback and four-field retention pass; repeat consumption adds no duplicate. C03-005/006/008/009 cover distinct remaining save/integrity/recovery behavior. |
| 01-003 | **Fixed by code for the two mapped OfficeLab editors' shared fields**, from receipt reducer/`receiptFieldValues`; its original end-to-end browser reproduction was not rerun here. C03-001 covers still-unmapped currency documents; C03-007 covers currency readback. Do not count all as the old unchanged defect. |
| L03-001 | **Fixed by code for error association** through shared FormField/Input. **Still broken functionally:** the error is constant by ID and its correction action does not update the owning amount (C03-002). No visual approval. |
| L03-002 | **Fixed by code for shared control adoption:** FormField/Input/Select, `.admin-button`, FormActions. Behavioral work is separately traced above. Focus/touch/render/SDK execution unverified. |
| L03-003 | **Still present by source:** all three compact tasks remain full Finance pages; no receipt form Dialog is mounted. Layout work is not re-counted as a functional finding. |
| L03-004 | **Still present by source:** Paper is an expanded form, added records are paragraphs, no row/edit disclosure. Its functional save/recovery consequences are C03-005/009. |
| L03-005 | **Fixed by code:** `navigation.active.kwd_precision_error` is `receipts`, and `financePageIcon` resolves the shared fileText icon from the owner. Render unverified. |
| L03-006 | **Fixed by code:** presentation lines7–11 remove the divider paired with the excluded reviewer section. Render unverified; reviewer controls must stay removed. |
| 04-002 | **Not reclassified by this ownership.** Its 2 November Euro cloud rate has a new reducer/report projection; Eurotrain's 1 November missing conversion is distinct. This review does not claim an FX-provider operation or complete report repair. |
| Other 01-/02-/03-/04- and Lxx findings | **Unverified outside this ten-page functional scope.** The original reports were comparison inputs, not a license to close unrelated items. |

Verified by immutable code/probes: all sixteen fields are retained as typed through the common callback; active local categories enter the EUR select; a valid new line retains description/quantity/price/tax and reads back on its owning page; all five supported tax labels survive; blank/negative/NaN prices are rejected, explicit zero remains zero; successful line Save clears its draft and resists an immediate repeated append; FX's default Ready flag updates its ordinary list/queues; all ten phone bodies use the same financial handlers; retiring admitted team generation resets drafts and records. These passes do not prove the arithmetic/status/recovery findings above fixed.

Static support preserved: Ready does not create a cash entry or imply payment/reconciliation; missing reporting conversion does not block the EUR document decision; source evidence and shared attachment ownership remain separate from receipt-line mutation; shared Help, automatic assistant, navigation and rollout remain their existing owners. There is no new server identity authority or money operation in this patch.

Upstream features deliberately not required: persistent PATCH/CRUD, OCR/scan extraction, arbitrary VAT policy, FX-provider fetching, original-upload byte storage, bank reconciliation/posting, native currency widgets, upstream sign-in/subscriptions/settings and legal/tax workflows. Local arithmetic, validation, state and usable recovery for the already offered inputs remain in scope. No visual approval, live SSO/native/provider success or full package-test result is claimed.

## Reproduce and handoff

Run in the owned review worktree on Maxis:

```powershell
node --experimental-vm-modules admin/e2e/finance-mock/code-round-2/03/probe.mjs
```

The script always reads the exact target from Git, never mutable coordinator files, writes only to its assigned external evidence directory, and starts no process that outlives it. The target is fixed intentionally; a later implementation must update the pin explicitly and record a new result before claiming repair. The report-worktree base is recorded separately.

Coordinator acceptance should click existing Finance entry/Receipts, the added currency record doorways, valid/invalid/corrected JPY/KWD/EUR reviews, main and supplier reopening, Paper save, each supported tax treatment, added-line correction/cancel/repeat, mismatch blocking, source comparison and selected-team retirement on desktop and phone. Preserve the source original and linked cash identity. These are required follow-up UI checks for implementation, not work executed by this source-only reviewer.

[contract]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/testing/finance-mock.md
[delivery]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/testing/finance-mock/completeness-20261107/delivery.md
[prior01]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/testing/finance-mock/completeness-20261107/01-receipts.md
[prior02]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/testing/finance-mock/completeness-20261107/02-ledger.md
[prior03]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/testing/finance-mock/completeness-20261107/03-business.md
[prior04]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/testing/finance-mock/completeness-20261107/04-reports-agent.md
[prior-layout]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/testing/finance-mock/completeness-20261107/layout/03-receipt-currency-lines.md
[proposal]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/README.md
[proposal-money]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/README.md#L26-L44
[journey]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/journey-audit.md#L9-L28
[runtime]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceMockScreen.tsx#L61-L163
[runtime-field]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceMockScreen.tsx#L107-L115
[transition]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-transition.ts#L9-L34
[receipt]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/receipt-record.ts#L5-L59
[receipt-add]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/receipt-record.ts#L45-L108
[receipt-destination]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/receipt-record.ts#L62-L71
[receipt-project]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/receipt-record.ts#L74-L109
[fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/MockFields.tsx#L13-L34
[form-state]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-form-state.ts#L5-L32
[record-types]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-records.ts#L4-L35
[money]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-records.ts#L87-L89
[report]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/report-record.ts#L73-L93
[search]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-search.ts#L6-L39
[inventory]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-inventory.ts#L3-L7
[presentation]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-presentation.ts#L5-L35
[page]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/pages/FinancePage.tsx#L18-L24
[rollout]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/navigation/section-feature-flags.ts#L3-L10
[rollout-consumer]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/providers/useSectionFeatures.ts#L9-L17
[extra-actions]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceRecordActions.tsx#L16-L44
[store]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-store.ts#L12-L36
[team]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/lib/team-content-context.ts#L20-L48
[viewer-download]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/shared/AttachmentViewer.tsx#L89-L99
[viewer-retire]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/shared/AttachmentViewer.tsx#L231-L249
[local-preview]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/shared/LocalAttachmentPreview.tsx#L14-L25
[a-fx]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_fx.yaml#L71-L128
[a-fx-ready]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_fx_ready.yaml#L71-L92
[a-jpy]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_jpy.yaml#L71-L109
[a-jpy-ready]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_jpy_ready.yaml#L71-L88
[a-kwd]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_kwd.yaml#L71-L109
[a-kwd-ready]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_kwd_ready.yaml#L71-L88
[a-kwd-error]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/kwd_precision_error.yaml#L71-L92
[a-jpy-error]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_precision_error.yaml#L71-L92
[a-line-new]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_line_new.yaml#L71-L134
[a-lines]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_lines.yaml#L71-L166
[a-euro-supplier]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/supplier_eurotrain.yaml#L75-L102
[rio-patch]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/ReceiptReviewPage.tsx#L283-L311
[rio-save]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/ReceiptReviewPage.tsx#L314-L389
[rio-calculate]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/ReceiptReviewPage.tsx#L184-L279
[rio-lines]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L150-L196
[ez-jpy]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/consts/currency.ts#L539-L545
[ez-kwd]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/consts/currency.ts#L595-L601
[ez-fraction]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/lib/currency.ts#L4-L10
[ez-validation]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/components/desktop/AmountInput.vue#L138-L156
[ez-format]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/components/desktop/AmountInput.vue#L294-L315
[ez-numeral]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/consts/numeral.ts#L3-L5
[ez-fx]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/base/transactions/TransactionEditPageBase.ts#L220-L243
[ez-save]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/transactions/list/dialogs/EditDialog.vue#L893-L937
[ez-readback]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/stores/transaction.ts#L1246-L1267
[ez-cancel]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/transactions/list/dialogs/EditDialog.vue#L1110-L1146
