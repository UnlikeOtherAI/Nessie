# Invoice issue and delivery: functional code review, round 2

Nine finding groups remain across the 31 assigned pages: five P1 correctness gaps and four P2 retention/recovery gaps. The clearest failures are an entered £100 credit becoming £1,200, a £450 allocation removal followed by £750 allocation still reporting Paid, and a paid invoice remaining cancellable through an older issued route. These are frontend defects; none needs a financial API.

## Revision, ownership and method

- Owned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-7a9b9dea`.
- Owned branch: `t3/finance-functional-code-review-1`.
- Starting report-worktree HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`. This is **not** the reviewed product revision.
- Exact product target: `UnlikeOtherAI/Nessie@2b95de5b0118f879d9f94ef9ac20a95d52c14790`, on `fix/finance-completeness-20261107`.
- Product reads used `git -C C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107 show <target>:<path>`. The coordinator has uncommitted work; none of it was used. No checkout was created, switched, pulled, reset or edited.
- Review/probe environment: Maxis, Windows, Node `v24.19.0`. No dependencies were installed or borrowed. No server, database, browser, provider, native app, build, package suite or typecheck was started.
- Owned probes: `admin/e2e/finance-mock/code-round-2/15/{inspect,probe}.mjs`.
- External artifacts: `D:\BuildArtifacts\nessie\finance-completeness-20261107\code-round-2\15-invoice-issue-delivery\pinned-source.json`, `authored-coverage.json` and `results.json`. The latter records the product pin, module SHA-256 hashes, page inventory and expected/actual results. They are inspection artifacts, not another checkout.

Unslop was fetched and read using the prescribed GitHub API command. Inputs read were target `AGENTS.md`, the Finance mock contract, delivery ledger, four original reports (`01-receipts`, `02-ledger`, `03-business`, `04-reports-agent`), prior `layout/15-invoice-issue-delivery.md`, original proposal, journey audit, assigned desktop/phone authored definitions, generated definitions and runtime modules. This report replaces no earlier layout verdict.

**Static proof** below means the pinned handlers, reducer, projection and visibility conditions were inspected. **Executed probe** means the actual pinned pure TypeScript modules were evaluated with Node's built-in `stripTypeScriptTypes` and VM module linker, using pinned generated data and defaults. The loader checks every loaded module against its immutable Git blob; it changes no financial logic. It exercises `setFinanceSearch`, `applyFinanceCommand`, `resolveFinanceDestination`, `projectFinanceRecords`, presentation and ancestor visibility. It does not render React or prove the shared browser navigation controller.

The bounded run returned **9 passing and 16 failing expectations, 25 total**. Five failures are amount/validation variants of C15-001, not five findings. All 31 assigned desktop definitions were projected; all 31 phone definitions were present and inspected. Authored desktop/phone field and action IDs/handlers match on all 31 pages after normalizing the phone route prefix; `authored-coverage.json` records the 62 YAML source hashes and extracted control blocks. No visual approval, live SSO, provider delivery, backend persistence or native verification is claimed.

## Benchmark and approved mapping

Only RIO `8ab43b823902270d9e891396360b607b0309c3e1` and ezBookkeeping `ec335702d633074e8963a9a7e81123c910d73992` were read. RIO was read through the supplied local repository; ez through the supplied read-only bare cache. Neither upstream was executed.

| Capability reference | Actual upstream implementation and limit | Approved Nessie application |
| --- | --- | --- |
| B1: invoice data and lifecycle | RIO [invoice summary, lines 47–60][rio-summary], [create validation/data, 200–294][rio-create], [update, 313–405][rio-update], [mark paid, 409–437][rio-paid]. Issuer, amounts, reference and payment state are consumed and returned. | Invoice fields/settings must affect the same local invoice subsequently reviewed. Lifecycle readback must agree across Finance and Clients. No server implementation is requested. |
| B2: upstream frontend limits | RIO [CreateInvoicePage, 14–55][rio-form] retains input but explicitly simulates submission; [notes, 232–239][rio-notes] is a real controlled field. Its [detail page, 17–64][rio-detail] has a null invoice and TODO saves. | Do not call RIO's invoice frontend a verified working send/PDF/credit implementation. Saved Nessie notes have code support; dead editable amounts are not excused by upstream TODOs. |
| B3: money movement identity | ez [transaction types, 23–28][ez-types] and [create/modify request, 164–196][ez-money] distinguish income/expense/transfer and account/amount, with integer amounts. RIO's paid endpoint changes an invoice record; it is not proof of a bank movement. | The authored payment and account entry are one linked movement. Creating a local payment should expose that movement once; linking existing cash should allocate it rather than duplicate it. |
| B4: issue/send/credit/refund extensions | Neither inspected upstream implementation establishes Nessie's invoice-send reconciliation, partial/full credit/refund allocation or reminder workflow. | These come from the [authored financial-integrity contract][proposal] and [journey audit][journeys], including preserved line variants, current lifecycle, actual cash versus allocation, and completed-action guards. They remain required authored frontend capabilities. |
| B5: finite file outcomes | The [proposal, line 75][finite] expressly permits sample file previews without real exports. | PDF request/ready/preview routes can be finite authored outcomes. This report does not count absent real PDF generation as a new defect or claim an actual attachment exists. |

The proposal's older RIO `6d946a…` sentence was not used as the benchmark. Existing Nessie owns Clients, Apps, identity, Help, automatic assistant and conversation attachments. No extra CRM, login, subscription, invoice catalogue, budget or backend scope is proposed.

## Shared field, action and boundary trace

- [T1][runtime]: every assigned editable control goes through `runtime.field` → `setFinanceSearch`. Apart from the four list-search IDs, that function only stores `fields[screen:id]`. [T2][fields] reads those values into controlled inputs. Merely reopening the same form therefore retains unsaved typing; this is not proof of Save or a committed record.
- [T3][transition]: an action applies literal authored `set_state`/toggle/navigation, then the receipt, ledger, business and report reducers. Only explicitly implemented reducer branches consume field values. [T4][business] has no credit-amount, credit-reason, cancellation-reason, invoice-settings, send-body or reminder-body commit branch. [T5][form] has no corresponding save/discard checkpoint entries.
- [T6][projection]: all lists/details use the record projection chain. State bindings and **ancestor** visibility are evaluated by [T7][types] and [MockNodes][nodes]. The probes retain these conditions; they do not count a hidden alternate result as visible.
- [T8][page]: ordinary navigation and browser history are resolved again by `FinancePage`. `businessDestination` corrects paid INV-013 and stale `invoice_draft`, but does not resolve stale `invoice_issued`, `invoice_issue`, previews, cancellation or payment routes to their current lifecycle. `useOpenRoute` uses the existing navigation controller; no alternate router is requested.
- [T9][store]: a changed real selected-team content generation resets state, fields, saved fields, records and menu and advances the epoch. This applies to **every matrix row**. Sign-out/team retirement is a tab-local reset, not server persistence. The [content-context fence][team] synchronously aborts the previous generation. This was source-inspected, not exercised through live UOA. Fictional Studio/Retail/view-only menu scenarios are not an identity authority.
- [T10][inventory]: the rendered body is the desktop financial inventory at both widths; phone context comes from its authored counterpart. All ten fields in this ownership are the same financial fields in both variants: credit amount/reason, cancellation reason and seven invoice-settings fields. There are no assigned-page select/checkbox/upload controls to skip. The surrounding send/reminder editors are traced below because these pages return to them.
- [T11][viewer]: Finance's only shared attachment dispatch is the `_download` image branch. None of these invoice PDF request/ready buttons targets it. `AttachmentViewer` can accept `localBlob`, and [LocalAttachmentPreview][local-preview] owns/revokes its object URL, but that does not make invoice metadata into a file. The finite PDF disposition above is deliberate. No local file ownership/download defect was reproduced in this ownership.
- All headers' Back actions use their authored navigation and the same resolver. Help/chat template controls are removed in favor of shared Help/global assistant; phone Finance-menu actions use the existing section root. Team/context actions are navigation, not financial mutations. None is evidence of saved financial state. Superuser rollout remains controlled by [the shared flag][rollout]; no alternative role/SSO authority is introduced here.

## All 31 pages: functional code coverage matrix

Each page name links to the exact target authored source. `N` means navigation only; `S` means literal session-state mutation; `F` means screen-local typed fields. Headers/context follow the shared trace above. “Finite” means a supported authored outcome, not a provider or file operation. Every row includes ordinary reopening/recovery; absence of fields is explicit.

| Page / reference | Every financial field or body action and consumption | Mutation, ordinary readback and recovery verdict | Related IDs |
| --- | --- | --- | --- |
| [invoice][a-invoice] · B1/B3/B4 | No fields. Linked `section_989` → payment; `990` payment, `991` customer, `992` history, `993` credit/cancel; paid `1980` history/`3290` credit; credited `3959/3960` refund, `3963` history, `3964` list are N. | Paid/credited branches and refund guards consume state. Original-unlinked projection adjusts paid/remaining and hides the link, but later literal paid flags can contradict allocation. Clients after credit disagrees. Ordinary credit revisit correctly hides another confirmation. | C15-002/004; 03-002/006 |
| [invoice_012][a-invoice_012] · B1 | No fields. `2876` → existing customer, N. | Fixed historical £300 paid record; header returns to invoice page 2, existing customer doorway works by source. No editable claim, retry or cancel action. Source-supported finite history. | No new defect |
| [invoice_013_paid][a-invoice_013_paid] · B1/B3 | No fields. `2777` and header → invoices, N. | `2929/3276` reducer now retains paid and a stable `oak013` movement; ordinary overdue destination resolves here. List still calls the paid record overdue. | C15-009; 03-001 partly fixed |
| [invoice_015_cancel][a-invoice_015_cancel] · B1/B4 | Reason `input_1863` → F only. `1864` → cancelled view/status/summary S; `1865` Keep → issued N. | Keep preserves state. Confirm retains cancellation status on ordinary list/current reopening but never commits/displays reason. Stale issued route allows cancellation after payment. No validation/paid guard. | C15-003/008 |
| [invoice_015_cancelled][a-invoice_015_cancelled] · B4 | No fields. `1869` → list, N. | Retained current/list view reopens cancelled. `paragraph_1868` promises reason/history but exposes neither reason nor INV-015 history. Older issued/issue entries remain actionable. | C15-003/008 |
| [invoice_015_current][a-invoice_015_current] · B1/B4 | No fields. `3743–3752` are ten state-conditional Open invoice actions; some redundantly set the chosen view/status. | Probe verifies exactly one correct doorway for each variant. Summary binds shared state. Normal send does not update summary like checked send. Resolver does not protect older terminal lifecycle routes. | C15-003/007; 03-002 partly fixed |
| [invoice_015_paid][a-invoice_015_paid] · B1/B3 | No fields. `1771` → list, N. | £600 paid/current/list state persists. The new-payment action creates no cash movement; a historical issued route can then cancel it. | C15-003/005 |
| [invoice_cancel][a-invoice_cancel] · B4 | No fields. `1020` → credit editor, `1021` → invoice, N. | Authored refusal protects initial £450-paid example. After the new unlink capability, notice still asserts £450 is allocated and cancellation impossible; it is not derived from corrected allocation. Return changes no state. | C15-002; 03-006 |
| [invoice_credit][a-invoice_credit] · B1/B4 | Amount `1023`, reason `1024` → F only. `1026` review and `1027` agent credit are N; recorded guard `4011` → invoice. | Both values survive same-form navigation but neither path consumes them. Invalid/negative/extra-precision input reaches fixed £1,200 review. Completed-credit guard works. No scoped discard checkpoint. | C15-001; L15-003 only field presentation overlap |
| [invoice_credit_review][a-invoice_credit_review] · B4 | No fields. `1774` sets credited=true/kind=partial/fixed £450 refundable, then outcome; `1775` → edit N; recorded `4007` → invoice. | Review always £1,200, regardless of entered amount/reason. Confirm hides repeated credit in both forms; edit retains typing but cannot change decision. | C15-001/004 |
| [invoice_credited][a-invoice_credited] · B3/B4 | No fields. `3995/3996` partial/full refund doorway; `3999` history; `4000` list, N. | Full credit/readback and original-payment explanation retained; refund guard consumes refunded flag. Clients still owes £750 after default full credit. Altered input never reaches outcome/history. | C15-001/004; 03-002 |
| [invoice_delivery_failed][a-invoice_delivery_failed] · B4 | No fields. `3176` → same-mailbox reconnect; `3168/3169` → retained `agent_send`, N. | Same F message survives failure/reconnect route; no mailbox/provider operation claimed. There is no committed delivery record/attempt identity and completed send remains sendable. Back returns to the same request. | C15-007 |
| [invoice_delivery_uncertain][a-invoice_delivery_uncertain] · B4 | No fields. `3159` Check → `agent_sent`; reducer also sets sent/status/view/summary S. `3160` → request N. | Original 03-003 checked outcome now persists and issued badge agrees. Back/return opens an unguarded Send this message again; a late check also unconditionally writes issued state. | C15-003/007; 03-003 core fixed |
| [invoice_history][a-invoice_history] · B1/B3/B4 | No fields or body action. Static timeline `1029`; conditional events `4033/4034/3574/3575/3576/1982`. | Full credit/refund/overage/standard-payment flags expose authored events. Original timeline stays £450 even after unlink; it has no allocation-removal/relink event or entered credit reason/amount. Header returns to invoice. | C15-001/002; 03-006 |
| [invoice_issue][a-invoice_issue] · B1/B4 | No fields. `969` sets standard issued view/status/fixed £600 summary; `970` Keep → draft N. | The two authored lines remain £510 net + £90 VAT. Keep routes through draft resolver. Confirmation itself has no current-status guard, so an old confirmation can re-issue cancelled/paid state. | C15-003 |
| [invoice_issued][a-invoice_issued] · B1/B3/B4 | No fields. `974` send, `975` payment, `976` cancellation, `2416` preview, `2417` customer are N. | Sent badge uses sent flag, line basis retained. Buttons/outstanding are unconditional after paid/cancelled history navigation. Normal send updates badge but not current/list summary. | C15-003/005/007 |
| [invoice_issued_pdf_ready][a-invoice_issued_pdf_ready] · B5 | No fields. `3142` → issued preview, `3143` → issued invoice N. | Correct issued destinations, metadata preserves two lines. Header Back reopens request; no generated attachment/download. Finite outcome accepted, but stale terminal return follows C15-003. | Finite; C15-003 |
| [invoice_issued_pdf_request][a-invoice_issued_pdf_request] · B5 | No fields. `3140` → issued PDF-ready, N only. | Keeps fixed invoice/team/CFO context and does not send or collect payment. Back returns issued preview. No input to ignore, no real file generation claimed. | Finite |
| [invoice_issued_preview][a-invoice_issued_preview] · B1/B4/B5 | No fields. `964` → issued; `965` → issued PDF request, N. | Read-only two-line basis and committed notes render. Issuer/payment details stay constants despite settings save. Return to old issued lifecycle is not guarded after payment/cancellation. | C15-003/006; 03-009 fixed by code |
| [invoice_mailbox_reconnect][a-invoice_mailbox_reconnect] · B4 | No fields. `3178` → same `agent_send`, N. | Finite restored-connection route preserves typed draft; no provider auth added. Back is same retained request. No delivery identity or completed-send guard. | C15-007 |
| [invoice_overdue][a-invoice_overdue] · B1/B4 | No fields. `2455` reminder, `2456` customer, `2768` payment, N. | Unpaid fixed £300 basis is coherent. Paid flag now resolves ordinary entry to paid page. Ordinary invoice-list text still overdue after completion. No reminder history state is written. | C15-007/009; 03-001 partly fixed |
| [invoice_paid][a-invoice_paid] · B1/B3/B4 | No fields. `3729` history/`3730` list/`3731` credit; credited `3972/3973` refund/`3976` history/`3977` list, N. | Standard vs actual £1,250 overage text/£50 unallocated distinction preserved. After unlink + £750 allocation, this route falsely says £1,200 received/£0 remaining. Guarded credit/refund branches otherwise consume retained decisions. | C15-002/005 |
| [invoice_payment][a-invoice_payment] · B1/B3 | No fields. Linked `section_1011` → invoice; `1013` → account N. New unlink/relink control confirms then invokes custom reducer ID. | Simple unlink/relink leaves cash and restores £450 allocation by code/probe. Linked summary is still £750 remaining/Partially paid after the invoice becomes paid. Reallocation can force contradictory paid flag; history lacks correction event. Cancel confirmation changes nothing. | C15-002; 03-006 partly fixed |
| [invoice_pdf_ready][a-invoice_pdf_ready] · B5 | No fields. `3142` → draft preview, `3143` → draft, N. | Draft status/no-send preserved in probe. After issue, draft return uses current resolver. Header Back reopens PDF request. This is metadata/preview, not attachment bytes. | Finite |
| [invoice_pdf_request][a-invoice_pdf_request] · B5 | No fields. `3140` → draft PDF-ready, N. | Finite same-invoice request; no issue, send, money or file mutation. Back returns preview. Do not infer an attachment from filename or success route. | Finite |
| [invoice_preview][a-invoice_preview] · B1/B4/B5 | No fields. `964` → draft; `965` PDF request; `2433` issue review, N. | Two-line £600 basis and saved notes retained. Settings do not affect issuer/payment text. Old preview can still expose Issue after terminal state; draft-return alone is corrected. | C15-003/006; 03-009 fixed by code |
| [invoice_settings][a-invoice_settings] · B1 | `2473` legal name, `2474` address, `2475` tax registration, `2476` payment instructions, `2477` bank/IBAN, `2478` prefix, `2479` next number → F only. `2482` Save → preferences N. | Every field retains unsaved typing on same-form reopening. No Save checkpoint, committed settings, validation, invoice snapshot or draft projection exists. Saving all seven then New invoice → Save draft still shows original issuer/account/INV-015. Back and Save have the same financial effect. | C15-006; L15-003 presentation overlap only |
| [reminder_failed][a-reminder_failed] · B4 | No fields. `3179` reconnect; `3171/3172` → `agent_reminder`, N. | Subject/message draft fields remain by route scope, not a reviewed immutable request. Cancel/Keep unsent changes no delivery record; normal retry can send the same untracked step again. | C15-007 |
| [reminder_mailbox_reconnect][a-reminder_mailbox_reconnect] · B4 | No fields. `3181` → retained reminder, N. | Same finite connection-recovery context; no second provider login. Same-form values survive. No committed outcome or attempt ID; Back returns to unguarded send. | C15-007 |
| [reminder_sent][a-reminder_sent] · B4 | No fields. `2466` and header → overdue invoice N (resolves paid if later paid). | Sending reminder changes no session state and retains no sent subject/body/event. Return → reminder starts with “No message has been sent” and Send reminder again. It correctly does not mark the invoice paid. | C15-007 |
| [reminder_uncertain][a-reminder_uncertain] · B4 | No fields. `3162` Check → reminder_sent N; `3163` → reminder editor N. | No checked-message outcome is retained. Warning says avoid a second send, but return/reopen still offers same Send reminder. Fixed sent page alone is not reconciliation. | C15-007 |

Body action numbers in the table mean `button_<number>`. The source links include every conditional branch, not only default-visible controls. No page is represented only by a neighboring page's test.

## Ranked findings and smallest frontend fixes

### C15-001 — P1: editable credit amount and reason never reach the credit decision

**Exact source:** [invoice_credit.yaml:76–118][a-invoice_credit] (`input_1023/1024`, `button_1026/1027`); [invoice_credit_review.yaml:76–115][a-invoice_credit_review] (`paragraph_1772`, `button_1774/1775`); [MockFields.tsx:10–43][fields], [finance-search.ts:18–24][search], [finance-transition.ts:9–33][transition], [business-record.ts:12–60][business]. The generated interactions are the actual instructions passed to the handler, not an inferred copy requirement.

**Executed failure:** enter `100.00`, reason `Changed scope`; Review credit note → fixed “credit £1,200.00”; Confirm → full £1,200 credit and £450 refund doorway. Empty, `-1`, `1200.001` and `NaN` take the same review/confirmation path. The reason remains only in `fields['invoice_credit:input_1024']`; no review, result or timeline reads it. Ask agent to prepare credit also navigates without carrying the edited values. Edit credit preserves the misleading field, then reviews the same fixed amount again.

**Expected:** the offered amount/reason define the reviewed local credit. Invalid GBP amounts must stay editable with a useful error. The finite full-credit example is allowed if its amount is a read-only finite choice; a free amount field must not silently become £1,200. B1 confirms upstream fields are consumed/validated; B4 establishes this particular credit journey as authored Nessie behavior rather than claimed upstream parity.

**Smallest fix:** one invoice-scoped local credit draft and committed credit, parse GBP minor units, validate amount against the supported creditable invoice amount, project amount/reason through review/history/result and carry the same snapshot into the existing agent handoff. Preserve original cash, distinguish credit from refund, retain the existing completed-credit guard and team reset. Impact: INV-014, Clients outstanding, history and refund eligibility. No provider, ledger reversal or credit-note API needed. New finding; L15-003 covered field presentation, not consumption.

### C15-002 — P1: allocation correction and later payment readback disagree

**Exact source:** [business-record.ts:6–9,48–53,96–106][business], [FinanceRecordActions.tsx:18–24,36–49][actions], [invoice.yaml:196–252][a-invoice], [invoice_paid.yaml:71–136][a-invoice_paid], [invoice_payment.yaml:95–123][a-invoice_payment], [payment_link_confirm.yaml:71–121][a-payment_link_confirm].

**Executed failure:** invoice → £450 payment → confirm Unlink → invoice now £1,200 remaining → Record payment → Link existing £750 → Confirm. `invoiceAllocation()` correctly returns paid £750/remaining £450, but authored payment confirmation overwrites `invoice_014_paid=true`; both invoice and paid outcome say £1,200 received/£0 remaining, while Clients says £450 outstanding. `businessDestination` does not reconcile `invoice_paid`. Separately, after ordinary full allocation the original payment detail still says £750 remaining/Partially paid. Unlink/relink creates no correction event in `invoice_history`.

**Expected/fix:** derive status, owed amount, linked-payment summary, available payment/credit choices and history from one allocation model after every allocation change. Keep the bank entry distinct and do not delete its evidence. The simple unlink/relink probe passes; this is the missing composition with later actions, not absence of the new button. Review the supported £750 allocation against current £1,200 due, then retain £450 due instead of forcing Paid. Apply to invoice, payment detail, paid result, Clients and subsequent credit/refund basis. Same selected-team reset; no backend accounting engine required. **03-006 remains partly broken**, with related 03-002 readback impact; do not count the stale payment detail as an extra group.

### C15-003 — P1: old issued/issue routes can overwrite a paid or cancelled lifecycle

**Exact source:** [FinancePage.tsx:15–24][page], [business-record.ts:21–24,63–69][business], [invoice_issued.yaml:97–129][a-invoice_issued] (`button_974/975/976`), [invoice_issue.yaml:98–144][a-invoice_issue] (`button_969`), [invoice_015_cancel.yaml:71–119][a-invoice_015_cancel] (`button_1864`), [payment_new_015.yaml:75–141][a-payment_new_015].

**Executed transition proof:** issue INV-015, record £600 (status paid), resolve `invoice_issued` as a prior history route, choose Cancel invoice, confirm → status cancelled. The resolver returns `invoice_issued` unchanged and its cancellation action is visible; cancellation review falsely says no payments recorded. The normal browser route sequence to validate is paid result → browser Back to payment form → authored header Back to issued → Cancel invoice. The code probe models the route re-entry and executes the real actions; it did not click a browser Back button.

An old `invoice_issue` confirmation likewise unconditionally writes issued. An old uncertain-delivery Check unconditionally writes issued/standard view, even though sending should only update delivery facts. Draft-return correction covers only `invoice_draft`; it is not a lifecycle-wide guard.

**Smallest fix:** resolve every invoice-specific old route from current invoice lifecycle/variant and independently guard issue/payment/cancel mutations in the reducer. Keep already-issued document/PDF viewing available as read-only, preserve authored Back through the shared framework, and make a checked delivery update only delivery state. Do not erase payment/cancellation to recover a delivery result. Impact: every INV-015 variant, Clients/current/list summary and recovery history, not another team. B1/B4; new finding extending prior lifecycle/back requirements, separate from L15's dialog work.

### C15-004 — P1: full credit leaves the customer owing £750

**Exact source:** [business-record.ts:6–9,78–82][business], [invoice_credit_review.yaml:86–106][a-invoice_credit_review], [invoice_credited.yaml:71–112][a-invoice_credited], [clients_customer.yaml:86–121][a-clients_customer].

**Executed failure:** default £1,200 credit → credited detail says £0 due → Back to invoices → Open customers in Clients → Oak & Co → INV-014 still `£750.00 outstanding`. Clients calculates `1200 - payments` and ignores credit entirely. This occurs with the default authored amount, independently of C15-001. Reopening invoice shows Credited, so the same customer's two surfaces disagree.

**Smallest fix:** derive outstanding obligation from invoice amount minus credits and allocations, keeping refundable receipts separate. Feed the same result into Clients, Finance list/detail and refund readiness. Full credit must not turn original cash into another movement. B1/B4. **03-002 is still broken for credited invoices**, although its paid/draft/current projections improved; this is an existing finding's residual path, not a second customer implementation.

### C15-005 — P1: newly recorded invoice payments have no corresponding local cash entry

**Exact source:** [payment_new_015.yaml:75–141][a-payment_new_015] (`button_1769`), [payment_create.yaml:71–143][a-payment_create] (`button_1894`), [business-record.ts:15–31][business], [ledger-record.ts:65–68,111–128,139–141][ledger], [invoice_015_paid.yaml:71–90][a-invoice_015_paid].

**Executed failure:** record the default new £600 INV-015 payment → paid outcome says received/Main account, but `records.movements` remains empty and projected Main account has no £600 entry. Default new £750 INV-014 payment also leaves no movement. In contrast, INV-013's new reducer creates stable `oak013`, which proves the frontend already has the needed local ledger seam. Both local invoice payment paths only change flags, not the cash record they claim to create.

**Smallest fix:** create one stable local movement for each supported new-payment action and derive its allocation and account/transaction readback from that movement. Existing-payment linking must use the existing movement ID; re-entry/retry must not add another one. Preserve source evidence and report original receipt versus applied amount separately. B3 and authored payment semantics, not a real bank posting. Impact crosses INV-014/015, account and Transactions; coordinate with payment owner 16. This extends **03-008's missing-created-cash class** to invoice paths; its supplier fix does not close these paths. No separate per-invoice duplicate finding count.

### C15-006 — P2: all seven invoice-settings inputs are stranded in form state

**Exact source:** [invoice_settings.yaml:71–133][a-invoice_settings], [MockFields.tsx:10–43][fields], [finance-search.ts:18–24][search], [mock-form-state.ts:5–24][form], [business-record.ts:40–46,118–121][business], [invoice_preview.yaml:71–127][a-invoice_preview].

**Executed failure:** change all seven fields, Save invoice details, New invoice → Save draft → Preview. Issuer/address/tax still show original values, payment still Main account/reference INV-015, and numbering remains INV-015 rather than ACME-042. `savedFields` has no settings checkpoint. Reopening settings shows typed values even if Back was used instead of Save; that is the field cache, not effective settings. Invalid next-number/prefix input has no validation path.

**Smallest fix:** retain a local settings checkpoint with explicit commit, validate the supported numbering choices, and snapshot issuer/payment/number data into a new draft. Future settings edits must preserve already-issued invoice details as the authored explanation promises. Back/cancel should not commit. Reuse the existing settings surface; no new account settings/CRM or UOA profile fields. B1: RIO issuer/reference inputs are actually consumed by its invoice API, while no upstream number-sequence engine is claimed. New functional finding, adjacent to **L15-003's field presentation** rather than covered by it.

### C15-007 — P2: send/reminder recovery retains an editable form, not a completed reviewed delivery

**Exact source:** [agent_send.yaml:51–119][a-agent_send] (`input_1715`, `button_1717/1719`), [agent_sent.yaml:22–78][a-agent_sent] (Back `8380`), [agent_reminder.yaml:51–103][a-agent_reminder] (`input_2459`, `textarea_2939`, `button_2462/2463`), [reminder_uncertain.yaml:51–88][a-reminder_uncertain], [reminder_sent.yaml:51–66][a-reminder_sent], [business-record.ts:21–24][business], [finance-transition.ts:9–33][transition].

**Executed failures:** change invoice message and Send → only `invoice_015_sent` changes. `invoice_015_current`/list summary remains the pre-send `Issued · £600.00 outstanding`; sent result has no submitted message. Its explicit Back returns to `agent_send`, still saying nothing sent and offering Send this message. For reminder, change subject/body and Send → **no session state change at all**. Return to overdue → Ask for reminder again reopens “No message has been sent” with another Send. Check existing outcome in `reminder_uncertain` is just navigation to that same unretained sent page.

Failure/reconnect routes do retain typed F values because they revisit the same screen scope. They do not consume subject/body into a reviewed delivery snapshot or track a stable attempt. “Do not send”/“Keep unsent” do not commit, but also do not restore a separate reviewed checkpoint. There is no actual duplicate provider delivery claim in this review: the demonstrated defect is repeated completion and contradictory local review/readback.

**Smallest fix:** a local invoice/reminder delivery record containing reviewed content, invoice/team/actor, stable attempt identity and finite outcome. Success/check must read/update the same record; reopening a completed step should show its outcome, with a deliberate new reminder/send action if supported. Project delivery state into current/list/history without changing payment/lifecycle. Reconnect reuses that attempt and unchanged draft; edit returns it to review explicitly. B4; **03-003's checked-invoice outcome is fixed by code**, while normal send/readback and reminder reconciliation still need work. Coordinate shared agent editors with owner 20; no real mail/API/identity work.

### C15-008 — P2: cancellation promises a retained reason but only caches the input

**Exact source:** [invoice_015_cancel.yaml:71–119][a-invoice_015_cancel] (`input_1863`, `button_1864`), [invoice_015_cancelled.yaml:71–88][a-invoice_015_cancelled] (`paragraph_1868`), [business-record.ts:12–60][business], [finance-records.ts:13–31][records].

**Executed failure:** type `Duplicate PO-99`, cancel, reopen cancelled invoice through list/current. Outcome says original invoice and cancellation reason remain in history, but no result/history node reads the reason. It exists only at `invoice_015_cancel:input_1863`; no committed record contains it and there is no INV-015 history doorway. The generic `invoice_history` is INV-014, so routing there would be wrong-object recovery.

**Smallest fix:** commit a local cancellation event on INV-015 containing the reason and expose it from the cancelled invoice, keeping the issued invoice snapshot. Keep invoice/Back must leave the event uncommitted. Reuse a scoped history component if adding that doorway; do not fork another financial history surface. Team retirement clears it. B4, new finding; L15-001 only proposed contextual dialog presentation and did not prove reason retention.

### C15-009 — P2: paid INV-013 still appears overdue in its ordinary invoice row

**Exact source:** [business-record.ts:84–89][business], [invoices.yaml:640–670][a-invoices] (`text_2468/2470`), [invoice_013_paid.yaml:71–88][a-invoice_013_paid].

**Executed failure:** create/link the default £300 INV-013 payment → paid page → Invoices. Remaining becomes £0 and opening correctly resolves Paid, but row still says `Due 30 Oct · overdue by 5 days`. The projection only replaces the different literal `Overdue · due 30 Oct`, found in the customer view, so it never changes the ordinary list's status. Both paths share `invoice_013_paid` in the reducer.

**Smallest fix:** project the row status from the shared invoice lifecycle using a stable record/node identity, and use it across list variants and Clients. Keep original due date as historical data without asserting overdue after payment. B1; **03-001 is fixed for ordinary paid reopening and still broken for list status**. This is a residual of 03-001, not a second payment-loss finding.

## Existing-finding disposition and supported capabilities

| Prior item | Target disposition and evidence |
| --- | --- |
| 03-001 | **Partly fixed by code/probe:** both completion IDs now retain paid and stable `oak013`; ordinary overdue resolves paid. **Still broken:** overdue list status, C15-009. Existing-link versus new-entry identity deserves payment owner's broader ledger audit; not claimed complete here. |
| 03-002 | **Partly fixed by code:** Clients uses current INV-015 summary and `invoice_draft` resolves current; paid INV-013 is projected. **Still broken:** full-credit outstanding, C15-004, and allocation compositions C15-002. |
| 03-003 | **Fixed by code/probe for the original check-outcome defect:** `button_3159` retains sent/status/view/summary. **Recovery still incomplete:** C15-007, and late checks can overwrite lifecycle in C15-003. No provider execution claimed. |
| 03-005 | **Static support, scoped:** new draft deletion confirmation/flag and current-draft resolver; discard restores the current editor's saved fields. Not a blanket invoice-edit approval. Invoice settings/credit/cancel fields have no equivalent checkpoints. Full draft/line ownership belongs to reviewers 13/14. |
| 03-006 | **Partly fixed by executed probe:** unlink/relink exists, changes local allocation and preserves the original cash description. **Still broken:** later allocation, summary/history/credit consistency, C15-002. |
| 03-008 | **Static supplier fix exists**, but invoice new-payment paths remain empty ledger mutations, C15-005. Do not close the shared missing-cash class for all business paths. |
| 03-009 | **Fixed by code/probe for saved standard notes:** Save draft consumes notes and both draft/issued preview project them. This does not establish every variant's editor semantics or a physical PDF. |
| 03-007 / 04-009 | Presentation copy is adapted centrally, and assigned previews no longer rely on the old sample wording. **Visual/string cleanup approval unverified in this source-only round**; no new copy finding was made. |
| 04-004 | Shared invoice search now uses actual query text, combines projected rows and paginates with route page/limit; source-inspected here. Not re-executed as a browser flow or broadened into filter approval. |
| L15-001/002/003/004/005 | Prior dialog/action/field/table/recovery-order findings remain **visually unverified** at this target. Shared primitives are now used by code. They are not substitutes for the functional defects above or new duplicate counts. |

Additional supported code paths: all ten `invoice_015_current` variant doorways are mutually exclusive and correctly targeted in the probe; simple cancellation Keep preserves issued state; completed credit hides both review/confirmation and exposes recorded-invoice readback; original/full-payment/overpayment narratives remain separate; refund actions are guarded by refunded state; standard draft PDF request does not issue/send; issued preview/PDF routes retain the issued destinations. No arithmetic defect was found in the fixed £510 + £90 = £600 or £450 + £800 = £1,250 with £750 applied/£50 unallocated examples. These are code-level finite-example findings, not production financial assurances.

## Reproduction and limits

From the owned report worktree:

```powershell
node admin/e2e/finance-mock/code-round-2/15/inspect.mjs bundle
node admin/e2e/finance-mock/code-round-2/15/inspect.mjs coverage
node --experimental-vm-modules admin/e2e/finance-mock/code-round-2/15/probe.mjs
```

The second command intentionally exits 1 because the target violates 16 expectations. Its 25 results include nine positive checks; changing the product pin is an explicit future audit action, never a silent read of current source. The probe models state transitions and projection; it does not claim human browser operation, mobile rendering, all invalid-input UX, keyboard/overlay behavior or actual native WebMCP invocation.

The baseline's 21 unit cases/typecheck and twelve supplied smoke flows were not rerun and are not evidence against these composed paths. No full screenshot sweep, native work, SSO login or financial network call was attempted. No helper process remains. The coordinator owns product fixes and relevant user-facing browser verification. Scope is local state, validation, amounts, record projection, authored navigation and recovery only; server durability, actual mail/PDF production, financial posting, provider authentication and upstream runtime parity remain deferred backend/service work.

## Immutable references

[rio-summary]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L47-L60
[rio-create]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L200-L294
[rio-update]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L313-L405
[rio-paid]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/invoices.js#L409-L437
[rio-form]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/CreateInvoicePage.tsx#L14-L55
[rio-notes]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/CreateInvoicePage.tsx#L232-L239
[rio-detail]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/InvoiceDetailPage.tsx#L17-L64
[ez-types]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/models/transaction.go#L23-L28
[ez-money]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/pkg/models/transaction.go#L164-L196
[proposal]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/README.md#L36-L46
[finite]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/README.md#L75
[journeys]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/journey-audit.md#L38-L75
[runtime]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceMockScreen.tsx#L61-L115
[fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/MockFields.tsx#L10-L43
[transition]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-transition.ts#L9-L40
[business]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/business-record.ts#L6-L121
[form]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-form-state.ts#L5-L32
[projection]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-record-presentation.ts#L8-L15
[types]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-types.ts#L47-L69
[nodes]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/MockNodes.tsx#L25-L45
[page]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/pages/FinancePage.tsx#L8-L24
[store]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-store.ts#L11-L37
[team]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/lib/team-content-context.ts#L34-L57
[inventory]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-inventory.ts#L3-L9
[viewer]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/shared/AttachmentViewer.tsx#L32-L39
[local-preview]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/shared/LocalAttachmentPreview.tsx#L14-L25
[rollout]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/navigation/section-feature-flags.ts#L3-L10
[search]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-search.ts#L18-L24
[actions]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceRecordActions.tsx#L18-L49
[ledger]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/ledger-record.ts#L65-L141
[records]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-records.ts#L13-L31
[a-invoice]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice.yaml#L61-L281
[a-invoice_012]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_012.yaml#L61-L243
[a-invoice_013_paid]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_013_paid.yaml#L61-L243
[a-invoice_015_cancel]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_015_cancel.yaml#L71-L119
[a-invoice_015_cancelled]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_015_cancelled.yaml#L61-L258
[a-invoice_015_current]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_015_current.yaml#L61-L281
[a-invoice_015_paid]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_015_paid.yaml#L61-L253
[a-invoice_cancel]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_cancel.yaml#L61-L272
[a-invoice_credit]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_credit.yaml#L76-L148
[a-invoice_credit_review]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_credit_review.yaml#L76-L145
[a-invoice_credited]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_credited.yaml#L61-L281
[a-invoice_delivery_failed]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_delivery_failed.yaml#L51-L173
[a-invoice_delivery_uncertain]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_delivery_uncertain.yaml#L51-L164
[a-invoice_history]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_history.yaml#L61-L281
[a-invoice_issue]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_issue.yaml#L61-L281
[a-invoice_issued]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_issued.yaml#L61-L281
[a-invoice_issued_pdf_ready]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_issued_pdf_ready.yaml#L51-L161
[a-invoice_issued_pdf_request]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_issued_pdf_request.yaml#L51-L158
[a-invoice_issued_preview]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_issued_preview.yaml#L61-L281
[a-invoice_mailbox_reconnect]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_mailbox_reconnect.yaml#L51-L154
[a-invoice_overdue]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_overdue.yaml#L61-L279
[a-invoice_paid]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_paid.yaml#L61-L281
[a-invoice_payment]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_payment.yaml#L61-L281
[a-invoice_pdf_ready]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_pdf_ready.yaml#L51-L165
[a-invoice_pdf_request]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_pdf_request.yaml#L51-L158
[a-invoice_preview]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_preview.yaml#L61-L281
[a-invoice_settings]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoice_settings.yaml#L71-L133
[a-reminder_failed]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/reminder_failed.yaml#L51-L173
[a-reminder_mailbox_reconnect]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/reminder_mailbox_reconnect.yaml#L51-L154
[a-reminder_sent]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/reminder_sent.yaml#L51-L154
[a-reminder_uncertain]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/reminder_uncertain.yaml#L51-L88
[a-payment_link_confirm]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/payment_link_confirm.yaml#L61-L281
[a-payment_new_015]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/payment_new_015.yaml#L61-L281
[a-clients_customer]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/clients_customer.yaml#L61-L281
[a-payment_create]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/payment_create.yaml#L61-L281
[a-agent_send]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_send.yaml#L51-L119
[a-agent_sent]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_sent.yaml#L22-L78
[a-agent_reminder]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_reminder.yaml#L51-L103
[a-invoices]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/invoices.yaml#L640-L670
