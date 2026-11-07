# Finance code comparison, round 2: home and access

Nine functional finding groups remain across the 43 assigned pages: Clients still loses invoice variants and credited balances; Save and switch does not save; offline recovery drops edits; overview choices do nothing; overview decisions remain stale; Retail account fields are ignored; Retail currency is ignored; Retail receipt capture has no coherent source/reopen path; and the read-only second-page download has no bytes. Six groups are P1 and three are P2 within this frontend review. No production financial corruption is claimed.

## Revision, ownership and method

- Owned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-8b7198b6`.
- Owned branch: `t3/finance-code-review`; starting HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- **Only product source reviewed/exercised:** `UnlikeOtherAI/Nessie@2b95de5b0118f879d9f94ef9ac20a95d52c14790`, on the supplied `fix/finance-completeness-20261107` branch. The newer report-worktree base was never substituted for it.
- Read source with `git -C C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107 show <full-target>:<path>`. The coordinator checkout was not switched, pulled, reset or edited. Immutable text snapshots and results live under `D:\BuildArtifacts\nessie\finance-completeness-20261107\code-round-2\01-home-access`.
- Benchmarks: RIO `8ab43b823902270d9e891396360b607b0309c3e1`, read from `C:\Users\ondre\Projects\receiptsinorder.com`; ezBookkeeping `ec335702d633074e8963a9a7e81123c910d73992`, read from the supplied read-only bare cache. Neither upstream was executed or modified. The proposal's older RIO pin was not used.
- Read target AGENTS, the Finance guide, proposal/journey audit, delivery ledger, all four original benchmark reports and `layout/01-home-access.md`. Report prose follows the fetched [Unslop skill](https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md).
- No subdelegation, dependency installation/borrowing, Vite/API/worker/database/native server, package suite, build, screenshot sweep, PR, merge or watch. ChatterBox tools were unavailable. No helper remains running.

**Executed bounded probe:** [probe.mjs](../../../../../admin/e2e/finance-mock/code-round-2/01/probe.mjs), Windows host `MAXIS`, Node `v24.19.0`. It reads every imported TS/JSON module at the full target SHA, strips types using Node's built-in API, and evaluates the actual reducers/projections in `vm.SourceTextModule`. Its sole React substitute returns the external store's actual `getSnapshot`; it does not render React or simulate a browser. It records 24 observations: **15 defect manifestations grouped into the nine findings, plus nine supported paths**. A successful runner exit means observations were collected and supported-path assertions passed; it does not mean the product passed.

```powershell
node --experimental-vm-modules --no-warnings admin/e2e/finance-mock/code-round-2/01/probe.mjs
```

External artifacts: `probe-results.json` gives expected/observed results and the exercised revision; `coverage-inventory.json` lists all 43 pages, controls, conditions, actions and authored line locations; `assigned-nodes.txt` is a compact inspection aid. No image/base64 payload is included in this report. An initial probe attempt used a nonexistent `payment_review` screen; it stopped before reporting results. The final run uses the actual `payment_link_confirm/button_1886` and rejects missing authored controls.

## Functional contract and benchmark mapping

The approved [proposal][N-proposal] separates reviewed evidence, cash movements, invoice obligations and reconciliation. The [journey audit][N-journeys] requires selected-team/access continuity, retained choices on ordinary reopening, original access, and fixed-outcome recovery that describes the same record. This review accepts finite authored asynchronous outcomes. It does not accept a free field whose Save claims another value, or a completed authored decision that disappears on ordinary navigation.

| Ref | Immutable implementation evidence | Applicable comparison and limit |
| --- | --- | --- |
| B1 | [RIO `ReceiptReviewPage.tsx:315–391`][B1] | Save consumes corrected fields; optimistic detail/list updates roll back on error; Ready updates the same document. Compare local save/retry/readback, without copying its API. |
| B2 | [RIO `ReceiptPreviewPanel.tsx:13–130`][B2] | Current page owns preview/download URLs, missing URLs do not become successful downloads, and page selection changes that source. Applies to authored local original bytes. |
| B3 | [RIO `OverviewPage.tsx:163–186`][B3], [recent document state:103–155][B3-recent] | Overview counts, invoice outstanding and recent document status derive from the same data and team currency. No requirement to reproduce RIO's P&L catalogue. |
| B4 | [ez `LayoutEditorPage.vue:314–350`][B4] | Reset restores a default draft; Save serializes the chosen layout; Cancel handles unsaved changes. Nessie's eight authored choices are smaller but still need effects. No drag-grid/export/import scope is added. |
| B5 | [ez account field bindings:53–161][B5-fields], [save/validation:379–411][B5-save], [account store:995–1032][B5-store] | Name/currency/opening amount feed the account; validation can stop Save; the result updates the list and invalidates overview. Compare browser-local records only. |
| B6 | [RIO `UploadContext.tsx:184–294`][B6] | Per-file acceptance/failure retains file identity. No OCR, remote upload, scan hardware or arbitrary uploaded-byte retention requirement is inferred. |
| B7 | [RIO customer columns/navigation:41–94][B7], [actual TODO dataset:26–39][B7-limit] | Outstanding/total/customer navigation is a useful contract, but this pinned RIO customer page has an empty TODO dataset. It is **not** proof of a completed upstream CRM. Nessie's authored invoice journeys establish C01-001 independently. |
| B8 | [ez mobile transaction evidence:393–428][B8] | Evidence selection/inspection is distinct from transaction editing. No duplicated Clients, user directory, login or subscription UI is requested. |

Nessie-only access/rollout/agent flows are authored extensions, not invented upstream parity. The owning homes are Finance overview/menu; existing Clients for customers; Retail's scoped home/setup/accounts/receipts; and the shared receipt's view-only detail/original/explanation. The matrix names their in-context doorways.

## Shared code paths and recovery rules

**Static proof:** [FinanceMockScreen.tsx:61–117][T-runtime] composes record projections, then list search, then ordinary field/action callbacks. A field writes `fields[screen:id]` through [finance-search.ts:18–23][T-search]. It becomes a saved record only if a reducer consumes it. [finance-transition.ts:9–35][T-transition] applies explicit authored state, calls form effects and the four reducers, then resolves the destination. None of these reducers consumes the overview, Retail setup/account or offline field IDs reported below.

[FinancePage.tsx:16–24][T-page] resolves ordinary routes again on reopening. [finance-inventory.ts:3–8][T-inventory] uses the desktop financial body at both widths while retaining phone context. The probe checked all assigned original phone fields: **zero field IDs missing from the canonical body**. All 15 assigned fields are covered below: three inputs, three selects, eight checkboxes and one upload. This is inventory proof, not visual or keyboard approval.

All ordinary buttons, record rows and stats use the same callback path ([MockNodes.tsx:24–42,57–68][T-nodes]); checkbox changes first write a field and then run its explicit actions ([MockFields.tsx:13–34][T-fields]). Header Back uses the authored action. Phone Finance-menu controls open the contextual `/finance` root; they do not introduce another dispatcher. The report treats shared Help/chat controls removed by [mock-presentation.ts:5–35][T-presentation] as shell-owned. No missing duplicate assistant is reported.

**Selected-team reset, applies to every row below:** the real admitted-content generation change resets fields, saved fields, records, state flags and menu ([mock-store.ts:12–32][T-store]); the probe observed total `777.00 → 120.00`, zero retained fields, default menu and increased epoch. [team-content-context.ts:30–48][T-context] aborts the retired context. This is separate from fictional Studio/Retail navigation, which must not mutate UOA membership. Fictional navigation keeps local scenario state so its explicit Save/Discard decision must work; C01-002 concerns that decision. No actual cross-team data leak is established.

Read-only pages have no editable field or write action in their authored bodies. Their ten menu maps all resolve only to `readonly_finance` / `readonly_receipts`; original pages, explanation and Back retain that origin. Restricted/off/lost-access pages expose the Clients return rather than ordinary Finance destinations ([FinanceSidebarContent.tsx:14–26][T-sidebar]). Direct URL authorization for real financial records is not supplied by these fictional scenarios, and is not claimed.

## Ranked findings

### C01-001 · P1 · Clients still opens the wrong saved draft and reports credited debt

**Prior finding:** 03-002, **still broken in part**. Its normal INV-013 and standard issued-invoice fixes are real; this is not a new count for the same general lifecycle problem. Affected owning pages: `clients` → `clients_customer`, with `section_2789`, `text_2785`, `text_2787`, `section_1610`, `text_1606` ([authored customer:75–181][A-clients_customer]).

**Exact code:** [business-record.ts:6–9,63–82][T-business] computes INV-014 remaining as `1200 - paid`, ignoring the credited obligation. It updates the customer summary but not `text_2787`'s static £600 amount. Its `invoice_draft` resolver checks only `invoice_015_status !== 'draft'`; a saved `design_draft` or `remaining_draft` therefore opens the standard `invoice_draft`. The ordinary customer row still targets that route. [FinancePage.tsx:21–24][T-page] repeats that same resolution on reopening.

**Executed probes:** `clients-design-draft` invokes actual `invoice_design_edit/button_3464`: retained state is `design_draft`, Clients displays both `Draft · £540.00` and `£600.00`, and the row resolves to `invoice_draft`, not `invoice_design_draft`. The analogous £60 remaining-line draft follows the same branch, static proof. `clients-credit-summary` invokes actual `invoice_credit_review/button_1774`: retained summary is `Credited · £450.00 refundable`, while Clients says `£750.00 outstanding`. This is an authored credit, not a fabricated state combination.

**Expected/smallest frontend fix:** derive customer lifecycle, amount and destination from the same current invoice variant/obligation used by Invoices. Credit changes the amount collectible; historical cash remains separate. Use that shared projection for the existing Clients doorway, without another CRM. Preserve cancellation/deletion visibility and current paid links. **Impact:** customer-to-invoice navigation can reopen a different line set and invite work on the wrong draft; credited debt remains collectible-looking. Same canonical body at both widths; real team reset contains the session. B7 is a limited upstream comparison; the authored exact-variant and credit journeys are the controlling requirement.

### C01-002 · P1 · Save and switch never commits the pending receipt

**Related prior IDs:** 01-003's correction/readback family and L01-004's three-action switch surface. This is a new missing recovery branch, not another visual-dialog finding. `team_switch/button_1746`, `button_1747`, `button_2412` are [authored at 62–87][A-team_switch].

**Exact code:** `button_2412` only navigates to `team_other`. [receipt-record.ts:11,21–31][T-receipt] does not recognize it as a save ID; [mock-form-state.ts:5–23][T-form] has no save effect for it. In contrast, ordinary receipt Save actually consumes the fields, confirmed by the probe. Discard's special case replaces **all** fields with **all** saved fields, rather than discarding the current receipt scope.

**Executed probes:** edit `receipt_review:input_293` to `126.00`, select Save and switch, then follow Return to Studio. `records.office.total` is still `120.00`; the raw draft still holds `126.00`; `savedFields` is empty. The apparently saved edit can subsequently disappear on discard. A second probe starts with a Retail setup `EUR` draft as well: Discard Studio edits removes that unrelated field too. Keep editing correctly routes to the receipt and retains its raw draft; the header Back does the same. These navigation observations do not constitute a UOA team switch.

**Smallest frontend fix:** share the ordinary receipt save command/checkpoint with Save and switch before changing fictional context; scope Discard to that receipt. Name the affected receipt from the source context instead of inferring every form is the OfficeLab editor. **Impact:** pending corrections are reported saved when they are not, and another form's unsaved choice can be erased. B1 supplies the save/recovery principle; the three choices are Nessie-authored. No identity, real team mutation or durable save is needed.

### C01-003 · P1 · Offline Retry and Keep editing lose the values shown on the recovery form

**Related prior IDs:** 01-003 recovery extension; L01-005 identified this form's controls, but did not establish functionality. Affected page: [offline `input_2407`, `select_2408`, `button_2409`, `button_2410`:56–93][A-offline].

**Exact code:** [MockFields.tsx:13–34][T-fields] writes the edited total/category to `offline:*`. Neither offline action is in the receipt save IDs or field mapping ([receipt-record.ts:5–31][T-receipt]), and neither is a form save effect ([mock-form-state.ts:5–23][T-form]). Retry navigates to `receipt_saved`; Keep editing/Back navigate to `receipt_review`, whose values come from the separate office record.

**Executed probes:** enter `999.99` on Offline. Retry reaches `receipt_saved` with office total `120.00`. Keep editing reaches `receipt_review` with `120.00`. The category selector offers only Office supplies, so no additional non-default category failure is claimed. Blank/nonnumeric total also has no validating branch, static proof; it must not earn a success destination.

**Smallest frontend fix:** render the same pending receipt draft on offline recovery and normal editing, and run the same validated local save on Retry. Keep the failure state until that transition succeeds; Keep editing/Back must retain the pending draft. **Impact:** the recovery form contradicts the normal save path and can silently lose a correction. B1 includes rollback and same-record readback; no network simulation, retry queue or backend is required.

### C01-004 · P2 · All eight overview choices, Save and Restore default are inert

**Related prior IDs:** L01-002/L01-004 concern the same surface's presentation, not this newly proved behavior. [overview_customise:75–149][A-overview_customise] has `checkbox_1062`–`checkbox_1069`, Save `button_1070` and Restore `button_1071`.

**Exact code:** checkbox changes write eight independent `overview_customise:*` strings ([MockFields.tsx:17–19][T-fields]). Both buttons only navigate. Neither [form effects][T-form] nor any record reducer commits/resets overview choices; [finance-record-presentation.ts:8–13][T-project] has no overview preference projection. The first five authored checks bind their initial checked state to `prototype_checked`; changed strings do not feed section visibility.

**Executed probes:** uncheck Receipts needing review and check Account balances, then Save. Overview still shows `4 receipts` and gains no chosen balances section. Reopen and Restore default: the false receipt field and true balances field both remain. The other six choices follow the identical field/consumer path, static proof. Back offers no commit/discard checkpoint either; reopening merely remembers uncommitted raw fields.

**Smallest frontend fix:** retain a local saved eight-option selection, derive the existing overview sections from it, restore authored defaults explicitly, and distinguish the edit draft from committed choices. Preserve the approved choices and their owning doorways; no dashboard builder is requested. **Impact:** a person cannot tailor their Finance home and the recovery action fails. B4 implements real save/reset/cancel consumption; only these authored choices are in scope.

### C01-005 · P1 · Overview still demands completed work and overstates amounts due

**Related prior IDs:** continuity aspects of 01-003, 02-001 and 03-002; no prior finding specifically closes this overview projection. [overview:82–114,182–255][A-overview] contains `stat_1031`, `stat_1032`, `stat_1033`, `stat_2340`, `section_1047`, `section_1053`.

**Exact code:** those values and recent-item descriptions are authored literals. The new projection pipeline ([finance-record-presentation.ts:8–13][T-project]) updates record-specific lists/details but never derives these overview nodes. Saving a dated missing rate updates `report_income` only ([report-record.ts:55–89][T-report]); the overview's missing-rate notice and static charts also remain detached. This last rate observation is static proof, not a separate new rate-save defect.

**Executed probe:** mark OfficeLab Ready with actual `receipt_review/button_302`, complete INV-013 with `payment_link_013/button_3276`, and complete INV-014's existing £750 allocation with `payment_link_confirm/button_1886`. The records retain completion; Overview still reports `4 receipts`, `6 entries`, `£1,050.00` due and the old six-entry activity. A separate completed reconciliation uses the same unprojected six-entry stat, static proof. No arbitrary accounting result is required to see that completed supported work must leave the to-do summary.

**Smallest frontend fix:** derive these action-driving summaries from the same finite local lifecycle/movement state used by lists and details. Reuse the resolved missing-rate state and preserve exclusion/date/currency provenance. Ready must reduce review work without creating cash; an existing-payment link must not count as new income. **Impact:** the owning home sends people back to finished work and presents debt/rate exclusions that disagree with records. B3 reads these decisions from current data. General financial forecasting or a backend remains excluded.

### C01-006 · P1 · Retail account creation ignores name/balance and accepts invalid input

**Related prior IDs:** L01-004/L01-005 for the editor and L01-006 for list presentation. [retail_account_new:51–83][A-retail_account_new] supplies `input_3614` name, `select_3615` currency (GBP only), `input_3616` opening balance and Create `button_3617`.

**Exact code:** fields write only `retail_account_new:*`. Create sets `retail_account_created=true`; no account reducer reads either input. [finance-records.ts:13–31][T-records] has no Retail account record. [retail_account:51–63][A-retail_account] still reports `Retail till`, GBP and £0.00; list/home expose one fixed Open Retail account button. There is no local validation gate in [MockFields.tsx:29–34][T-fields] or [finance-transition.ts:9–29][T-transition].

**Executed probes:** create `Market cash` with `45.67`; the resulting record reads `Retail till` / `£0.00`. Submit empty name and `not-money`; it still sets the created flag and opens the same detail. GBP is the only currency choice here, so this finding does not demand a new account-currency option. Back returns without creating when the flag is false, but raw input remains; after creation the always-available Add action permits another purported creation that only reasserts the same boolean, static proof.

**Smallest frontend fix:** retain a team-scoped local account with the supported fields, validate required name and finite currency-precision amount, and project it into the existing account/detail/home doorway. Either support distinct repeat creations or make the finite single-account action explicit and nonrepeating. Preserve a defined cancel/discard draft. **Impact:** the entered opening amount and chosen name do not describe the created account. B5 consumes those fields and refreshes account readback; no bank integration or real opening-balance posting is requested.

### C01-007 · P2 · Saving Retail reporting currency always configures GBP

**Related prior IDs:** L01-004/L01-005 for this editor; not the same record as C01-006. [retail_setup:55–80][A-retail_setup] offers GBP/EUR/CZK in `select_1921`; Save `button_1923` only sets `retail_setup_done=true`.

**Exact code and executed probe:** select EUR and Save. The raw field retains EUR, but [retail_configured/paragraph_3611:53–56][A-retail_configured] says configured in GBP. No reducer consumes `select_1921`, no saved Retail preference exists in [finance-records.ts:13–31][T-records], and normal Retail Preferences reads only the setup boolean ([retail_preferences:51–83][A-retail_preferences]). Cancel/Back merely leaves the raw selection; there is no saved-versus-pending checkpoint or invalid selection gate.

**Smallest frontend fix:** store the selected supported reporting currency and use it in configured/preference readback, while preserving each account/receipt's original currency. A reporting-currency change alone must not relabel GBP cash as EUR. **Impact:** the saved setting is false on its immediate result and not inspectable from the owning Preferences surface. B3's team default-currency selection is the comparison; no live exchange conversion or duplicate global Settings is needed.

### C01-008 · P1 · Retail receipt capture cannot lead to the stated original or a stable completed review

**Related prior IDs:** L01-005/L01-006/L01-007 are presentation input; evidence semantics also relate to 01-008. Affected pages: [retail_capture/upload_3621, button_3622:55–67][A-retail_capture], [retail_receipt_review/paragraph_3624, button_3625:55–73][A-retail_receipt_review], [retail_receipt_ready/paragraph_3627, button_3628:55–68][A-retail_receipt_ready], and the retained receipt doorway `retail_receipts/button_3634`.

**Exact code:** [MockFields.tsx:29–36][T-fields] stores filenames only, an accepted scope limit. Upload does not consume even that filename; it only navigates. Review always names `Retail-parking.jpg · £5.00`, says compare the original, but contains neither an image nor a source-view action. Mark ready only flips `retail_receipt_created`. Ready says that named original is retained. Its authored Back goes to the same unconditional Needs review page with an active Mark ready button. No receipt reducer resolves the Retail route/status ([receipt-record.ts:54–71][T-receipt]).

**Executed probes:** picking `my-selected-receipt.pdf` reaches Ready for `Retail-parking.jpg`, with no source image in review. Picking nothing takes exactly the same Upload route. Static follow-through: Ready → Back → Review is Needs review again; Back → capture can replace the filename while the earlier created boolean remains true. The ordinary receipt list does reopen the Ready route correctly; the failure is the source/review/back path, not absence of that list link. Ready creates no cash movement, confirmed and preserved.

**Smallest frontend fix:** make the capture choice and reviewed source identity coherent. Under the filename-only contract, the supported fixed Retail fixture may be an explicit choice with real local authored preview bytes; do not claim it is the person's selected PDF. Alternatively retain scoped local bytes if the integration chooses that frontend feature. Give comparison an actual original doorway; derive review/ready state on reopening; prevent a finished confirmation from reopening as an unfinished step. Validate that a supported source was selected. **Impact:** a person can mark an uninspectable, differently named original Ready and cannot distinguish a later capture from the existing receipt. B2/B6/B8 support evidence identity/inspection, not real upload or OCR requirements.

### C01-009 · P2 · Read-only page-two Download falls through to a success route without bytes

**Prior finding:** 01-008, **partially fixed**; L01-008 also remains functionally incomplete. [readonly_source_2/image_451:51–55][A-readonly_source_2] has an alt caption but no `src`; `button_2959` navigates to `readonly_source_2_download`. Its return `button_2957` correctly preserves page-two origin ([download page:53–65][A-readonly_source_2_download]).

**Exact code:** [FinanceMockScreen.tsx:75–85][T-runtime] intercepts download only when the first source image has a string `src`. Missing page-two bytes therefore skip the viewer/save branch and run ordinary navigation. [receipt-record.ts:112–121][T-receipt] finds the placeholder image; [MockNodes.tsx:135–138][T-nodes] can only display its caption. The download destination has a file-result paragraph but no initiation/retry handler. Directly reopening either authored download route also does not reopen/download an attachment, static proof.

**Executed structural probe:** `readonly-page2-download` reports `image_451`, `hasSource=false`, fallback destination `readonly_source_2_download`. No browser download event is claimed. By contrast, first-page bytes are available as a nonempty 1,010-byte `image/svg+xml` blob; its normal click enters the shared viewer and scoped download branch. That is a local authored SVG, **not** proof of OfficeLab PDF or a picked file's original bytes.

**Smallest frontend fix:** give the authored second page a real local attachment source, or use one multi-page fixture owned by the shared viewer; a missing source must expose an unavailable/retry state rather than a completed file result. Preserve read-only origin and page selection. **Impact:** first-page success masks a broken neighboring download path. B2's selected-page byte ownership is the comparison. [AttachmentViewer.tsx:89–99,231–250][T-viewer] and [uploads.ts:125–138][T-uploads] already preserve captured team ownership and reject retired saves; keep that contract. No API/PDF-generation/native installation requirement is added.

## Per-page functional code coverage

Every row includes desktop and original phone source inspection. The shared callback, authored header Back, phone-context menu and actual selected-team reset described above apply to every row. `S` means static code trace, `P` means an executed pinned probe; neither means browser approval. For navigation-only pages, reaching a supported owning route is the complete local action; downstream editors outside this ownership are not thereby signed off. `None` means the assigned page has no financial editable field or mutation, rather than an omitted test.

| Assigned page / authored evidence | Fields/actions consumed and local mutation | Ordinary readback, cancel/recovery disposition | Reference / finding |
| --- | --- | --- | --- |
| [access_lost][A-access_lost] | None; `button_1742` → permitted teams. No grant or record mutation. | S: restricted Clients return; recovery opens permitted Retail path. Does not resume denied work or create UOA authority. | Nessie authored access; S supported, live revocation unverified. |
| [clients][A-clients] | None; `section_1600` → Oak; `button_1601` → Invoices; `button_1602` → invoice editor; Back → Overview. | S: existing-customer doorways retained. Draft/obligation readback at customer is incomplete; no extra CRM fields introduced. | B7; C01-001 / 03-002. |
| [clients_customer][A-clients_customer] | None; three invoice rows `section_1610/2783/2789`; Create `button_1611`; Back → Clients. `projectBusinessRecord` supplies partial summaries. | P: completed 013 returns Paid. Credited 014 debt and 015 draft variant/amount disagree; delete-draft suppression is present by code. | B7, authored invoice lifecycle; C01-001 / 03-002. |
| [clients_finance_off][A-clients_finance_off] | No field/action in financial body. Sidebar restricted Clients return. | S: informational unavailable Clients state; no Finance edit path in its menu. Real client data/feature authority unverified. | Nessie access; supported finite state. |
| [finance_menu][A-finance_menu] | None; nine sections `5072/5078/5084/5090/5096/5102/5108/5114/5120` route to the nine owning homes. | S: shared sidebar and context map preserved; no financial mutation. Authored menu presentation remains separate layout work. | Approved nine destinations; functional routing supported; L01-003 visual status unverified. |
| [finance_off][A-finance_off] | None; `button_1739` → Clients unavailable screen. | S: denial contains no financial mutation, restricted menu retained. Superuser flag probe is separate from this authored state. | Nessie rollout; supported source path. |
| [offline][A-offline] | Total `input_2407`, one-option Category `select_2408` write `offline:*`; Retry `2409`, Keep `2410`, Back only navigate. | P: Retry reaches Saved without applying total; Keep/Back return old receipt values. No validating or saved draft recovery. | B1; C01-003 / 01-003 recovery. |
| [overview][A-overview] | None; Add `7068`; four stat doorways; rate `1039`; customise `1040`; receipt/reconcile activity rows. Literal values have no local projection. | P: completed receipt/payments still appear due. S: rate/reconciliation summaries remain detached. Other links retain their owning routes. | B3; C01-005; C01-004 via customise. |
| [overview_customise][A-overview_customise] | All eight checks `1062–1069` write raw fields. Save `1070`, Restore `1071`, Back only navigate. | P: no rendered choice effect; Restore leaves changed values. Reopen shows raw draft with no saved checkpoint. | B4; C01-004; L01-002/L01-004 related. |
| [overview_empty][A-overview_empty] | None; first receipt `1057` → upload; first account `1058` → account editor; preferences `1060`. | S: reachable first-use doorways, no fabricated records on this page. Later editor behavior belongs to its owner; empty fixture itself is not a computed zero-record query. | B3/B5/B6; supported doorway, downstream not approved here. |
| [permission_readonly][A-permission_readonly] | No fields/writes; `1761` → restricted original, `1762` → restricted explanation; Back → shared list. | S/P map: menu stays restricted; original/explanation return to this receipt. Source page-two failure remains reachable. | B2/B8 + authored access; C01-009. |
| [permitted_teams][A-permitted_teams] | None; `1916` → Retail empty. No identity/membership mutation. | S: permitted recovery has one explicit local target; no Studio record recovery shortcut. | Authored access recovery; supported finite path. |
| [readonly_agent][A-readonly_agent] | None; `2963` and Back → view-only receipt; Switch → readonly teams. | S: fixed explanation, no send/write/proposal privilege. Actor is authored CFO; no live assistant execution claimed. | Nessie authored extension; restricted path supported. |
| [readonly_finance][A-readonly_finance] | None; `3193` → shared receipt; Switch → current access. | P map/S: only shared receipt family remains reachable through the menu. No hidden editor is added by record actions. | Authored access; supported. |
| [readonly_menu][A-readonly_menu] | None; `3194` → shared receipts; `3195`/Back → shared home. | P map/S: both explicit destinations restricted. Authored menu layout not reviewed again. | Authored access; supported routing; L01-003 unverified visually. |
| [readonly_receipts][A-readonly_receipts] | None; `section_3191` → permission_readonly; Back → shared home. | S/P map: one authored shared receipt, no create/delete; return preserves same origin. No claim this fixture queries real entitlements. | B1/B2 + authored access; C01-009 downstream. |
| [readonly_source][A-readonly_source] | No fields; `2947` next page, `2948` download, `2949`/Back receipt. Download intercept builds local SVG and invokes scoped shared viewer/save. | P bytes/S handler: first-page source exists; close/Back remains readonly. Browser save outcome unverified. Next page lacks source. | B2; 01-008 partly fixed, C01-009. |
| [readonly_source_2][A-readonly_source_2] | None; `452` previous; `453/2958` and header Back → details; `2959` download. Image has no bytes. | P structural: download follows route only. Previous and return preserve readonly context; no invalid-source recovery action. | B2; C01-009 / 01-008 / L01-008. |
| [readonly_source_2_download][A-readonly_source_2_download] | None; `2957`/Back → page two. No viewer or save action on mount. | S: ordinary return is correct, file-result destination is not a completed download. Direct reopening repeats inert outcome. | B2; C01-009 / 01-008. |
| [readonly_source_download][A-readonly_source_download] | None; `2955`/Back → page one. No download on mount. | S: normal page-one download bypasses this route through the real local-blob branch; direct route is informational only. Source origin preserved. | B2; 01-008 partly fixed; C01-009 limit. |
| [readonly_teams][A-readonly_teams] | None; `3197` → shared receipt; Switch is self-route. No other team choice or membership write. | S/P map: existing restricted context retained; no alternative role granted. Repeated self-open is navigation only. | Nessie authored access; supported finite state. |
| [retail_account][A-retail_account] | None; `3619`/Back → configured home. Reads hardcoded till/GBP/zero. | P: custom name/opening amount absent; repeated normal detail visits remain seed values. No invented transaction is created. | B5; C01-006. |
| [retail_account_new][A-retail_account_new] | Name `3614`, GBP select `3615`, balance `3616` write raw fields; Create `3617` sets only created flag. | P: custom/invalid values accepted then ignored. Back does not create, but leaves raw input. Repeat Create has no distinct account identity. | B5; C01-006; L01-004/L01-005 related. |
| [retail_accounts][A-retail_accounts] | None; setup `3121` visible before setup; open `3631` gated by created; add `3632` gated by setup. | P: open-account doorway absent before creation, present after. S: normal open returns static account; multiple creates collapse to flag. | B5; supported gate + C01-006. |
| [retail_capture][A-retail_capture] | Upload `3621` retains filename text only; `3622` always opens review; Back → configured. | P: absent/changed filename ignored in result. S: picker cancel/Back has no saved capture checkpoint; bytes not retained by contract. | B2/B6; C01-008. |
| [retail_clients][A-retail_clients] | None; `3107` → Retail home. No CRM mutation. | S: scoped empty state has no Studio customer rows or customer-creation detour. | B7 + authored team boundary; supported. |
| [retail_configured][A-retail_configured] | None; `3612` → account; `3613` → receipt; Back → Retail home. Reads literal GBP result. | P: saved EUR falsely reads GBP. S: add doorways remain reachable; setup is not re-applied on Back. | B3/B5/B6; C01-007, downstream C01-006/C01-008. |
| [retail_empty][A-retail_empty] | None; setup `1919`, open account `3629`, add `3630`; visibility derives setup/account flags. | S/P: configured account doorway persists. No Studio rows. Receipt remains reachable through Receipts menu rather than this account-first home. | Authored Retail journey; supported flags, C01-006/C01-007 downstream. |
| [retail_invoices][A-retail_invoices] | None; setup `3123` before setup; no invoice create/write afterward. | S: configured empty invoice state, Back → Retail home. No Studio invoices are copied. Broader Retail invoicing is not claimed. | Authored selected-team empty state; supported finite scope. |
| [retail_menu][A-retail_menu] | None; `3108–3115` route to eight Retail homes; Back → Retail home. | S: all explicit/sidebar destinations retain Retail context. No write through menu; layout-family reuse remains prior layout work. | Authored scoped menu; supported routing, L01-003 visually unverified. |
| [retail_preferences][A-retail_preferences] | None; setup `3131` before setup; configured message afterward. | S: setup flag retained but saved currency cannot be inspected/changed through this home. No new settings catalogue requested. | B3; C01-007. |
| [retail_receipt_ready][A-retail_receipt_ready] | None; `3628` → configured; header Back → review. Ready is literal; claims named original retained. | P/S: list reopen Ready works; Back reopens unfinished review with Mark ready again, no original inspection. No cash movement created. | B1/B2; C01-008. |
| [retail_receipt_review][A-retail_receipt_review] | No editable financial fields; `3625` sets created flag and Ready route; Back → capture. | P: fixed filename replaces selection, no image/source action. S: Ready is not consulted when reopening this route; repeated confirmation remains offered. | B1/B2/B6; C01-008. |
| [retail_receipts][A-retail_receipts] | None; setup `3117`, add `3633`, existing reviewed `3634`; create/setup conditions retained. | S/P: reviewed doorway visible only after flag and opens Ready; reasserting same true flag creates no extra cash. Source/re-review remains broken. | B1/B6; supported retained link + C01-008. |
| [retail_reports][A-retail_reports] | None; setup `3129` before setup; configured empty report message afterward. | S: no Studio totals/data, no fabricated report after setup. Back → scoped home. No broader report capability claimed on this empty state. | B3 + authored team boundary; supported finite empty state. |
| [retail_schedules][A-retail_schedules] | None; setup `3127` before setup; configured empty afterward. | S: no Studio schedule/copied movement; Back → scoped home. No scheduler is invoked. | Authored Retail empty state; supported finite scope. |
| [retail_setup][A-retail_setup] | Reporting select `1921` accepts GBP/EUR/CZK; Save `1923` flips setup flag only. | P: EUR survives only in isolated form; configured result says GBP. Back has no saved-preference checkpoint. | B3/B5; C01-007. |
| [retail_suppliers][A-retail_suppliers] | None; setup `3125` before setup; configured empty afterward. | S: no Studio obligations copied, no supplier creation invented; Back → scoped home. | Authored Retail boundary; supported finite state. |
| [retail_switch][A-retail_switch] | None; Continue `3105` → Retail home; Switch self-route. | S: one available fictional team, no real selection/write. Preserves current Retail flags on normal reopening. | Authored access recovery; supported. |
| [retail_transactions][A-retail_transactions] | None; setup `3119` before setup; configured empty afterward. | S/P: account creation/receipt Ready do not silently add a payment/expense. No Studio entries copied. Entered opening balance is lost in account, C01-006. | B5 + receipt/cash distinction; supported empty boundary, C01-006. |
| [rollout_review][A-rollout_review] | None; six-row read-only requirement table; `2449` → Overview, `2450` → feature-off; no live flag mutation. | S: authored informational routes only. Actual shell feature guard checked separately; no setting/agent authority arises from this page. Reviewer-shortcut presentation belongs to L01-001. | Nessie rollout; superuser predicate P supported, L01-001 only partly fixed/unverified visually. |
| [team_other][A-team_other] | None; `1750` → Studio overview; `1751` → Retail setup home. | S: explicit return/local context routes, no copied Studio records. Returning exposes unsaved rather than saved state after switch, C01-002. | Authored team boundary; C01-002. |
| [team_switch][A-team_switch] | None; Keep `1746`, Discard `1747`, Save `2412`; Back → receipt. Only Discard has a form effect. | P: Keep retains raw draft; Save does not commit; Discard replaces every form's fields. Actual admitted-team retirement still clears session separately. | B1 + authored three-choice recovery; C01-002. |

## Existing findings: what this target does and does not close

The delivery ledger still says Open. The dispositions below are evidence for the coordinator, not edits to that ledger or claims that its browser acceptance requirement has passed.

| Prior ID | Disposition at target | Evidence / limit |
| --- | --- | --- |
| 01-003 | **Fixed-by-code for ordinary OfficeLab save/edit/list; still broken in the switch/offline recovery branches.** | Ordinary Save probe retained supplier and total and projected the list. `receiptFieldValues` feeds the reviewed editor from the same record. C01-002/C01-003 remain; do not close all correction journeys from the ordinary case. |
| 01-008 | **Partly fixed-by-code, still broken on page two.** | First-page local SVG blob and shared viewer/save handler exist. Missing page-two source falls through, C01-009. No PDF/download/browser success claim. |
| 03-001 | **Fixed-by-code for the Clients completion path inspected.** | `clients-paid-013` observed destination `invoice_013_paid`, Paid/zero customer row. Payment's account-link/new-versus-existing semantics outside these owning pages are not comprehensively reapproved. |
| 03-002 | **Still broken in part.** | Standard payment/issued status projections improved; design/remaining draft destinations, their amount column and credited INV-014 customer debt remain wrong, C01-001. |
| 02-001 | **Unverified as a whole; overview part still broken.** | Ledger now retains reconciliation/locked-edit state by code. Its home to-do stat is not projected, C01-005. This report does not rerun the ledger journey. |
| 04-002 | **Fixed-by-code on the income report; overview recovery summary still stale.** | Dated local rate and conversion logic exist in `report-record.ts:17–26,55–89`; root's checkpoint is not repeated here. C01-005 concerns the different owning-home projection. |
| L01-001 | **Partly fixed-by-code; visually unverified.** | Target copy map adapts Clients/download prose and SVG source cleanup removes the review label. `rollout_review` still contains both access-example route buttons in its authored content; no visual approval or new copy finding here. |
| L01-002 | **Unverified visually.** | No layout sweep in this round. Its overview controls/data have separate proved functional gaps C01-004/C01-005. |
| L01-003 | **Unverified visually; ordinary scoped routes preserved.** | Shared sidebar remains correct; authored menu bodies still render through MockNodes/FinanceRecordRows. No extra functional duplicate counted. |
| L01-004 | **Unverified as a dialog/focus requirement.** | Page host still returns a PageBody. More importantly the three-action switch/save/reset tasks have C01-002/C01-004/C01-006/C01-007/C01-008; no dialog approval inferred. |
| L01-005 | **Shared-field/action reuse fixed-by-code in material parts; operation not thereby fixed.** | MockFields now uses FormField/Input/Select/Checkbox; MockNodes uses semantic classes/FormActions. The fields above still lack consumers/validation. Visual keyboard/invalid-state behavior unverified. |
| L01-006 | **Shared row/table projection added-by-code; functional record effects incomplete.** | FinanceRecordRows/DataTable exist. Retail account/receipt result gaps C01-006/C01-008 remain. No visual approval. |
| L01-007 | **Icon ownership added-by-code; visually unverified.** | `financePageIcon` derives existing ownership map; no icon/layout finding is recounted as a functional defect. |
| L01-008 | **Partly fixed-by-code, still broken functionally.** | Shared viewer/local preview exists for a source with bytes and preserves team retirement. Page-two source/download fails C01-009; original pages still use their authored source body. |

Other 01-/02-/03-/04- findings were read for overlap and scope. They concern other owning pages and remain **unverified by this reviewer at the target**; reading a reducer is not a blanket closure of the 179-item ledger.

## Supported behavior and limits

Nine executed supported-path observations cover: all read-only menu maps; ordinary receipt-save record/list projection; Clients' completed INV-013 destination; the pure superuser flag predicate; first-page local SVG bytes; account-doorway gating before/after creation; receipt Ready without cash posting; preservation of every assigned phone field ID in the canonical body; and real admitted-team session retirement. Static traces additionally preserve Retail-only destination maps, off/lost-access recovery doorways, restricted explanation/Back, ordinary global Help/WebMCP callbacks and the shared download's captured context checks.

All nine fixes can remain frontend-only: scoped records/drafts, selectors, local validation, derived readback, explicit fixture evidence and existing navigation/viewer owners. Do not add financial APIs, server persistence, provider/money calls, a second identity authority, native builds, payroll/tax filing, a second CRM/login/subscription/settings system, budgets or an export catalogue. Do not restore review selectors, disclaimers, global reset or the screen catalogue. Imported English financial copy is approved; new Nessie controls need the existing seven-language contract.

No browser/UI, focus, keyboard, download event, live SSO/entitlement, autonomous assistant, provider or native verification is claimed. Source/executed reducer proof is sufficient to report these deterministic defects; it is not sufficient to approve the final implementation. No product/shared documentation/generated-data file was edited. This report and its owned probe are the only Git deliverables.

<!-- IMMUTABLE_REFERENCES -->

[N-proposal]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/README.md#L18-L87
[N-journeys]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/journey-audit.md#L9-L63
[T-runtime]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceMockScreen.tsx#L61-L117
[T-search]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-search.ts#L18-L23
[T-transition]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-transition.ts#L9-L35
[T-page]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/pages/FinancePage.tsx#L16-L24
[T-inventory]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-inventory.ts#L3-L8
[T-nodes]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/MockNodes.tsx#L24-L138
[T-fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/MockFields.tsx#L13-L36
[T-presentation]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-presentation.ts#L5-L35
[T-store]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-store.ts#L12-L32
[T-context]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/lib/team-content-context.ts#L30-L48
[T-sidebar]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/layouts/admin-shell/FinanceSidebarContent.tsx#L14-L26
[T-business]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/business-record.ts#L6-L82
[T-receipt]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/receipt-record.ts#L5-L121
[T-form]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-form-state.ts#L5-L32
[T-project]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-record-presentation.ts#L8-L13
[T-report]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/report-record.ts#L17-L89
[T-records]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-records.ts#L13-L31
[T-viewer]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/shared/AttachmentViewer.tsx#L89-L250
[T-uploads]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/lib/uploads.ts#L125-L138
[B1]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/ReceiptReviewPage.tsx#L315-L391
[B2]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/components/features/ReceiptPreviewPanel/ReceiptPreviewPanel.tsx#L13-L130
[B3]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/OverviewPage.tsx#L163-L186
[B3-recent]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/OverviewPage.tsx#L103-L155
[B4]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/overview/LayoutEditorPage.vue#L314-L350
[B5-fields]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/accounts/list/dialogs/EditDialog.vue#L53-L161
[B5-save]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/accounts/list/dialogs/EditDialog.vue#L379-L411
[B5-store]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/stores/account.ts#L995-L1032
[B6]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/context/UploadContext.tsx#L184-L294
[B7]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/CustomersPage.tsx#L41-L94
[B7-limit]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/invoices/CustomersPage.tsx#L26-L39
[B8]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/mobile/transactions/EditPage.vue#L393-L428
[A-access_lost]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/access_lost.yaml#L60
[A-clients]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/clients.yaml#L48
[A-clients_customer]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/clients_customer.yaml#L48
[A-clients_finance_off]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/clients_finance_off.yaml#L40
[A-finance_menu]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/finance_menu.yaml#L51
[A-finance_off]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/finance_off.yaml#L47
[A-offline]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/offline.yaml#L56
[A-overview]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/overview.yaml#L48
[A-overview_customise]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/overview_customise.yaml#L48
[A-overview_empty]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/overview_empty.yaml#L74
[A-permission_readonly]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/permission_readonly.yaml#L48
[A-permitted_teams]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/permitted_teams.yaml#L46
[A-readonly_agent]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/readonly_agent.yaml#L61
[A-readonly_finance]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/readonly_finance.yaml#L48
[A-readonly_menu]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/readonly_menu.yaml#L51
[A-readonly_receipts]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/readonly_receipts.yaml#L48
[A-readonly_source]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/readonly_source.yaml#L61
[A-readonly_source_2]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/readonly_source_2.yaml#L63
[A-readonly_source_2_download]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/readonly_source_2_download.yaml#L57
[A-readonly_source_download]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/readonly_source_download.yaml#L57
[A-readonly_teams]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/readonly_teams.yaml#L46
[A-retail_account]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/retail_account.yaml#L55
[A-retail_account_new]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/retail_account_new.yaml#L51
[A-retail_accounts]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/retail_accounts.yaml#L61
[A-retail_capture]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/retail_capture.yaml#L55
[A-retail_clients]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/retail_clients.yaml#L46
[A-retail_configured]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/retail_configured.yaml#L57
[A-retail_empty]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/retail_empty.yaml#L84
[A-retail_invoices]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/retail_invoices.yaml#L61
[A-retail_menu]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/retail_menu.yaml#L51
[A-retail_preferences]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/retail_preferences.yaml#L61
[A-retail_receipt_ready]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/retail_receipt_ready.yaml#L60
[A-retail_receipt_review]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/retail_receipt_review.yaml#L60
[A-retail_receipts]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/retail_receipts.yaml#L61
[A-retail_reports]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/retail_reports.yaml#L61
[A-retail_schedules]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/retail_schedules.yaml#L61
[A-retail_setup]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/retail_setup.yaml#L55
[A-retail_suppliers]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/retail_suppliers.yaml#L61
[A-retail_switch]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/retail_switch.yaml#L46
[A-retail_transactions]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/retail_transactions.yaml#L61
[A-rollout_review]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/rollout_review.yaml#L75
[A-team_other]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/team_other.yaml#L54
[A-team_switch]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/team_switch.yaml#L62
