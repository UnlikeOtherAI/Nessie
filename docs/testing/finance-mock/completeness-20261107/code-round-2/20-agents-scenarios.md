# Finance functional code review 20 — agent scenarios

Ten functional gaps remain in the 27 assigned pages. The ordinary file request
cannot finish; its editable scope and format do not reach its result; Download
does not produce a file; saved access choices do not affect local actions;
receipt approval ignores selection and does not update the saved category;
message approval does not commit its edited content; report requests describe an
outdated report; conversation handoffs can change the actor or reuse a previous
request; and Xero approval has no retained request or completion state.

These are frontend findings. They do not establish a production security breach,
an email delivery, a duplicate provider operation or financial posting.

## Ownership, source and method

- Owned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-8ab07261`.
- Owned branch: `t3/finance-functional-audit`.
- Starting HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- Product under review: **`2b95de5b0118f879d9f94ef9ac20a95d52c14790`** on
  `fix/finance-completeness-20261107`. Every product read uses `git show` at
  that SHA in the supplied coordinator worktree
  `C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107`.
  The newer starting checkout is not substituted for the target.
- RIO: `UnlikeOtherAI/receiptsinorder.com@8ab43b823902270d9e891396360b607b0309c3e1`,
  read from the supplied read-only local repository. The older proposal pin is
  not the comparison source.
- EZ: `mayswind/ezbookkeeping@ec335702d633074e8963a9a7e81123c910d73992`, read
  from the supplied read-only bare cache. Neither upstream was executed.
- Read the target AGENTS, Finance guide, delivery ledger, original four
  benchmark reports, original proposal/journey audit and prior L20 report.
  Fetched and read the internal Unslop skill before composing this report.
  Earlier browser claims in those reports are not this review's execution.
- Only this report and `admin/e2e/finance-mock/code-round-2/20/probe.mjs` are
  committed. No product source, generated data, shared documentation, dependency
  directory or other checkout was changed. No delegation, PR, merge or watch.

**Static proof** below means pinned handlers, reducers, projections and authored
nodes were traced. **Executed probe** means the pinned pure code was evaluated
in Node 24.19.0 on Windows Maxis. The probe reads git blobs into memory, erases
TypeScript types with Node's built-in eraser, links VM modules and calls the
actual transition/projection functions. Its only React substitute implements
`useSyncExternalStore` by reading the snapshot, to inspect the actual store's
team-retirement behavior. It does not render React or simulate a browser.

The reproducible command is:

```powershell
node --experimental-vm-modules admin/e2e/finance-mock/code-round-2/20/probe.mjs
```

External results:
`D:\BuildArtifacts\nessie\finance-completeness-20261107\code-round-2\20-agents-scenarios\probe-results.json`
and `probe-console.txt`. The JSON records the source SHA, host, runtime, every
assigned page's fields/actions, ten finding groups plus a C20-009 context
subcase, and supported behaviors. Its SHA-256 is
`79ad491481e5c58d920a177bc5893ed0ca0a21a95dd719ff6051d84e0662fd3f`.
The command exits zero when observations are collected; that is not an assertion
that the defects pass acceptance. `node --check` also passed.

No install, build, typecheck, package test, database, API, worker, Vite server,
browser, screenshots, native app, SSO or provider operation ran. There is no
visual approval. No helper process remains. The coordinator's 21 unit cases and
12 state-smoke journeys do not cover all the paths reported here.

## Implementation and benchmark contracts

The [approved proposal][proposal] promises explicit record/filter snapshots,
same-user permissions, review before external delivery and files in the owning
conversation. The [journey audit][journey] explicitly retains selected records,
actor, team, read access and delivery recovery. A finite chart or full-credit
example can meet that contract. A free input accepted and ignored cannot.

| Contract | Immutable implementation inspected | Applicable comparison and limits |
| --- | --- | --- |
| Requested export format is consumed; busy/error states have meaning | RIO [ExportDataCard.tsx:175–209][rio-format] passes the selected generic format to `onGenericDownload`; [ExportDetailPage.tsx:100–112][rio-download] uses that format. | Compare local selected-format consumption and recovery. Do not copy the export catalogue, subscription checks or backend endpoint. |
| File bytes correspond to the preview | EZ [DataExportDialog.vue:188–216][ez-format] derives serialized output from selected format/headers/data; [309–316][ez-save] creates a Blob and downloads it. RIO's ready state gates downloads in [ExportDetailPage.tsx:166–180][rio-ready]. | An existing local fixture can be downloaded through Nessie's shared contract. No production XLSX engine or real agent-generated export is claimed. |
| Approval acts on selected valid records | EZ [ImportDialog.vue:1338–1351][ez-selected] builds the action set from `valid && selected` and rejects selected invalid records. | Structural selection is the applicable semantic. EZ's import is not attributed a Nessie CFO conversation. |
| Corrected category updates detail and list, with failure rollback | RIO [ReceiptReviewPage.tsx:314–355][rio-category] includes the category in the patch and applies/restores detail/list state. | Compare local category/readback integrity. OCR, server revisions and backend persistence remain deferred. |
| Report export uses the report currently being reviewed | EZ [TransactionPage.vue:1228–1280][ez-report] exports the current analysis items/chart data. | Compare report snapshot and exclusions, not the size of EZ's chart inventory. |
| Rename changes the retained object and can be cancelled | EZ [tags/ListPage.vue:601–631][ez-tags] saves the edited tag and clears editing on cancel. | Nessie's finite three-record rename is sufficient; arbitrary tag groups/reordering are outside this assignment. |
| Repeated accounting delivery reuses an outcome identity | RIO [xero/exports.js:63–75][rio-xero-existing] checks an existing sync record; [153–164][rio-xero-key] passes a stable idempotency key. | Compare a retained local request/completion reference. Credentials, API calls, durable idempotency and live reconciliation remain backend work. |
| Agent choice, grants, approval and conversation source | [Proposal:38–45][proposal], [journey audit:38–53][journey]. | Nessie-authored capability, not an upstream chat feature. No upstream agent-grant enforcement or completed invoice-email implementation is asserted. |

All citations below resolve to the target SHA unless marked RIO or EZ. Short
implementation names mean files under `admin/src/components/features/finance/`.

**Common path traced for every page:** [MockFields:13–34][fields] calls
`runtime.field`; [FinanceMockScreen:100–117][screen-fields] supplies existing
screen fields and routes edits through `setFinanceSearch`; its
[non-search branch:18–23][search] stores `${screen}:${nodeId}`. Buttons and
interactive record rows call the actual `act(actions,nodeId)` callback, while
tabs use `navigate`. [FinanceMockScreen:69–99][screen-actions] calls
[applyFinanceCommand:9–29][transition], which commits authored flags, then the
four record reducers. [projectFinanceRecords:8–13][projection] applies the four
readback projections. No extra agent/export reducer exists.

Ordinary navigation retains this in-memory session. The only form checkpoints
are the explicit IDs in [mock-form-state:5–32][form]; none saves or discards an
assigned agent form. Back/Keep/Do not send navigate without rolling those drafts
back. Actual admitted-team generation changes reset state, fields, saved fields
and records in [mock-store:12–22][store]. The pinned probe executes that reset.
The fictional Switch team buttons navigate to authored scenarios; they do not
mutate UOA identity or constitute a live team/entitlement check.

[financeInventory:3–7][inventory] uses desktop financial content at both widths,
with the authored mobile context. All 27 probe coverage rows confirm that path.
Selective comparison of original mobile controls found no additional distinct
financial field/selection/action in these 27 pages. This is code coverage, not
phone rendering approval. Help/pane removal uses the shared host; it is not a
reason to restore prototype shortcuts or add a second assistant.

## Per-page functional code coverage

The matrix lists every assigned page. Shared Switch team and Help handling is
covered above; each row follows its own Back and financial actions. **F** means
an executed pinned-code failure, **S** static inspection, and **P** a supported
finite/local path. Reported results reached by direct projection are explicitly
identified; they are not claimed reachable from a blocked ordinary request.

| Page and authored capability | Field/action consumption and mutation | Ordinary readback, cancel/recovery and disposition | Findings / reference |
| --- | --- | --- | --- |
| [`agent_access`][a-access] — five CFO grants | `checkbox_1726` read, `1727` edit, `1728` attachments, `1729` files and `1730` connected tools write only fields. Save `button_1731` only opens Preferences. Open conversation `1732` sets actor/context/task. | All unchecked choices remain visually stored on reopen, including without Save; neither Save nor Back to Preferences commits/restores a grant checkpoint. Review, export and Xero actions still proceed. No invalid/grant-denied branch. **F** | C20-004; proposal agent parity. |
| [`agent_capabilities`][a-capabilities] — five task doors | No fields. `section_1627` → receipt proposal; `1633`, `1639`, `1651` → conversation; `1645` → file request. They do not set a selected task/context or enforce grants. | Back `button_8230` → CFO composer. Explanatory catalogue links exist, but navigating a capability does not establish operating it. The receipt link reopens the static proposal regardless of current selection. **S** | C20-004/005/009; proposal. |
| [`agent_chart`][a-chart] — finite travel chart | No fields. Preview `button_1710` opens `analysis_chart` (June–October, GBP, Travel, Main account/card). Change request `1711` only navigates. | The finite preview has table/source inspection and authored save/edit doors. Back `8350` returns Analysis. Changing request does not attach this chart's basis to the composer. Arbitrary natural-language chart generation is unclaimed. **P/S** | C20-009; EZ current-analysis export, authored chart. |
| [`agent_credit`][a-credit] — finite INV-014 credit | No fields here. Review `button_1904` → `invoice_credit_review`; Change `1905` → composer. £1,200 credit and historical £450 payment are fixed authored facts. | Review reaches the credit owner; this page does not post a refund/cash movement. Back `8871` returns credit editor. Change request loses invoice/amount/reason context rather than handing it to the composer. **P/S** | C20-009; proposal separate obligation/payment records. |
| [`agent_denied`][a-denied] — read denial recovery | No fields/mutation. Choose access `button_1735` → grants; different records `1736` → Receipts. | Back `8410` → composer. It is a truthful isolated denial example, but saved unchecked grants never select it; inbound ordinary grant checks are absent. Direct/catalog entry is not enforcement. **S** | C20-004; proposal. |
| [`agent_export`][a-export] — file scope and format | `select_1671` and `input_1672` store drafts. Create `button_1675` only opens Running; no request, selection, format, status or file record is created. | Back `8269` and Change scope `1676` return to composer without carrying these edits into task/context. Reopen retains draft controls; result/preview still use original workbook. Blank/unsupported format and empty selection have no local validation. **F** | C20-001/002/009; RIO/EZ format contracts. |
| [`agent_export_done`][a-done] — ready attachment | No fields/mutation. `section_1689` opens `agent_file`; another format `1690` → composer; sources `1691` → ready queue. | Result is a fixed two-row Excel statement, not derived from scope or current records. Back `8298` → composer. Ordinary Create cannot reach it after shortcut removal. Source door does not carry a request snapshot. **F/S** | C20-001/002; RIO ready gate, EZ output data. |
| [`agent_export_failed`][a-failed] — retry same file request | No fields. Retry `button_1705` only navigates to Running; review `1706` → ready queue. | No request identity/selection/progress was retained to retry. Back `8337` → composer. Finite failed state can be inspected directly, but no normal request reaches it, and retry has the same dead end. **F/S** | C20-001/002; authored retained-selection/retry. |
| [`agent_export_running`][a-running] — progress/reopen | No fields. Indeterminate `progress_1678` reads no job/status. Return `button_1681` → Overview; Back `8282` → composer. | No timer, state reducer, ordinary check-result control or destination resolver finishes it. The removed File ready reviewer shortcut was the outgoing ready edge. Reopening Request a file returns a new-looking request form, not this request's progress. **F** | C20-001; authored same-request progress. |
| [`agent_file`][a-file] — workbook preview | No fields. `table_2399` has fixed Harbour/OfficeLab rows. Download `button_1696` only opens `agent_file_downloaded`. Return `1697` and Back `8311` → ready result. | Download passes no Blob/name/MIME to the shared viewer or saver; `_downloaded` does not match the only `_download` interception. Preview ignores corrected/deleted OfficeLab and changed scope/format. **F** | C20-002/003; EZ Blob export, shared attachment contract. |
| [`agent_file_downloaded`][a-downloaded] — file outcome | No fields/mutation. Return `button_1700` → file; continue `1701` → composer; Back `8324` → file. | Cleaned content is the filename. No download was attempted, so there is no error/retry or artifact to reopen. Copy cleanup works; the file capability does not. **F** | C20-003; 04-009 copy fixed separately. |
| [`agent_personal`][a-personal] — PA request | `textarea_2507` writes draft; Send `button_2508` sets PA and copies nonempty message to `finance_task`; Change `2509` → picker. | Nonempty Czech message reads back correctly in Received with PA Back/Continue. Empty Send reuses the previous request. Back `10432` → Overview; cancelling picker switches to CFO. No agent-form discard checkpoint. **P/F** | C20-009; proposal actor/context parity. |
| [`agent_picker`][a-picker] — select existing actor | No fields. CFO `section_2497` sets CFO; PA `2503` navigates to PA composer but sets no actor until Send. | Back `button_10419` unconditionally sets CFO and opens CFO composer even when opened from PA. Draft text is not transferred between screen-scoped composers; the source task is not attached on missing-context handoffs. **F/S** | C20-009; authored actor-preserving handoff. |
| [`agent_received`][a-received] — read request/actor/context | No fields. `paragraph_8895/8897/3132` bind actor/task/context. Conditional Back `3487/3488` and Continue `3136/3137` choose CFO/PA composer. | Correct for a nonempty basic send. It shows a stale task after empty Send; report send comes here with incomplete report context. Back after report send goes to generic composer, not report question. No durable/live reply is claimed. **P/F** | C20-008/009; 04-001 send now exists. |
| [`agent_reminder`][a-reminder] — INV-013 message approval | Subject `input_2459`, optional replacement `textarea_2939` write fields. Send `button_2462` only navigates `reminder_sent`. | No subject/body is copied into a sent decision or invoice history. Empty replacement has no explicit suggested-body consumption. Keep unsent `2463` and Back `10369` return overdue invoice; drafts remain. Reopen still says unsent and offers original Send; no completed request/retry identity. **F** | C20-007; Nessie-authored explicit message review. |
| [`agent_report_request`][a-report] — current report question | `input_3145` draft is consumed by added `finance-send-report`; handler sets CFO/task and a fixed period/team/currency context. Sources `3147` → general Transactions; Return `3148`/Back `11654` → income report. | Sending is repaired. After dated-rate save, report changes but `paragraph_3144` still claims the old exclusion/totals; received context omits conversion/inclusion facts. Source list has no report snapshot. Blank question is accepted. **P/F** | C20-008; 04-001 fixed-by-code, 04-002 follow-on; EZ current report. |
| [`agent_request`][a-request] — CFO request and task doors | `textarea_1615` draft; Send `button_1914` copies nonempty task and sets CFO. Change agent `2505`, Review `1616`, File `1617`, Chart `1618`, Capabilities `1619` navigate to authored pages. | Nonempty typed task/previously supplied context reads back. Empty Send succeeds with prior task. Task doors do not consume the typed message or validate/capture the associated scope. Back `8211` → Overview. Finite task doors are not model intent routing. **P/F** | C20-001/005/009; proposal. |
| [`agent_result`][a-result] — partial category result | No fields/mutation. Eurotrain `button_1664` → FX receipt; OfficeLab `1665` → review; Continue `1666` → composer. | Result says Office supplies even when saved record remains Travel. Eurotrain unchanged is a finite authored conflict outcome, not an actual revision check. Back `8256` reopens original unapplied proposal and Apply again. **F** | C20-006; RIO patch/readback. |
| [`agent_review`][a-review] — selected receipt proposal | No fields on page. Current/proposed `table_1656` and three-selected claim are static. Apply `button_1659` sets only `office_category_saved=true`; Change `1660` → composer; Keep `1661` → Receipts. | Upstream bulk checkboxes are not read. Saved category record is not changed; stale Current stays Uncategorised on ordinary reopen. Back `8243` → bulk selection. Keep does not mutate the record, which is correct cancellation behavior. **F/P** | C20-005/006; EZ selected-set and RIO mutation contracts. |
| [`agent_review_queue`][a-queue] — current review queue | No fields. Conditional `paragraph_4180–4187` read status flags. Apply variants `button_4188/4189/4191` all set only the OfficeLab flag, even when just Eurotrain/Internet is pending. | Readiness filtering is real; completed OfficeLab can disappear. Parent `stack_4185` correctly gates the email purchase on the kept-separate decision. Applying remaining Travel/Utilities suggestions changes no corresponding category record. Keep `4194`/Back `11680` → queue without mutation. **F/P** | C20-006; journey final current-queue promise. |
| [`agent_send`][a-send] — INV-015 reviewed email | `input_1715` textarea writes draft only. Send `button_1717` sets `invoice_015_sent=true`; no body snapshot/history. Do not send `1719` and Back `8363` → issued invoice. | Sent flag reads back on invoice; actual edited content does not read back in a sent message. Back from Sent reopens original “nothing sent yet” approval with Send active. Do not send retains draft but changes no sent flag. **P/F** | C20-007; authored message approval, 03-003 recovery separate. |
| [`agent_sent`][a-sent] — sent outcome | No fields. Open client `button_1722` → Clients; Return invoice `1723` → issued invoice. | Static recipient/unpaid result; ordinary send sets the sent flag, but outcome has no message body. Back `8380` → active send approval. Lost-response check now sets sent state through `business-record`; this narrow repair is supported. **P/F** | C20-007; 03-003 fixed-by-code. |
| [`agent_tags`][a-tags] — three-record finite rename | No fields. Apply `button_3568` sets `travel_tag='Work travel'`; Keep `3567` and Back `11667` → Tags without mutation. `table_3566` names all three sources. | Tags, filtered list and Train/Bus/Taxi details bind that same state; probe verifies all. Amounts/categories do not change. Reapplying is idempotent. Proposal text remains the finite old→new wording after Back; not counted as another mutation defect. **P** | EZ tag save; prior 04 supported rename. |
| [`agent_xero`][a-xero] — reviewed draft bill | No fields. `paragraph_2515` is fixed £100+£20=£120. Create `button_2517` only navigates success. Keep `2518` and Back `10445` → linked receipt. | Saved £105+£21=£126 correction is ignored. No request/source revision/reference/outcome is written. Reopen offers Create again. It correctly creates no local cash movement, but cannot establish once-only draft semantics. **F/P** | C20-010; RIO stable delivery identity. |
| [`xero_delivery_failed`][a-xero-failed] — rejected request | No fields/mutation. Reconnect `button_3182` → reconnect; Review `3174`, Return `3175` and Back `11758` → reviewed Xero request. | Copy promises retained OL-1082 request, but there is no request to retain or failed status. Reconnect returns to the same create form. Direct state is inspectable; normal Create has no failure branch. **S** | C20-010; authored recovery, L20-005 still layout-open. |
| [`xero_delivery_uncertain`][a-xero-uncertain] — reconcile outcome | No fields. Check `button_3165` only opens success; Return `3166` and Back `11719` → Xero approval. | Check writes no reference or completion. After it, normal approval still offers Create. It cannot distinguish original completion from a fresh request. No actual provider retry/duplicate was executed. **F** | C20-010; RIO existing-sync check. |
| [`xero_draft_reconnect`][a-reconnect] — same-connection recovery | No fields. `paragraph_3183` names existing Apps/provider sign-in; Restored `button_3184` and Back `11797` both → Xero approval. | No actual Apps doorway, connection operation or local request-state transition is performed. Live sign-in is deferred; local retained scope/status is still missing. Do not implement credentials here or call navigation a provider reconnection. **S** | C20-010; existing Apps ownership from proposal/journey. |

## Ranked findings

P1 blocks a supported ordinary task or contradicts the decision being approved.
P2 loses context or repeats a prior request during recovery. These ranks concern
this local interface, not real money or external authority.

| Triage order | Finding | Severity |
| --- | --- | --- |
| 1 | C20-001 — file request cannot finish | P1 |
| 2 | C20-004 — saved access choices do not gate actions | P1 |
| 3 | C20-005 — selected receipts ignored | P1 |
| 4 | C20-006 — category approval contradicts saved record | P1 |
| 5 | C20-002 — export scope/format ignored | P1 |
| 6 | C20-003 — download produces no bytes | P1 |
| 7 | C20-007 — reviewed message content not committed | P1 |
| 8 | C20-010 — Xero request/source/completion absent | P1 |
| 9 | C20-008 — report question uses old result | P2 |
| 10 | C20-009 — conversation recovery changes actor/task | P2 |

### C20-001 — P1 — ordinary file creation is permanently running

**Static proof + executed probe.** The authored Create action
[`agent_export/button_1675`:96–105][a-export-create] contains navigation only.
[Transition:9–29][transition] and its four reducers create no file job or status.
The only presented Running controls are `button_8282` Back → composer and
`button_1681` Return to Finance → Overview. `progress_1678` is indeterminate and
reads no request state. [Presentation:7–14][presentation] deliberately removes
the prototype-only section containing File ready; that removal is correct.
There is no ordinary replacement completion/recovery path.

**Failure:** Reports → Ask agent for a report/export → Create this file ends at
`agent_export_running`; session is unchanged. Leave and return through Request
a file: there is no retained request to reopen. Direct failure → Retry also
ends there. Directly projecting Ready in a probe does not complete this flow.

**Smallest frontend fix:** create one local request with a finite supported
status transition and an ordinary result/check doorway in its conversation.
Retry and revisit must resolve the same request, with completion terminal.
Do not restore reviewer-state selectors or introduce a new Exports section.

**Impact / prior mapping:** all six file/result/preview pages are affected.
This is newly exposed by removal of the state selector; 04's old export
walkthrough used that selector and did not certify a real completion mechanism.
Related L20-008 only concerns removal of its leftover divider, not this fix.
No backend job runner, model invocation or provider is required.

### C20-002 — P1 — export scope, format and records never become the request

**Static proof + executed probe.** [`select_1671/input_1672`:70–84][a-export-fields]
accept Records and Requested format/columns. [Search:18–23][search] stores them
as local fields. No reducer reads either; [records:13–31][records] has no export
selection/request/file record. Ready `paragraph_1683` and preview `table_2399`
are unchanged authored data, and all four projections leave them unchanged.

**Failure:** choose All matching transactions and enter `CSV: reference only`.
Create stores both strings but commits no request. Directly inspect the existing
Ready/Preview outcome: it still claims `ready-receipts-november.xlsx`, two Ready
receipts and seven fixed columns. Setting the existing receipt-deletion state
also leaves OfficeLab in that preview. Corrected fields and newly Ready sources
cannot affect it. Failed → Review selected records opens a current ready queue,
not the request selection it says was retained.

**Expected / smallest frontend fix:** snapshot the explicitly chosen local
record IDs, filters, original currency/date basis and supported format/columns
when Create is pressed. Derive the included rows, exclusions and preview from
that same snapshot. Reject unsupported/empty choices locally, or expose finite
supported choices whose results actually match. A free format field cannot
silently approve a different output. This does not require interpreting intent
with keyword heuristics or implementing every upstream exporter.

**Impact / prior mapping:** C20-001 blocks normal observation of the outcome;
repairing progress alone exposes this independent data defect. Related 04-009
was copy removal, not selected-data semantics. RIO/EZ format/output contracts
apply; no durable export history or financial API is requested.

### C20-003 — P1 — Download file only changes routes

**Static proof + executed probe.** [`agent_file/button_1696`:95–104][a-file-download]
navigates to `agent_file_downloaded`. The only real file interception is
[FinanceMockScreen:75–85][screen-download], which requires a target ending in
`_download` and an image. This target ends in `_downloaded`; the workbook screen
also has no original-image Blob to reuse. It falls through to navigation.

**Failure:** Preview → Download file produces the filename-only result with
zero session mutation and no call to the shared viewer/saver. There is no file
artifact, busy state, failure or retry. The cleaned label is not a download.

**Smallest frontend fix:** supply the supported local attachment's real fixture
bytes, correct filename/MIME and owning request to
[AttachmentViewer:33–39,89–99][attachment], using its `localBlob` and the existing
team-bound saver. A fixture CSV can be a finite supported result; do not label
CSV bytes `.xlsx`. Preserve failure/retry and retire the attachment on real
team-context change. [LocalAttachmentPreview:14–25][local-preview] already
revokes local URLs. No new file service or provider-generated workbook required.

**Impact / prior mapping:** 04-009's implementation copy is fixed-by-code in
[presentation-copy:5–10][copy]. This is a separate missing functional action,
related to 01-008/L07's shared-original contract without claiming that their
original-download repair fixes this workbook path. No native export was run.

### C20-004 — P1 — saved local agent access never gates an action

**Static proof + executed probe.** All five authored grants at
[`agent_access`:75–132][a-access-grants] store only per-screen fields.
`button_1731` has no save reducer; [form checkpoints][form] include no grant
scope. Neither [transition][transition] nor the record reducers read these
fields. The only denial screen has no branch from those choices.

**Failure:** uncheck all five, Save access, Open conversation. Apply receipt
changes still returns `agent_result`, file creation still returns Running and
connected-tool Create still returns Xero success. Saving false and returning
without Save have the same control effect: none. Local `savedFields` is empty.

**Smallest frontend fix:** commit actor-scoped fictional grants; gate local read,
attachment/file and mutation proposals with those grants and the scenario's
current-user entitlement. Deny before displaying protected local record data;
let denial recovery recheck the committed choice. Give Save and Back distinct
draft/checkpoint semantics. Do not create identity, membership or server grant
authority. Production tool authorization remains deferred.

**Impact / prior mapping:** 04's “checkbox retained on reopening” observation is
true but insufficient; it did not claim actual tool enforcement. This is not a
live security finding. It affects the advertised behavior of assigned Access,
Denied, Capabilities and approval/file surfaces. Real view-only authored
`readonly_agent` retains its restricted return doors; no escape through that
specific path is claimed.

### C20-005 — P1 — receipt proposal ignores the actual checkbox selection

**Static proof + executed probe.** Dependency entry point
[`receipt_bulk/checkbox_543–545,button_546`:75–111][a-bulk] stores three checked
fields through the shared setter. Ask agent only navigates to `agent_review`.
The receiving [`paragraph_1654/table_1656`:51–88][a-review-proposal] always names
three selected receipts and proposes OfficeLab/Eurotrain. The transition has no
selection snapshot or empty-selection check.

**Failure:** uncheck all three and Ask agent about these 3. Proposal still
reviews all three and enables the two-category approval. Unchecking just
OfficeLab also leaves OfficeLab in the proposed action set. The probe executes
the zero-selection path, rather than inferring it from an unchanged label.

**Smallest frontend fix:** pass selected receipt IDs as structural data into
the proposal; derive candidate/current/proposed rows and the action count from
that exact set; refuse an empty set. Keep/Back must retain the person's checked
choices without granting permission or setting categories. Reuse the same
snapshot for a selected-receipts export.

**Impact / prior mapping:** shared with the receipt-bulk owner; coordinator
should deduplicate a corresponding upstream-selection finding there. No
existing 01-/04- finding in the delivery ledger covers this specific ignored
selection. L20-001 concerns rendering its rows, not which records are acted on.
EZ's selected-valid-set code supports the comparison; no model selection logic
or receipt backend is requested.

### C20-006 — P1 — category approval changes a flag but leaves the saved category

**Static proof + executed probe.** [`agent_review/button_1659`:98–112][a-review-apply]
sets `office_category_saved`. The receipt reducer only changes the actual
`records.office.category` through [receipt save IDs:5–31][receipt-record]; this
approval ID is absent. The review and result read fixed prose/table values.
Queue Apply IDs `4188/4189/4191` all set the same OfficeLab flag, including when
only Eurotrain or Internet is pending. No corresponding category field is read
or written.

**Failure:** save OfficeLab category Travel through its actual editor; Apply
agent's Office supplies proposal. Result says Office supplies; actual record
remains Travel. Opening the receipt reads Travel, and reopening the proposal
still calls Current Uncategorised. With `office_ready=true`, the visible
Eurotrain Apply still changes no category records. Existing partial-result
copy about Eurotrain conflict is not a general conflict/revision check.

**Smallest frontend fix:** commit the approved record IDs/categories through
the same local category mutation used by human editing; retain the prescribed
Eurotrain conflict as an explicit per-record outcome. Derive current/proposed
and completed result from that outcome. Queue suggestions must address their
own records; after a completed approval, Back must not show the old proposal
as unapplied. Preserve Ready separately from category, cash and reconciliation.

**Impact / prior mapping:** related to 01-003's cross-surface corrections, but
the human save/readback repair does not fix agent approval. Coordinate the
shared category mutation once. The queue's parent `stack_4185` correctly guards
the kept-separate email branch; retain that predicate and its nested Ready
check. No extra duplicate-visibility finding is counted.

### C20-007 — P1 — edited send/reminder content never becomes a sent decision

**Static proof + executed probe.** [`agent_send/input_1715,button_1717`:70–102][a-send-message]
allows edited body then sets only `invoice_015_sent`. No transition/reducer
reads `agent_send:input_1715`. [`agent_reminder`:55–99][a-reminder-message]
similarly accepts Subject and optional replacement, but Send only navigates.
Reminder changes neither records nor state. No assigned sent outcome or history
reads those draft keys. [Records:13–20][records] has no sent-content record.

**Failure:** replace invoice body; Send; inspect Sent/client/invoice paths.
The local result contains recipient/filename but no approved body to inspect.
For reminder, change both Subject and replacement body; Send yields the same
fixed result with no committed decision. Returning to the reminder still
announces unsent. Sent Back `button_8380` reopens active original approval with
Send available and “nothing sent yet.” No provider email was sent by this test.

**Smallest frontend fix:** commit the reviewed local recipient, subject,
effective body, exact attachment/invoice variant and outcome under one request.
Empty reminder replacement explicitly uses the suggestion. Show that content
through its existing conversation/history and resolve completed Back to that
decision. An intentional resend can be an explicit new action. Keep unsent/Do
not send must preserve or discard the draft deliberately without committing it.
No mailbox service or external send required.

**Impact / prior mapping:** 03-003's uncertain-send handler now sets the sent
flag and issued summary; that narrow repair is supported, not reopened here.
It does not establish message-content consumption or completed-step recovery.
L20-002's metadata layout remains a separate issue. No double delivery or
financial movement is claimed.

### C20-008 — P2 — report conversation describes a superseded report

**Static proof + executed probe.** [report-record:78–88][report-conversion]
correctly includes the dated €29 conversion in `report_income`. But
[`agent_report_request/paragraph_3144`:51–56][a-report-summary] remains the fixed
£1,008 spending / −£558 difference / excluded-Euro summary.
[report-record:9–15][report-send] copies the question but attaches only a fixed
period/currency string, with no inclusion set/rate/exclusions or report totals.
The source-door action opens Transactions without report scope.

**Failure:** Save offered EUR→GBP 0.87 rate. Report shows £1,033.23 spending,
−£583.23 difference and €29 included at £25.23. Ask about that report: page
claims the entry is excluded and repeats old totals. Send the question: received
context carries neither the rate nor the corrected inclusion set. Back opens
generic CFO composer, losing the report-question owner.

**Smallest frontend fix:** share a local report result/snapshot between report,
question, received context and source list, including period/date basis,
currencies, exclusions and conversion provenance. Retain the explicit return
owner. Reject empty questions locally. No arbitrary report engine or live model
reply is needed.

**Impact / prior mapping:** 04-001 is fixed-by-code: the added button and handler
consume the typed question and reach Received. 04-002's default report-rate
recovery also works in this probe. This is the newly exposed stale downstream
snapshot, not another count of either fixed missing action. EZ exports its
current result, which is the relevant invariant.

### C20-009 — P2 — conversation recovery changes actor or reuses an old task

**Static proof + executed probe.** [`agent_picker/button_10419`:29–41][a-picker-back]
always sets CFO and navigates to CFO composer. The caller can be Personal
assistant. [transition:17–21][message-copy] only replaces `finance_task` when
the current field is nonempty; it still completes navigation for an empty send.
Context changes are authored action data, not inferred by the model.

**Failure A:** PA sends “Explain this selected original”; Change agent; Back.
Actor becomes CFO and the CFO composer opens without a deliberate actor choice.
**Failure B:** clear the PA message and Send. Received repeats the prior
“Explain this selected original” as the new requested action. On an initial
empty send it instead shows the default “Ask about Finance.”

**Related context subcase:** Change request on `agent_chart/button_1711` and
`agent_credit/button_1905` only navigates. Starting from a fresh session, both
arrive with `No records selected · Studio team`, without their chart or INV-014
basis. The capability links likewise do not set a chosen task. This is an
explicit handoff-data omission, not a demand for deterministic interpretation
of arbitrary chat or for every free question to generate a new chart.

**Smallest frontend fix:** retain originating actor, owning page, explicit
record/report IDs and draft separately from a submitted request. Picker Cancel
returns to its opener without mutation; actual choice carries its context and
draft. Empty Send stays in the composer with a local error. Change request seeds
the explicit existing task/context. Existing nonempty CFO/PA sends and their
actor-specific received Back/Continue must keep working.

**Impact / prior mapping:** related to the journey audit's repaired actor/task
handoffs; L20-006 concerns their display identity, not cancellation behavior.
No production agent identity or conversation store is introduced.

### C20-010 — P1 — Xero approval has no retained source/request/completion

**Static proof + executed probe.** [`agent_xero/paragraph_2515,button_2517`:51–77][a-xero-request]
uses fixed OfficeLab amounts and navigation only. All four record reducers
ignore Create, failed-return, reconnect-return and Check IDs. The resolver
does not recognise a completed Xero request.
[`receipt_xero_sent/paragraph_2521–2522`:76–84][a-xero-result] claims an existing
delivery reference, but no action stores one. Check
[`xero_delivery_uncertain/button_3165`:58–67][a-xero-check] only navigates success.

**Failure:** save a coherent correction £105 net + £21 tax = £126 through
the receipt editor. Xero approval/result still use £100+£20=£120. Create changes
no state. After Check existing outcome, normal return/reopen still exposes
Create draft bill; there is no identity linking those steps. Failed/reconnect
screens cannot prove that source, connection or reviewed request survived;
normal Create has no failure/uncertain branch to enter them.

**Smallest frontend fix:** make an explicit local reviewed request containing
the current saved source ID/revision, original attachment, values, destination
connection reference and stable request identity. Finite failed/uncertain/
confirmed outcomes update it; Check resolves that request and completion
reopens its result. Return from the existing Apps connection flow preserves it.
If the source changes after approval, require a new review rather than silently
rewriting an approved snapshot. Keep in Nessie only changes no request/cash.

**Impact / prior mapping:** new functional finding, adjacent to L20-005's
failure-action order and the original reviewed-delivery recovery promise.
RIO's stable sync lookup/key is a semantic reference, not permission to copy
provider services. No bank movement is created by these target actions; preserve
that correct separation. No real Xero connection, duplicate bill, API request
or provider idempotency verification was performed.

## Existing findings and supported capabilities

The ledger's 179 existing IDs remain coordinator-owned. These dispositions are
code-only assessments at the exact target; they do not close visual/manual
verification requirements or silently rewrite the ledger.

| Prior ID | Target disposition and reason |
| --- | --- |
| 04-001 | **Fixed-by-code, pinned probe:** `projectReportRecord` adds Send and the reducer consumes `input_3145`; typed request reaches Received. C20-008 concerns stale context after that repair. |
| 04-002 | **Fixed-by-code for offered dated rate, pinned probe:** £25.23 added; £1,033.23/−£583.23 read back on report. No claim all editable rate permutations work. |
| 04-009 | **Fixed-by-code for assigned copy:** exact preview/download replacements in `finance-presentation-copy:5–10`. C20-003 remains a functional file gap. |
| 03-003 | **Fixed-by-code, pinned probe:** uncertain-send `button_3159` sets `invoice_015_sent=true`, issued state/summary in [business-record:21–24][business-recovery], then opens Sent. No broader invoice variant or provider claim. |
| 01-003 | **Partly repaired code observed:** actual receipt editor save is used by this probe and shared `records.office` reads it. Agent category approval still bypasses it (C20-006). Entire receipt-family status belongs to owner 01. |
| 01-008 / L07-002 | **Not re-opened wholesale:** target's original-image `_download` path uses local Blob/shared viewer. It does not match workbook Download (C20-003). All original variants remain outside this assignment's verification. |
| L20-001 | **Partial-by-code, visually unverified:** canonical desktop body uses DataTable, grouping and horizontal seven-column workbook. Queue remains conditional prose. No phone visual approval. |
| L20-002 | **Still open by code:** send still uses Field/Value table and conversation labels remain separate paragraphs; no KeyValueList mapping. Functional content issues are C20-007/009. |
| L20-003 | **Shared-control repair present, visually unverified:** MockFields uses FormField/Input/Select/Textarea/Checkbox; MockNodes uses shared actions/rows/table. This does not establish input consumption. |
| L20-004 | **Still open by code:** these compact agent tasks remain normal route pages; no shared Dialog owner was added for them. No new layout finding counted here. |
| L20-005 | **Still open by code:** reconnect node remains before warning in authored failure body; presentation does not reorder it. C20-010 is a different request-state problem. |
| L20-006 | **Partial-by-code, visually unverified:** agent headers now use IdentityTile, but picker rows have no shared leading actor tile, and current actor state can be changed by cancellation (C20-009). |
| L20-007 | **Repair present for these amounts, visually unverified:** numeric table projection in MockNodes:98–105 right-aligns both money columns and numeric strings. It uses value-shape inference rather than explicit column metadata; no numeric/precision behavior is thereby certified. |
| L20-008 | **Fixed-by-code, visually unverified:** presentation:8–11 removes the divider immediately before the exact removed reviewer section. Its removal does not solve file progress (C20-001). |
| Other 01-/02-/03-/04-/Lxx ledger items | **Unverified outside this ownership.** Read as context; no whole-area fixed/failed claim is made from this report. Shared selection/category/file fixes should be integrated once and cross-linked. |

Supported behavior that should survive the fixes:

- **Executed pinned code:** nonempty Czech CFO and PA messages preserve the
  supplied task, actor and received readback; received conditional Back/Continue
  selects the matching composer. No live response is claimed.
- **Executed pinned code:** Business travel → Work travel updates Tags, tagged
  transactions and all three Train/Bus/Taxi detail bindings. Repeated Apply is
  idempotent and Keep is non-mutating; amounts/categories remain independent.
- **Executed pinned code:** actual `retireTeamContent()` advances the generation
  and clears the local PA draft; `mock-store` resets records and state too. This
  is not an SSO/UOA or installed-native verification.
- **Static proof:** finite chart preview leads to its table and October sources;
  credit preparation leads to the existing credit reviewer rather than creating
  a second payment; Keep/Do not send actions do not mark sent or move cash.
- **Static proof:** category suggestions do not mark a receipt Ready; Xero draft
  and invoice-send paths do not add ledger movements. Keep that separation when
  adding local decisions.
- **Static proof:** the read-only receipt explanation retains its own restricted
  Back/return doors. Section superuser rollout, shared Help/global automatic
  assistant and WebMCP are unchanged by this report and were not re-certified.

Deferred production work is real agent execution, durable server persistence,
current-user/tool authorization, provider sign-in, external delivery, financial
posting and durable request idempotency. None is a prerequisite for repairing
the local false outcomes above. Extra upstream chart/format catalogues, tag
groups, passwords, identities, subscriptions, payroll, tax filing and new CRM
are not applicable requirements.

Any added Nessie controls and local errors need all seven supported languages;
the approved imported English financial content remains English. None of these
fixes needs a global reset, reviewer state selector, catalogue, new assistant,
new identity store or native build.

[proposal]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/README.md#L18-L45
[journey]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/journey-audit.md#L38-L53
[rio-format]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/components/features/ExportDataCard/ExportDataCard.tsx#L175-L209
[rio-download]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/ExportDetailPage.tsx#L100-L112
[rio-ready]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/ExportDetailPage.tsx#L166-L180
[rio-category]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/ReceiptReviewPage.tsx#L314-L355
[rio-xero-existing]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/services/xero/exports.js#L63-L75
[rio-xero-key]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/services/xero/exports.js#L153-L164
[ez-format]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/components/desktop/DataExportDialog.vue#L188-L216
[ez-save]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/components/desktop/DataExportDialog.vue#L309-L316
[ez-selected]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/transactions/import/ImportDialog.vue#L1338-L1351
[ez-report]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/statistics/TransactionPage.vue#L1228-L1280
[ez-tags]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/tags/ListPage.vue#L601-L631
[fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/MockFields.tsx#L13-L34
[screen-fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceMockScreen.tsx#L100-L117
[screen-actions]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceMockScreen.tsx#L69-L99
[screen-download]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceMockScreen.tsx#L75-L85
[transition]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-transition.ts#L9-L29
[message-copy]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-transition.ts#L17-L21
[projection]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-record-presentation.ts#L8-L13
[records]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-records.ts#L13-L31
[search]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-search.ts#L18-L23
[form]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-form-state.ts#L5-L32
[store]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-store.ts#L12-L22
[inventory]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-inventory.ts#L3-L7
[presentation]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-presentation.ts#L7-L14
[copy]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-presentation-copy.ts#L5-L10
[receipt-record]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/receipt-record.ts#L5-L31
[report-send]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/report-record.ts#L9-L15
[report-conversion]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/report-record.ts#L78-L88
[business-recovery]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/business-record.ts#L21-L24
[attachment]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/shared/AttachmentViewer.tsx#L33-L99
[local-preview]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/shared/LocalAttachmentPreview.tsx#L14-L25
[a-access]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_access.yaml#L75
[a-capabilities]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_capabilities.yaml#L49
[a-chart]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_chart.yaml#L49
[a-credit]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_credit.yaml#L49
[a-denied]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_denied.yaml#L49
[a-export]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_export.yaml#L70
[a-done]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_export_done.yaml#L51
[a-failed]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_export_failed.yaml#L49
[a-running]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_export_running.yaml#L51
[a-file]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_file.yaml#L55
[a-downloaded]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_file_downloaded.yaml#L49
[a-personal]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_personal.yaml#L61
[a-picker]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_picker.yaml#L29
[a-received]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_received.yaml#L29
[a-reminder]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_reminder.yaml#L55
[a-report]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_report_request.yaml#L51
[a-request]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_request.yaml#L49
[a-result]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_result.yaml#L51
[a-review]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_review.yaml#L51
[a-queue]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_review_queue.yaml#L51
[a-send]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_send.yaml#L70
[a-sent]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_sent.yaml#L29
[a-tags]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_tags.yaml#L51
[a-xero]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_xero.yaml#L51
[a-xero-failed]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/xero_delivery_failed.yaml#L51
[a-xero-uncertain]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/xero_delivery_uncertain.yaml#L51
[a-reconnect]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/xero_draft_reconnect.yaml#L51
[a-export-create]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_export.yaml#L96-L105
[a-export-fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_export.yaml#L70-L84
[a-file-download]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_file.yaml#L95-L104
[a-access-grants]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_access.yaml#L75-L132
[a-bulk]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_bulk.yaml#L75-L111
[a-review-proposal]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_review.yaml#L51-L88
[a-review-apply]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_review.yaml#L98-L112
[a-send-message]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_send.yaml#L70-L102
[a-reminder-message]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_reminder.yaml#L55-L99
[a-report-summary]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_report_request.yaml#L51-L56
[a-picker-back]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_picker.yaml#L29-L41
[a-xero-request]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/agent_xero.yaml#L51-L77
[a-xero-result]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/receipt_xero_sent.yaml#L76-L84
[a-xero-check]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/xero_delivery_uncertain.yaml#L58-L67
