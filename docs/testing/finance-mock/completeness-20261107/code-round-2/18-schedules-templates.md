# Finance code review 18: schedules and templates

Ten functional finding groups remain at the assigned target. The most serious are a rent save that repairs a different schedule, pause decisions that disappear on reopening, unconsumed recurrence choices, and a missed-entry success that creates no inspectable movement. The existing schedule unit test exercises a pause button hidden in the default state.

This is a source audit with bounded execution of the pinned pure reducers and projections. It is not visual approval or browser acceptance. All 25 assigned pages have a disposition below.

## Ownership and revisions

| Item | Exact value |
| --- | --- |
| Owned worktree | `C:\Users\ondre\.t3\worktrees\Nessie\t3-4f6b5b03` |
| Owned branch | `t3/finance-functional-code-review-5` |
| Starting HEAD | `fb8e7bf570c6b24706d88ebfc86517765ef3ba50` |
| Reviewed product revision | `2b95de5b0118f879d9f94ef9ac20a95d52c14790` on `fix/finance-completeness-20261107` |
| Read-only product repository | `C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107` |
| Receipt benchmark | `UnlikeOtherAI/receiptsinorder.com@8ab43b823902270d9e891396360b607b0309c3e1`, read-only `C:\Users\ondre\Projects\receiptsinorder.com` |
| Bookkeeping benchmark | `mayswind/ezbookkeeping@ec335702d633074e8963a9a7e81123c910d73992`, read-only bare cache `<product repository>\.artifacts\benchmarks\ezbookkeeping.git` |
| Probe environment | Maxis, Windows, Node `v24.19.0`; no third-party dependencies |
| Owned probe | `admin/e2e/finance-mock/code-round-2/18/probe.mjs` |
| External result | `D:\BuildArtifacts\nessie\finance-completeness-20261107\code-round-2\18-schedules-templates\results.json` |

Every product and benchmark read used `git show <revision>:<path>` or immutable tree/grep operations. The newer report-worktree base was never substituted for the target. The probe loads the target TypeScript modules directly from Git into memory through Node's module hooks and built-in type erasure. It does not copy modules into a dependency directory, import mutable coordinator files, or run the coordinator's tests. Its result records the exact revision and SHA-256 of each loaded source. No checkout was created or switched.

Read: target `AGENTS.md`, Finance mock guide, delivery ledger, all four original benchmark reports, the previous `layout/18-schedules-templates.md`, Finance proposal and journey audit, and the assigned desktop/phone authored sources. The report follows [Unslop](https://github.com/UnlikeOtherAI/nessie-skills/blob/main/skills/unslop/SKILL.md), fetched through `gh api` before composition. No ChatterBox tools were exposed. No subdelegation was used.

## Evidence and approved capability mapping

**Static** means the code path was inspected. **Probe** means the actual pinned pure function was executed by the owned script. Neither means React, a browser, an upstream application, SSO, a scheduler, a provider or a native app was executed. P1 denotes an advertised task producing a contradictory or missing result; P2 denotes lost scope or a recovery/control gap in this frontend. It does not imply real money loss.

The approved [proposal][proposal] gives ezBookkeeping the recurrence/transaction inventory role; the [journey audit][journey] fixes the two benchmark pins and requires rent replacement decisions to survive ordinary reopening. RIO is a receipt/evidence comparison, not a claimed recurrence engine. A pinned tree search under its `Admin/src` and `API/src` found no schedule/recurrence/template feature path; the implemented [receipt save and rollback][rio-save] is relevant only as a comparison for coherent list/detail updates and recovery.

| Reference key | Exact implementation evidence | Applicable frontend semantics |
| --- | --- | --- |
| R1 recurrence model | ez [transaction template model:7–86][ez-model] | Schedule account, transaction kind, amounts, category, frequency, start/end and timezone are consumed together. Nessie needs local state, not the upstream API. |
| R2 recurrence controls | ez [frequency kinds:34–39][ez-kinds], [frequency select:106–154][ez-frequency], [allowed interval/date choices:34–73][ez-interval] | Changing the recurrence changes its editable values/model. Disabled/weekly/monthly/yearly/custom-day semantics are real input, not labels. |
| R3 save/readback/retry | ez [saveTemplateContent:227–279][ez-save] and [editor save:893–899,971–1000][ez-editor-save] | Create/update changes list state; invalid input does not close the editor; failure leaves a recoverable editor. Backend requests in these functions are outside Nessie's scope. |
| R4 template use | ez [apply selected template:760–768][ez-use] and [setTransactionModel:431–453][ez-set-model] | Applying a template copies its type/accounts/amounts/category into the actual transaction draft. |
| R5 currency | ez [account-derived source/destination currency:276–309][ez-currency] | Choosing a different account cannot leave the reviewed currency/account belonging to another choice. |
| A1 lifecycle/recovery | Authored `schedule`, `schedule_paused`, `schedule_resume`, failed software repair/pause and missed-entry pages | Pause, resume, repair and reviewed missed occurrence remain separate decisions. None is a bank payment. Explicit missed-date handling is Nessie's authored addition; no equivalent upstream catch-up UI is claimed. |
| A2 generated-entry scope | `schedule/button_1157`, replacement `button_4068` | View entries generated by the selected schedule. This scoped doorway is authored; an equivalent ez generated-entry history is not claimed. |
| A3 local lookup | `schedules_no_matches/input_2296` and `button_2298` | Editing a displayed search criterion affects results; clearing it recovers without changing financial records. |

No extra upstream hide/delete/reorder UI, more weekday choices, unlimited calendar engine, identity/settings/CRM/subscription surface, financial backend, provider operation, automatic clock execution, tax filing, payroll, budget or catalogue is requested. The authored missing-day/leap-day/end-count choices still need honest local behavior because they are already editable. A finite authored asynchronous outcome can be valid; accepting free financial inputs and returning an unrelated fixed result is the defect here.

## Shared execution path

All assigned controls use the following path at the target:

1. [MockFields:13–34][fields] stores input/select values; a checkbox also calls `runtime.act` with its authored actions. [FinanceMockScreen:107–115][runtime-fields] namespaces drafts as `<screen>:<nodeId>` and delegates every edit to `setFinanceSearch`.
2. [setFinanceSearch:16–23][search] recognizes only receipt/transaction/invoice/supplier search IDs. All schedule/template fields, including schedule Search, become isolated draft strings.
3. [applyFinanceCommand:9–34][transition] applies authored state/navigation, the form-effect map and four reducers. [FinanceRecords:13–31][records] has no schedule or template collection. [mock-form-state:5–32][form-state] has no schedule/template save or discard checkpoint; its schedule no-match Clear is the exception.
4. [ledger-record:21–62][ledger] is the only reducer with schedule cases: `button_4067 → rent_paused=true`, `button_1180 → false`, `button_1172 → software_fixed=true`. These are node-only cases, without a screen/record check. Other reducers do not consume the assigned schedule/template IDs. [projectFinanceRecords:8–13][projection] adds no schedule/template projection.
5. [FinancePage:18–24][page] and runtime navigation resolve current destinations; [ledgerDestination:54–62][ledger] can reopen paused rent and fixed software only if those flags were actually set. List text itself remains authored data. Same-editor drafts can survive navigation while the owning detail/list says something different.

The phone inventory uses the same financial body ([finance-inventory:3–8][inventory]) and the original phone context. All 25 original phone field inventories were compared with desktop: no unique phone financial field IDs were lost here. Desktop and phone share these functional defects. This comparison is source-level, not a responsive rendering pass.

## Ranked findings

### C18-001 — P1 — visible pause decisions and list state still contradict reopening

**Mapping:** existing **02-004**, still broken with a partial repair. Do not count its rent/software manifestations as new independent findings.

**Evidence:** [ledger-record:24–32,54–56][ledger] handles `button_4067` but omits default rent `button_1156` and software `button_1186`. [schedule.yaml:116–133][wf-schedule] routes the default pause without setting state; the handled replacement-account button is inside the `rent_replaced=true` alternative. [finance-session.test.ts:89–96][schedule-test] directly invokes hidden `button_4067` with default state, then checks destination resolution rather than the visible owning list.

**Probe P01/P02/P03/P26:** default visible Pause opens `schedule_paused`, but normal `schedules → Studio rent` resolves to active `schedule`. P02 confirms the tested `button_4067` is not visible under manifest defaults. Software Pause opens its paused page, but `schedules → Software subscription` resolves to `schedule_failed`. Software repair now *does* retain `software_fixed` and reopens `software_schedule_fixed` (P20 passes); nevertheless its list still says Old Euro account / Needs attention (P26 fails). Even the working replacement-account rent pause leaves the list's Next: 1 December instead of Paused.

**Expected:** one status/account per schedule, projected into list/detail and every ordinary doorway. Pause survives Back; cancelled resume keeps it paused. **Actual:** only two hardcoded flags affect destination resolution; default pause is forgotten and list facts never change.

**Smallest frontend fix:** scope status transitions by schedule identity, include both rent branches and software, and derive directory facts/destinations from that same state. Keep generated entries intact. Impact is confined to the selected tab/team; both schedule records and archive-replacement readback are affected. No scheduler or bank call is needed.

### C18-002 — P1 — saving Studio rent silently repairs the unrelated software schedule

**Mapping:** new cross-record defect in the attempted **02-004** repair.

**Evidence:** [ledger-record:23–32][ledger] handles every `button_1172` as `software_fixed=true`, ignoring `command.screen`. That ID is [rent Save, schedule_new.yaml:162–170][wf-new] as well as software repair Save. Default `rent_replaced=false` exposes it; the replacement-account rent Save is `button_4100` and does not have this side effect.

**Probe P04:** begin with failed software; save the untouched rent editor; `resolveFinanceDestination('schedule_failed')` changes from `schedule_failed` to `software_schedule_fixed`. This happens without opening the software editor or choosing its active account. The software list still names its archived account, so the resulting detail and directory disagree as well.

**Smallest frontend fix:** qualify the command with its screen and stable schedule identity; a rent save must write only rent. Add the default visible sequence to verification instead of invoking reused IDs in isolation. This is a same-team cross-record error, not evidence of a cross-team authority escape. No server state is involved.

### C18-003 — P1 — recurrence fields and saves do not create or update the reviewed schedule

**Mapping:** new functional evidence; overlaps **02-004** for repair continuity and **L18-005** for the unconsumed end-rule fields. One shared finding across the recurrence editors/results, not one per field or page.

**Evidence:** the shared path above has no schedule record, save checkpoint or recurrence projection. [schedule_new fields/Save:76–170][wf-new], [weekly:71–159][wf-weekly], [yearly:71–159][wf-yearly] and [custom:71–160][wf-custom] all accept editable values and navigate to static summaries. [MockFields:23–34][fields] never dispatches a select's authored navigation. Removing the reviewer-only sections in [mock-presentation:7–14][presentation] is correct, but their yearly/custom links were the only configuration doorways from New schedule; choosing Repeats does not replace them with a product doorway.

**Deterministic examples:**

- P05: change rent Amount to `875.00`, Save; `schedule/table_1154` still says £800.00. Name, category, account/currency, day, start, missing-day policy and timezone follow the same unconsumed path. Selecting Euro account still reads back Main account/GBP.
- P06: select Yearly under Repeats, Save; destination is the monthly `schedule`. No yearly fields become visible. Custom has the same missing entry. Weekly remains reachable through the aggregated known Weekly row, but that is not consuming a new schedule's Repeats choice.
- P07/P08/P25: custom £77 every 7 days saves as £50 every 14 days; unchecking Wednesday still saves an 11 November occurrence; yearly 15 June ending after 1 still shows 28 February 2027/2028/2029.
- P27: even default Custom Save does not add Custom interval to Scheduled entries. Weekly was already present in authored page-2 data before any Save; its presence is not evidence of creation. Yearly/custom results return to a directory with no row for the supposedly saved record.
- Software repair consumes none of its financial fields either: choosing Main account · GBP can still yield the fixed €29 Euro-account result. The new `software_fixed` flag only retains that result route.

**Reopen/cancel:** returning to the *same editor* retains typed draft strings; that limited behavior works. Save and authored Back do not establish different checkpoints, and the saved directory/detail ignores those strings. There is no scoped Discard for these editors. The `rent_replaced=true` fields use different IDs, so changing that context also strands the earlier draft rather than migrating one record.

**Smallest frontend fix:** add a local schedule record/draft keyed by identity and kind; consume every offered supported choice, derive a bounded occurrence preview, save it once, and project list/detail/editor from it. Route Repeats to the existing matching editor while carrying the common fields. Apply end-count/date and currency/minor-unit validation locally. Preserve an explicit cancel/checkpoint and existing active-account replacement. This is frontend arithmetic and state; it does not request actual scheduled execution.

### C18-004 — P1 — Resume ignores the missed-entry decision

**Mapping:** new functional gap adjacent to **02-004** and **L18-006**; separate from pause retention because the explicit decision is ignored even with a correctly retained pause.

**Evidence:** [schedule_resume.yaml:75–107][wf-resume] offers Skip and Review before recording through `select_1179`. [ledger-record:28][ledger] handles `button_1180` by clearing rent pause unconditionally. No consumer reads that select, and no state records a skipped/reviewed occurrence.

**Probe P09:** seed the supported retained pause; execute Resume with each of the two options. Destination, state and records are identical: active `schedule`, no missed-entry review. Only the isolated field string differs. Choosing Review therefore resumes without the promised review. Returning to the resume screen still says one date was missed; there is no retained decision to distinguish completion from a pending task.

**Smallest frontend fix:** branch on the offered structural enum; Skip records that occurrence's disposition, Review opens a rent-scoped review while preserving pause until the authored decision completes. Keep paused/Back must not clear that status or apply another occurrence. Share the result with schedule detail and ordinary reopening. Do not route rent to the software missed-entry form.

### C18-005 — P1 — missed-entry Save records nothing and remains repeatable

**Mapping:** new schedule-specific ledger continuity gap; related to the principles behind **02-003/03-008**, not another instance of either import or supplier payment.

**Evidence:** [software_missed_entry.yaml:71–172][wf-missed] has type, payee, account, amount, date, category, reference, note and tags; `button_634` only navigates. None of the four reducers handles that command. [ledger-record:65–68,126–140][ledger-projection] can render retained movements but receives none. [software_missed_saved.yaml:71–94][wf-missed-saved] unconditionally says the 1 November €29 expense was recorded once and distinguishes it from 2 November Euro cloud services.

**Probe P10/P11:** save the default missed entry: `records.movements` remains empty. Execute Save again and reopen its ordinary review route: Save is still available and no completion decision exists. The success is not backed by an inspectable 1 November movement or an occurrence identity. This proves missing local behavior, not that real duplicate postings happened.

Changing the amount, date, payee, type or account still produces the original €29 expense success. Type Transfer also lacks destination inputs; selecting a GBP account leaves an EUR amount label. Those are manifestations of the unconsumed transaction draft here. Using a template leaves this occurrence context for the generic transaction flow (C18-007).

**Smallest frontend fix:** commit one local transaction keyed by schedule + occurrence, with the supported draft values; expose it in Transactions and the correct account, retain its link to the occurrence, and show that same entry on repeat/reopen instead of offering a second creation. Skip/cancel must leave existing entries intact. No backend idempotency or real cash operation is requested.

### C18-006 — P1 — Save template changes no template record or directory

**Mapping:** new behavior beyond the previous **L18-003/L18-008** presentation findings.

**Evidence:** [template_edit Save:122–139][wf-template], [income Save:111–128][wf-income], and [transfer Save:104–121][wf-transfer] only navigate to `templates`. No reducer or form-effect case consumes these IDs, and [FinanceRecords:13–31][records] has no templates. The directory's three records are authored unconditionally. Unlike [ez saveTemplateContent:256–264][ez-save], neither a new record nor an updated list row is produced.

**Probe P12:** rename the new expense template Annual license and Save; the directory still contains Studio supplies, Consulting payment and Top up Euro account only. Income/transfer names follow the same path. Same-form drafts survive Back, so opening New template can misleadingly show the previous text; that is not a saved directory record. Existing rows offer Use only, so there is also no record-specific edit/reopen doorway or saved-versus-unsaved checkpoint.

**Smallest frontend fix:** store local templates by stable ID, implement create/update and a directory edit doorway, and bind reopened editors to the saved record plus a scoped draft. Save must preserve supported defaults; Back/cancel must have a defined draft policy. No template deletion/hide/reorder feature is demanded by this finding. All effects must retire with the existing team generation.

### C18-007 — P1 — Use template does not apply its defaults or preserve its source task

**Mapping:** new template-to-transaction semantic gap; **02-ledger** previously source-inspected these routes without exercising changed defaults. Distinct from C18-006: this fails even before saving a template.

**Evidence:** `button_1201`, `button_2202`, `button_2216` and `templates/section_1193,section_2223,section_2229` navigate without copying a template ID or values. The target [transition][transition] and [ledger reducer][ledger] do not implement template application. The actual upstream [template application:765–768][ez-use] applies a model, including its identity; Nessie's existing forms remain independent namespaces.

**Probe P13/P14/P15/P28:** choose Company card, Software and default £64.50 in the expense editor, then Use now. `transaction_new` remains Main account / Office supplies / £120, with no applied fields. Choose Type Income in `select_2192`; Use now still opens the expense `transaction_new`. Change income template Payer to New consulting client; Use opens `income_new` with Harbour Studio. The default blank expense amount, explicitly documented as entered each time, instead inherits the unrelated £120/OL-1082 generic transaction preset. It can suggest recording a second purchase from the receipt example.

**Verified finite parts:** untouched income Use does open the correct income kind and its authored Harbour payer; untouched transfer Use opens the correct Main→Euro form and leaves per-transfer amounts/rate/fee separate. These canned matches do not establish that edited defaults are consumed. Transfer's single-option From/To selectors do not offer a different account to test; its name/save defect is C18-006.

**Context/recovery:** `software_missed_entry/button_635 → templates` sets no occurrence origin. `templates` Back goes to Transactions; chosen template flows never return to/reconcile the missed occurrence. The shared transaction type selector is not permission to record a generic income or expense as the completed software occurrence.

**Smallest frontend fix:** apply the selected saved/draft template to a new transaction draft with type, accounts, category, payer/payee and optional amount; clear transaction-specific reference/date/source evidence unless explicitly owned by that use. Preserve the invoking occurrence/return route. Keep transfer received amount/fee/date as fresh inputs. No second movement should be created merely by applying a template.

### C18-008 — P2 — invalid schedule recovery is detached from the form and never validates its correction

**Mapping:** **L18-001** partially fixed by shared error rendering, still broken functionally. Also related to L18-005; no new finding for each invalid field.

**Evidence:** [MockFields:15–22][fields] now uses shared `FormField.error`, but errors are selected only by node ID and remain after valid edits. Save routes do not validate interval, end rule, date order or amount. [schedule_invalid.yaml:78–107][wf-invalid] has separate `input_2403/2404/2405`; Correct custom schedule navigates without copying their correction. The weekly and yearly Check invalid interval actions also land in that same custom recovery, losing the originating recurrence kind.

**Probe P16/P17:** enter custom interval `0` and Save: destination is `schedule_custom_saved` with Active. Conversely, change invalid-editor interval to `7` and Correct: the ordinary custom interval remains `14`. First/end-date corrections are stranded in the same way. Static source proves the mapped error stays regardless of the edited value. There is no real failure/retry gate; Check invalid interval is a manually selected example.

**Smallest frontend fix:** validate the real draft on Save and retain it on its own editor; derive field errors from values and active end rule. Carry recurrence identity through recovery, and clear an error once corrected. The current shared error primitive is useful and should remain. No backend validator or separate reviewer-state controls are needed.

### C18-009 — P2 — View generated entries drops the selected schedule's scope

**Mapping:** new missing authored scope; upstream generated-entry history not claimed.

**Evidence:** [schedule.yaml:125–133][wf-schedule], replacement `button_4068`, navigate to generic Transactions without a schedule ID, date filter or return context. [finance-search:27–48][search-list] projects all ordinary transaction rows; no schedule scope is consumed. The list includes unrelated invoice payments, utilities and OfficeLab movements.

**Probe P18:** View generated entries returns `transactions`, unchanged schedule state, and no schedule-scoped records/filter. The person cannot tell which entries this schedule generated. Transactions Back follows its own authored navigation, not the inspected schedule. Completed missed-entry creation is separately absent in C18-005.

**Smallest frontend fix:** reuse the ordinary transaction list/detail with explicit selected schedule/occurrence linkage and a return route. A finite local set or an honest empty state is sufficient. Do not invent a separate ledger, infer ownership from a payee string, or turn schedules into bank payment instructions.

### C18-010 — P2 — schedule no-match Search is omitted from the new search adapter

**Mapping:** schedule extension of **04-004**; its original four lists now have a search implementation, so this report does not reopen every original search finding.

**Evidence:** [schedules_no_matches.yaml:71–89][wf-no-matches] exposes `input_2296` as an editable Search. [finance-search:16–23][search] omits it, so edits do not set `finance_search_schedules`. `presentFinanceList` includes schedules variants, but its source rows are combined only from home/page 2, and [replaceFinanceRecords:28–40][collections] has no insertion point in the no-match page. The authored no-match sentence is never replaced when its field changes.

**Probe P19/P22:** changing Search to Studio rent leaves the shared query undefined and no recovered row; Clear filters does clear this field and navigate to the populated directory. That recovery works, but searching from this state is dead. This route is a retained supported failure state; the ordinary schedules directory currently has no search input, so the impact is narrower than a broken main-list search.

**Smallest frontend fix:** bind this known search ID to the schedules query and render no-match/matching results in one directory surface, with shared count/pagination and Clear. Preserve schedule records and status. This is literal record filtering, not natural-language intent inference.

## Per-page functional coverage matrix

Every row is an independent source disposition. Fields listed here all reach the draft callback; “ignored” means ignored by the save/decision/readback path, not that typing fails. The external result contains exact authored line numbers for each visible control. Conditional replacement fields/actions are included below even when hidden at default state.

**Common recovery/team rule:** all rows use tab-local drafts. There is no schedule/template save/discard checkpoint. Same-editor navigation preserves drafts; ordinary financial readback usually ignores them. Actual selected-team retirement resets fields, savedFields, records, flags and epoch through [mock-store:12–21][store], using [team-content-context:30–48][team-context]. This is static evidence of the reset path, not a live UOA or browser team-switch claim. Authored Back actions below perform only their specified navigation unless a reducer case is explicitly named. No assigned page contains a local file picker, original download or attachment ownership action; the shared viewer is outside these 25 capabilities.

| Page / authored source | Field/action consumption and local mutation | Ordinary readback, Back/cancel/failure disposition | Reference / findings |
| --- | --- | --- | --- |
| [`schedule`][wf-schedule] | No fields. Edit `1155/4066` → New; Pause `1156/4067`; generated entries `1157/4068`. Only replacement Pause sets `rent_paused`. | Detail tables `1154/4064` remain fixed. Default Pause forgotten; replacement pause route retained. Back → Schedules. No schedule-scoped generated list. | R1/R2/A1/A2; C18-001,009; 02-004. |
| [`schedule_custom`][wf-custom] | Name `2175`, amount `2176`, account `2177`, every `2142`, unit `2143`, first date `2144`, ends `2178`, count `2179`, end date `2180`: draft-only. Save `2182` → saved; invalid `2183` → detached invalid state. | Preview `2181` static; Save has no record/checkpoint. Back → New; subsequent same-editor reopen retains strings only. No custom row after Save. | R1–R3; C18-003,008; L18-001,005. |
| [`schedule_custom_saved`][wf-custom-saved] | No fields. Active `2185`, static £50/date summary `2186`; Edit `2187`, list `2188`. | Edit returns its retained draft, but summary/list never consume it; ordinary list cannot reopen newly saved custom schedule. Header Back → Schedules. | R1/R3; C18-003. |
| [`schedule_failed`][wf-failed] | No fields. Warning `1183`; active account `1184` → software edit; missed review `1185`; Pause `1186` → software paused without mutation. | Header Back → Schedules. Real repair flag can reroute this page to fixed; failed list label stays. Pause itself forgotten. | R1–R3/A1; C18-001,002,005. |
| [`schedule_invalid`][wf-invalid] | Interval `2403`, first `2404`, end `2405` draft-only. Correct `2191` → Custom; mapped errors never inspect edited value. | Header Back and correction both go to Custom, including when entered from Weekly/Yearly. Corrected values are not transferred. Invalid saves elsewhere bypass it. | R2/R3; C18-008; L18-001. |
| [`schedule_new`][wf-new] | Default name `1160`, amount `1161`, account `1162`, category `1164`, repeat `1165`, day `1166`, start `1167`, missing-day `1169`, timezone `1170` all ignored. Save `1172` sets **software** fixed. Replacement `4088/4090/4091/4092/4093/4095/4096/4097/4098`, Save `4100`, also ignored but no software mutation. | Monthly detail stays fixed. Repeats does not reach its editor. Back → Schedules retains same-screen draft; no discard/checkpoint. Empty Create also opens this populated rent editor. | R1–R3/R5; C18-002,003,008. |
| [`schedule_paused`][wf-paused] | No fields. Review/resume `1175` → Resume; list `1176`. No mutation on entry. | Badge is route-authored, not proof pause was stored. Default pause reopen fails; replacement pause reopen works. Header Back → Schedules. | R1/A1; C18-001,004. |
| [`schedule_resume`][wf-resume] | Missed decision `1179` stored but ignored. Resume `1180` clears rent pause unconditionally; Keep paused `1181` changes no state. | Skip/review lead to the same active detail. On a genuinely retained pause, Keep/Back preserve it. No occurrence disposition retained; reopening always says one missed date. | A1/R3; C18-004; 02-004, L18-006. |
| [`schedule_weekly`][wf-weekly] | Name `2145`, amount `2146`, account `2147`; Mon/Wed `2136/2137`; weeks `2138`; end `2148`, count `2149`, date `2150`: draft-only. Checkboxes invoke empty actions. Save `2152` → saved; invalid `2153` → custom-oriented invalid. | Next dates `2151`/saved summary fixed even when weekdays unchecked. Back → New, no checkpoint. Known Weekly row provides an edit door; Repeats on New does not. | R1–R3; C18-003,008; L18-005. |
| [`schedule_weekly_saved`][wf-weekly-saved] | No fields; static Active/£50/dates `2155/2156`; Edit `2157`, list `2158`. | Known directory Weekly row exists before Save; its Mon/Wed summary never reflects edits. Back → Schedules. | R1/R3; C18-003. |
| [`schedule_yearly`][wf-yearly] | Name `2160`, amount `2161`, account `2162`, month `2139`, day `2140`, leap policy `2141`, end `2163`, count `2164`, date `2165`: draft-only. Save `2167`; invalid `2168`. | Preview/success still 28 February after month/day/end edits. No ordinary New→Yearly doorway; Back → New. No value validation or checkpoint. | R1–R3; C18-003,008; L18-005. |
| [`schedule_yearly_saved`][wf-yearly-saved] | No fields. Active/static summary `2170/2171`; Edit `2172`, list `2173`. | Success does not add a directory record; Edit reopens isolated draft. Header Back → Schedules. | R1/R3; C18-003. |
| [`schedules`][wf-schedules] | New `7247`; rent rows `1145/4074`, software `1151/4080`. Shared list combines home/page 2 and deduplicates visible alternatives. No editable search here. | Probe total is 3, including known Weekly. List text ignores pause/repair; detail destinations partly resolve flags. No newly saved custom/yearly row. No product reset/catalog requested. | R1/R3; C18-001,003. |
| [`schedules_empty`][wf-empty] | No fields; Create `2271` → New; no empty-team creation state or origin is carried. | Back → `overview_empty`. Creation lands on populated Studio rent form, then fixed rent detail; reopening empty state still empty. Bounded empty state exists; usable creation does not. | R1/R3; C18-003. |
| [`schedules_no_matches`][wf-no-matches] | Search `2296` isolated; Clear `2298` removes this/schedules fields via form map and returns to Schedules. | Typed matching query never yields rows. Clear and Header Back recover to directory; no financial records removed. | A3; C18-010; related 04-004. |
| [`schedules_page_2`][wf-page2] | Weekly row `2553` → saved; Previous `2300` → Schedules. Shared adapter aggregates 3 rows and clamps default second-page request to page 0. | Known Weekly remains reachable from ordinary directory. Footer metadata uses actual aggregate; one-page shared footer hides. Old body Previous survives because adapter removes only labels Previous/Next, not Previous page. No new functional defect count for this layout residue. | R1/R3; C18-003; L18-004 still partial. |
| [`software_missed_entry`][wf-missed] | Type `617`, payee `618`, account `619`, amount `621`, date `622`, category `624`, ref `625`, note `626`, tags `627`: draft-only. Save `634` has no transaction mutation; template `635` drops origin. | Static success unrelated to entered choices; no retained occurrence/movement. Header Back → failed software (or fixed through resolver), keeps draft. No explicit cancel/discard. | R3–R5/A1; C18-005,007. |
| [`software_missed_saved`][wf-missed-saved] | No fields. Recorded/static entry `2940/2941`, once-only assertion `2942`; list `2943`. | Both Back actions → Schedules. Reopen missed review still has Save; generic Transactions has no new 1 Nov expense. No actual duplicate movement was created. | A1/R3; C18-005. |
| [`software_schedule_edit`][wf-software-edit] | Same nine original IDs `1160/1161/1162/1164/1165/1166/1167/1169/1170`, EUR defaults. Save `1172` sets software fixed, but ignores every field. | Default repaired result route persists; chosen GBP account/name/amount/repeats do not. Header Back → prior failed/fixed state; directory stays archived account. | R1–R3/R5; C18-001,003,008. |
| [`software_schedule_fixed`][wf-software-fixed] | No fields. Fixed €29 Euro result `1924/1925`; missed review `1926`, list `1927`. | Default repair destination is retained. Missed entry stays separate, but can be recorded repeatedly with no retained result. Header Back → Schedules. | A1/R1/R3; C18-001,003,005. |
| [`software_schedule_paused`][wf-software-paused] | No fields; Resume `1175` → software edit; list `1176`. Entry never sets a software pause flag. | Header Back → failed software; ordinary reopening loses Paused. Resume is a repair editor, then Save always fixed; no paused-state checkpoint. | A1/R1; C18-001,003. |
| [`template_edit`][wf-template] | Type `2192`, name `1195`, payee `1196`, account `1197`, category `1198`, optional default `1199`: draft-only. Save `1200`; Use `1201`; explicit Income `2193` and Transfer `2194` links work. | Save changes no list record; Use ignores type/defaults. Header Back → Templates leaves draft, no saved checkpoint. Separate explicit kind links navigate correctly but do not consume Type. | R3/R4/R5; C18-006,007. |
| [`template_income`][wf-income] | Name `2196`, payer `2197`, account `2198`, category `2199`, optional amount `2200`: draft-only. Save `2201`, Use `2202`. | Save changes no record; Use opens correct income kind, but fixed Harbour/£300 data ignores edits and blank amount contract. Back → Templates keeps isolated draft. | R3/R4; C18-006,007. |
| [`template_transfer`][wf-transfer] | Name `2211` draft-only; From `2212` and To `2213` each have one fixed supported option. Save `2215`, Use `2216`. | Save does not retain a named record. Use correctly opens Main→Euro generic transfer; amounts/rate/fee remain per-use inputs, as authored. Back → Templates; no record edit/cancel checkpoint. | R3/R4/R5; C18-006. No invented exchange-rate default requirement. |
| [`templates`][wf-templates] | New `7377` → default editor; rows `1193/2223/2229` only navigate to expense/income/transfer editors. No selected-template model or origin transferred. `tab_bar_2434` uses List → Transactions, Calendar → `transaction_calendar`, Templates → itself through `MockNodes.tsx:108–113`. | Three canned rows remain; there is no edit doorway for a saved named record. Header Back and List return to Transactions, including when entered from missed review. Calendar also carries no template/occurrence origin. | R3/R4; C18-006,007. |

## Prior findings: status at this pin

These are code dispositions, not closures requiring final browser evidence in the delivery ledger.

| Existing ID | Disposition | Justification |
| --- | --- | --- |
| 02-004 | **Still broken; partial code repair** | Default rent/software pause omitted; software repair route retained but list stale. C18-001/002. |
| 04-004 | **Partial fix; schedule extension still broken** | New shared search handles its four original field IDs; schedule failure-state field omitted. C18-010. No assertion about other owners' final UI acceptance. |
| L18-001 | **Partial fix; still broken recovery** | Shared error primitive added, but no validation/correction consumption; fixed ID errors never clear. C18-008. |
| L18-002 | **Fixed by code; visual unverified** | Shared FormField/Input/Select/Textarea and admin button roles now used. Financial consumption remains separate. |
| L18-003 | **Fixed by code; visual unverified** | Interactive records now use shared DataTable/RowList. C18-006/007 concern actual records and handoff, not row styling. |
| L18-004 | **Still partial** | Footer added, but `button_2300` survives and second-page route aggregates/clamps; no new layout finding counted here. |
| L18-005 | **Still broken** | Ends/count/date stay simultaneously editable without conditional visibility or consumption. Included in C18-003/008. |
| L18-006 | **Still unimplemented by code** | Resume and transfer template remain route pages; FinanceRecordActions mounts dialogs only for invoice/payment cases. No fresh functional finding for dialog sizing. |
| L18-007 | **Unverified rendering** | Shared controls changed; no screenshots/browser work was authorized in this code round. No claimed visual pass. |
| L18-008 | **Still present in source** | Template-editor contributed Help remains schedule/pause/missed-entry guidance. Existing shared Help host is retained. No new text-comparison finding counted. |
| L18-009 | **Fixed by code; visual unverified** | All 21 schedule-family ownership entries select Schedules; shared finance icon map supplies calendarClock. |
| L18-010 | **Fixed by code; visual unverified** | Canonical phone body now uses the desktop two-column detail table rather than repetitive phone paragraph expansion. |

## Supported behavior and verification limits

Verified by code/probe: real shared input callbacks retain same-editor local drafts; all 25 canonical phone bodies retain desktop financial controls and phone context; visible conditional rent account alternatives do not duplicate directory records; the shared directory combines three known rows; default software repair destination survives navigation; the replacement-account rent Pause and simple Resume flags resolve correctly; no-match Clear removes its local draft; authored Back destinations and explicit template-kind navigation exist. Default income/transfer template routes have the appropriate financial kind. These narrow successes do not prove save semantics.

Static boundaries preserved: no added API/provider/money call or new identity authority; actual selected-team generation retires the entire local session; schedule versus bank-payment meaning remains separate; applying or saving a schedule must not count as cash. The superuser gate and shared Help/automatic assistant/WebMCP are existing shell owners. This audit does not claim live rollout, read-only deep-link security, UOA membership, actor/model execution or a host SSO session. No schedule-specific read-only scenario is authored among these 25 pages. No new grant, privilege or parallel assistant dispatcher is proposed.

Run from the owned report worktree:

```powershell
node --check admin/e2e/finance-mock/code-round-2/18/probe.mjs
node admin/e2e/finance-mock/code-round-2/18/probe.mjs
```

Final probe: **28 assertions, 6 passed, 22 failed expectations across 10 finding groups, 25-page coverage inventory**. Exit `1` intentionally reports remaining product expectations; the run completed without a harness exception. The first pilot used the expense field ID when inspecting the separate income form; that selector was corrected to `input_2204`, and the final run records the actual unchanged Harbour payer. The assertion results are not a count of 22 distinct defects. No helper process remains running.

No installation, Vite/browser/screenshot sweep, build, typecheck, database, worker/API/native service, upstream execution or package tests ran. The owned script's syntax and `git diff --check` are the applicable report/probe checks. UI interaction, rendering, seven-language control changes and end-to-end selected-team recovery still require the coordinator's final implementation verification. Only the owned report/probe are committed; no product/shared-doc/generated-data edit, PR, merge or watch was made.

[proposal]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/README.md#L13-L104
[journey]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/journey-audit.md#L10-L28
[rio-save]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/ReceiptReviewPage.tsx#L315-L389
[ez-model]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/models/transaction_template.ts#L7-L86
[ez-kinds]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/core/template.ts#L34-L39
[ez-frequency]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/components/desktop/ScheduleFrequencySelect.vue#L106-L154
[ez-interval]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/components/base/ScheduleFrequencySelectionBase.ts#L34-L73
[ez-save]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/stores/transactionTemplate.ts#L227-L279
[ez-editor-save]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/transactions/list/dialogs/EditDialog.vue#L893-L1000
[ez-use]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/transactions/list/dialogs/EditDialog.vue#L760-L768
[ez-set-model]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/base/transactions/TransactionEditPageBase.ts#L431-L453
[ez-currency]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/base/transactions/TransactionEditPageBase.ts#L276-L309
[fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/MockFields.tsx#L13-L34
[runtime-fields]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/FinanceMockScreen.tsx#L107-L115
[transition]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-transition.ts#L9-L34
[records]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-records.ts#L13-L35
[form-state]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-form-state.ts#L5-L32
[ledger]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/ledger-record.ts#L21-L62
[ledger-projection]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/ledger-record.ts#L65-L140
[projection]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-record-presentation.ts#L8-L13
[page]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/pages/FinancePage.tsx#L18-L24
[inventory]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-inventory.ts#L3-L8
[presentation]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-presentation.ts#L7-L14
[search]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-search.ts#L16-L23
[search-list]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-search.ts#L27-L69
[collections]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/finance-collections.ts#L28-L40
[schedule-test]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/test/finance-session.test.ts#L89-L96
[store]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/components/features/finance/mock-store.ts#L12-L21
[team-context]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/admin/src/lib/team-content-context.ts#L30-L48
[wf-schedule]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/schedule.yaml#L71-L144
[wf-custom]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/schedule_custom.yaml#L71-L160
[wf-custom-saved]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/schedule_custom_saved.yaml#L71-L104
[wf-failed]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/schedule_failed.yaml#L71-L109
[wf-invalid]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/schedule_invalid.yaml#L71-L107
[wf-new]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/schedule_new.yaml#L76-L183
[wf-paused]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/schedule_paused.yaml#L71-L104
[wf-resume]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/schedule_resume.yaml#L71-L107
[wf-weekly]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/schedule_weekly.yaml#L71-L159
[wf-weekly-saved]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/schedule_weekly_saved.yaml#L71-L104
[wf-yearly]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/schedule_yearly.yaml#L71-L159
[wf-yearly-saved]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/schedule_yearly_saved.yaml#L71-L106
[wf-schedules]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/schedules.yaml#L71-L162
[wf-empty]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/schedules_empty.yaml#L71-L83
[wf-no-matches]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/schedules_no_matches.yaml#L71-L89
[wf-page2]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/schedules_page_2.yaml#L71-L120
[wf-missed]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/software_missed_entry.yaml#L71-L172
[wf-missed-saved]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/software_missed_saved.yaml#L71-L94
[wf-software-edit]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/software_schedule_edit.yaml#L71-L165
[wf-software-fixed]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/software_schedule_fixed.yaml#L71-L106
[wf-software-paused]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/software_schedule_paused.yaml#L71-L104
[wf-template]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/template_edit.yaml#L71-L164
[wf-income]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/template_income.yaml#L71-L128
[wf-transfer]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/template_transfer.yaml#L71-L121
[wf-templates]: https://github.com/UnlikeOtherAI/Nessie/blob/2b95de5b0118f879d9f94ef9ac20a95d52c14790/docs/plans/2026-11-04-finance/wireframes/pages/templates.yaml#L71-L203
