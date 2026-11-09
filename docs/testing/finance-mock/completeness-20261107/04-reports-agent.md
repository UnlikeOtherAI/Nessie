# Finance completeness: reports, search, preferences and agent access

Seven concrete frontend gaps remain in this ownership area: a report question
cannot be sent; saving the default missing rate does not resolve the report;
one category drill-down loses its scope; search does not filter; category
archive and creation do not change their lists; and attachment screens still
show implementation copy. Two additional filter observations are recorded
below without treating documented fixed sample outcomes as a requirement for
an arbitrary query engine.

## Revision, ownership and evidence

- Owned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-1f653481`.
- Branch: `t3/finance-reports-agent-audit`.
- Starting HEAD and exercised product revision:
  `edfd19611e5fc4f5a8ca204300c59ac8f636d802` (`main` base supplied by coordinator).
  The integration branch is `fix/finance-completeness-20261107`; its doc seed
  `48d9b5669a` is background, not the source exercised here.
- Windows 11 Maxis; local Chrome, headless, 1280×900 and 390×844, en-GB.
  Only Vite at reserved port 6537 ran. Port 6536 remained an unused API placeholder.
  CPU was 42%, with 17.5 GiB free RAM before dependency installation.
- Exact upstreams: Receipts in Order (RIO)
  `8ab43b823902270d9e891396360b607b0309c3e1`; ezBookkeeping (EZ)
  `ec335702d633074e8963a9a7e81123c910d73992`. All upstream reads used `git show`
  against the supplied read-only checkout/bare cache. Neither was modified.
  RIO's older `6d946a…` proposal pin was not substituted.
- Read AGENTS, Finance mock, testing/focused gates, navigation/team model,
  Finance proposal/journey audit and UI design skill. Fetched and applied
  `UnlikeOtherAI/nessie-skills/skills/unslop/SKILL.md` before report composition.
  No ChatterBox board tools were discoverable in this session.
- Only this report and `admin/e2e/finance-mock/completeness-20261107/04-reports-agent/`
  are audit deliverables. No product source, generated Finance JSON, native
  inputs, CI wiring, database, provider operation or identity authority changed.

External evidence root, abbreviated **ART** below:

`D:\BuildArtifacts\nessie\finance-completeness-20261107\04-reports-agent`

`results.json`: 42 observations, no page/runner errors. `remaining-results.json`:
29 observations, no errors, including the seven navigation languages. There
are 36 PNG receipts, outside Git. Text companions capture the resulting page
content. These are focused journeys, not a 1,094-layout sweep.

The ordinary fixture initially failed because workspace packages pointed at
missing compiled entries. `setup-blocked-results.json`, `run.log` and
`run-source-alias.log` retain setup attempts. The audit's local `server.mjs`
then resolved workspace exports to sources in this owned checkout; it renders
the existing `index.html`, `entry.html`, Finance components and shared SDK.
It does not replace Finance behavior. No workspace build was run.

The user correction removes user-facing mock/prototype notices and reviewer
controls. Their absence is **not** a defect. Base-revision screenshots still
contain the old banner/catalog/reset controls; the coordinator is removing
them independently. Finding 04-009 identifies additional financial-page copy,
not a request to restore that chrome. PR #1630's shared Help is retained.

## Confirmed findings

P1 blocks an everyday advertised task or its recovery. P2 gives a false local
result or loses the context needed to interpret it. All seven findings below
are **concrete in-scope frontend gaps**. None requires a Finance backend.

### 04-001 · P1 · Report-specific agent question has no send/reply path

**Home/doorway:** Finance → Reports → Income and spending → Ask agent about this
report → `agent_report_request`.

**Evidence:** [Authored report question and its only two actions][N-question]
prescribe an editable question, source review and return. [The report button][N-income]
opens this screen. EZ's [report actions and current-filter export][EZ-report-export]
provide the benchmark for operating on the report's result. Upstreams do not
have Nessie's CFO conversation; its parity promise comes from the [approved
proposal][N-proposal], rather than an invented upstream chat capability.

**Reproduce:** open that doorway, replace Question or requested file with
“Explain the excluded Euro cloud entry and return its sources”, press Enter.
There is no Send action; Enter leaves the same screen and text in the field.
The only financial actions are Review source transactions and Return to report.
The shared WebMCP observer also advertises the field and those two actions, with
no hidden send operation.

**Expected/observed:** a question can enter the existing conversation with the
report period, currency, team and exclusions attached. Observed: text is editable
but cannot become a request or reply. This is not the intentionally unavailable
authenticated assistant in the fixture.

**Frontend fix:** route this contextual request into the existing conversation
surface, preserving its report snapshot and entered text, or complete the
fictional CFO request/received path using the same local state contract.
Do not add separate page Help/chat chrome.

**Receipts/limit:** `ART/report-question-no-send-{1280,390}.png`, matching `.txt`,
`results.json` 04-001 and `supported-webmcp`. Both sizes executed; no live model,
host authentication or production conversation was exercised.

### 04-002 · P1 · Saving the offered missing rate does not resolve it

**Home/doorway:** Reports → Income and spending → Resolve missing rate → Exchange
rates → Add or correct a dated rate.

**Evidence:** EZ [updates its selected custom exchange rate][EZ-rate-save].
Nessie's [authored default rate][N-rate] is 1 EUR = 0.87 GBP on 2 November 2026;
Save rate opens the [same income report][N-income]. The form expressly describes
updating reporting conversion while preserving original amounts.

**Reproduce:** follow the doorway; leave every offered default unchanged; Save
rate. The report still says the €29.00 Euro cloud transaction lacks an EUR → GBP
rate, remains excluded, and reports £1,008.00 spending / −£558.00 difference.

**Expected/observed:** at least the curated default save resolves its own
missing-rate example. Observed: it returns to the unchanged failure/exclusion.
This uses no arbitrary entered rate and is therefore not a demand for a general
financial calculator.

**Frontend fix:** retain the dated sample rate in local state and render the
corresponding resolved report/list state, including its conversion provenance.
Keep original EUR amounts distinct. The same state must be visible after leaving
and returning through Reports/Preferences.

**Receipts/limit:** `ART/rate-saved-still-missing-{1280,390}.png` and text;
`results.json` 04-002 reports one remaining missing-rate warning at both sizes.
No external exchange-rate fetch or durable financial write was attempted.

### 04-003 · P2 · Office supplies drill-down opens unrelated account entries

**Home/doorway:** Reports → Categories and suppliers → Spending by category →
Office supplies (£83.40 net).

**Evidence:** EZ [constructs transaction links from the selected item and date
range][EZ-drilldown]. The [authored Office supplies row][N-category-report]
names a £120 purchase minus £12 and £24.60 refunds, but targets `account`.

**Reproduce:** click that row. The destination is Main account, with its full
transaction list: Studio rent, Oak & Co invoice payment, Studio Power and the
three Office supplies movements. There is no retained Office supplies filter
or £83.40 reconciliation summary.

**Expected/observed:** inspect the source movements that explain the clicked
category value. Observed: a general account page mixes other categories and
income into the evidence. The separate October analysis source screen correctly
retains its scope, showing a feasible pattern already in the mock.

**Frontend fix:** reuse the transaction list/detail surface with an explicit
Office supplies/date/currency snapshot and the three relevant rows, preserving
Back to this report. No new report catalogue is needed.

**Receipts/limit:** `ART/category-drill-unfiltered-{1280,390}.png`, text and
`results.json` 04-003. The rows and destination were executed at both sizes.

### 04-004 · P1 · Search fields accept input without searching

**Home/doorway:** Finance main menu → Transactions; same shared defect reproduced
through Receipts, Invoices and Suppliers search fields.

**Evidence:** RIO [passes search to the receipt query and resets pagination when
it changes][RIO-search]. EZ [commits keyword filters into its transaction
filter][EZ-keyword]. Nessie [authors Search transactions][N-search], but
[MockFields][N-fields] only saves the string and there is no list/search
operation in [FinanceMockScreen][N-runtime]. The no-matches example is a separate
review-state route, not the result of entering a search.

**Reproduce:** type `zz-no-existing-entry-04` into Search transactions and press
Enter. Every original row remains. Repeat in Search receipts, Search invoices
and Search suppliers; their row/button sets remain unchanged too.

**Expected/observed:** search visibly narrows the current local dataset or
reaches its no-matches/recovery state. Observed: only the input changes, even
after Enter. This is a dead ordinary control, not merely a fixed asynchronous
sample outcome.

**Frontend fix:** make local list/search state coherent across rows, count,
pagination, filter summary and no-matches recovery. Apply it through the existing
input callback so WebMCP and human input do the same thing. This is structural
record filtering, not interpreting natural-language intent.

**Receipts/limit:** `ART/search-no-filter-{1280,390}.png`, text;
`results.json` 04-004; `remaining-results.json` verifies unchanged rows for the
other three lists at both sizes. Cross-area owners: reviewer 01 owns receipt
details; reviewer 02 owns transaction/account details; reviewer 03 owns invoice
and supplier details. Keep the shared search fix under this finding, not four
separate implementations. No API query was exercised.

### 04-007 · P2 · Archive category performs the same transition as Keep category

**Home/doorway:** Preferences → Categories and tags → Expenses → Office supplies
→ Archive category → confirmation → Archive category.

**Evidence:** EZ [changes the category's hidden state][EZ-category-hide].
Nessie's [archive confirmation][N-archive] promises historical retention and a
replacement for new suggestions, but Archive and Keep both navigate to
`categories` without a state change.

**Reproduce:** confirm the default Office supplies archive. The ordinary active
category list is unchanged, Office supplies remains editable, and opening it
offers Archive again. The default replacement does not appear as an applied
result or a retained decision.

**Expected/observed:** the chosen sample category becomes archived for new use,
while history retains its classification. Observed: no visible local outcome
distinguishes archive from cancellation.

**Frontend fix:** retain the curated archive/replacement decision, expose its
status through the existing category surface and stop offering the completed
action. Preserve historical receipt/transaction labels. This needs no real
category service.

**Receipts/limit:** `ART/archive-category-unchanged-{1280,390}.png`, text;
`results.json` 04-007 has `activeOfficeSupplies: 1` at both sizes. No historical
backend recategorisation was tested or requested.

### 04-008 · P2 · Default New category does not create a usable category

**Home/doorway:** Preferences → Categories and tags → New category → Save category.

**Evidence:** EZ [saves category data and returns its result][EZ-category-save].
The [authored new category][N-new-category] is already populated with Training,
Expense, Expenses; Save category only navigates back.

**Reproduce:** keep all defaults and Save category. Training is absent from the
returned category list. The page still contains only Office supplies, Travel,
Client income and a sentence naming four other categories. Nothing opens or
selects the category just “saved”.

**Expected/observed:** at least the named Training example is retained and
reachable for subsequent classification. Observed: even the prescribed default
sample outcome creates no local category. This finding does not require storing
every arbitrary form input.

**Frontend fix:** add the curated Training record to the existing local category
state/list and relevant selectors, with its own existing category editor route
or parametrised surface. Preserve team reset boundaries.

**Receipts/limit:** `ART/new-category-not-created-{1280,390}.png`, text;
`results.json` 04-008 has `trainingShown: false` at both sizes.

### 04-009 · P2 · File preview/download screens still advertise implementation scope

**Home/doorway:** Reports → Ask agent for a report or export → Create this file →
file-ready result → attachment preview → Download sample file.

**Evidence:** RIO [describes an included-record download/history flow][RIO-exports];
EZ [offers file formats and save-to-file controls][EZ-formats]. The specific
copy being removed is in [Nessie's attachment preview][N-file] and
[download destination][N-file-copy], not a required copy of either upstream.

**Reproduce/observed:** preview says `prototype preview` and has Download sample
file. Its destination is headed Sample file and explains that a production
attachment viewer will download later and that the wireframe contains fictional
rows. This survives independently of the top-of-page banner and review map.

**Expected:** the user's correction removes this implementation language from
the person-facing financial journey. Engineering docs may still truthfully
record that no real file is generated.

**Frontend fix:** remove/replace these imported labels and explanatory
implementation paragraphs as part of the coordinator's current cleanup. Keep
the ordinary attachment/conversation doorway; do not claim a real financial
export or add a backend just to remove copy.

**Receipts/limit:** `ART/export-preview-{1280,390}.png`,
`ART/implementation-copy-download-{1280,390}.png`;
`remaining-results.json` 04-009. Also source-inspected in this ownership area:
Prototype-only state sections in `account_locale`, `agent_export_running`,
`agent_received`, `agent_reminder`, `agent_send`, `agent_xero`; reviewer controls
are removal work, never missing-capability findings. Recheck the coordinator's
final revision before calling these leftovers closed.

## Filter observations that are not separate confirmed gaps

**04-005 — fixed filter result.** The [default filter][N-filter] says All accounts;
the [curated result][N-filter-result] names Main account and one £120 GBP entry.
Executed at both sizes. That can describe the only matching account, so it does
not independently prove incorrect results. Arbitrary date/amount/currency query
evaluation remains an explicitly documented mock limitation. Preserve an
unambiguous applied-filter summary when repairing 04-004; do not infer a new
general financial query requirement from this observation.

**04-006 — Clear filters preserves separately entered search.** Search text
`zz-no-existing-entry-04` remains after Transactions → Filters → Clear filters.
Receipts are `ART/clear-leaves-search-{1280,390}.png` and `results.json` 04-006.
[The form-effect map][N-form-effects] clears the structured filter screen, while
the distinct no-matches recovery clears the list search as well. Clearing only
structured filters can be a valid product choice. Define and verify that
boundary with the search fix; the confirmed defect today is that retained search
has no effect on the displayed rows (04-004). No separate P1/P2 count is assigned.

## Capability comparison and verified support

“Verified” below means the local interface flow ran, not that a real service,
provider, host session, payment or generated file exists.

| Capability and immutable benchmark | Authored/current Nessie equivalent | Classification and receipt |
| --- | --- | --- |
| Reports: income/expense, categorical and trends ([EZ types][EZ-types]) | Reports → income/spending, categories, account balances, custom analysis | Present + verified for the authored examples. Income £450, spending £1,008, missing-rate exclusion visible. Rate recovery is 04-002. |
| Source drill-down ([EZ-drilldown]) | Rent, Utilities, Meals rows; Office supplies; October analysis sources | October sources verified: Main account £28 + £15 = £43; Company card £14, £57 total, all three rows present. Office supplies loses scope: 04-003. Rent/Utilities/Meals destinations source-inspected, not individually executed in this review. |
| Account asset/balance history ([EZ-types]) | Report balances includes a dated Main-account chart plus four original-currency balances | Present + verified; `report-balances-{1280,390}.png`. There is a history chart; it must not be reported missing merely because the table is static. No combined GBP/EUR total is shown. |
| Activity calendar/counts (EZ statistics/date grouping) | Reports → activity heatmap, November day counts, Inspect transactions | Present + verified; `report-activity-{1280,390}.png`. Link reaches Transactions. |
| Empty/loading/failure report states ([EZ report loading/no-data][EZ-report]) | `report_empty`, `report_loading`, `report_failed` | Present + verified: Change period → Reports; Check/Retry → income report. No backend failure was induced. |
| Custom analysis filters/dimensions/chart choice ([EZ-report]) | `analysis_new`: period, measure, group, series, account, category, tag, chart, currency basis | Default sample preview/save/reopen verified. Arbitrary selections do not calculate arbitrary results by the approved contract; do not call this a working general analysis engine. October source scope verified. |
| Search, account/category/tag/amount/date/currency filters ([RIO-search], [EZ-keyword]) | Search fields; structured filters; curated amount result; no-matches recovery | Search is 04-004. Applied filter and Clear navigation executed. 04-005/006 are qualified above, not hidden omissions. |
| Report request and current-result export ([EZ-report-export], [RIO-exports]) | Report-specific CFO page; Reports export request; running/done/failed/file preview | Default export request → running → result → preview and failed → Retry executed. Report-specific request is 04-001. Real download bytes, CSV/XLSX creation and durable history are excluded backend/agent operations. |
| Export formats and history ([RIO-exports], [EZ-formats]) | Requested-format text, source scope/exclusions and ordinary conversation attachment example | Present as authored examples. No separate Finance Exports section is required. RIO's removal of exported documents from the active receipt list is not copied: export is not deletion or another receipt state in this design. |
| Category create/edit/parent/type/retire ([EZ-category-edit], [EZ-category-hide]) | Preferences → categories, category editor, parent/type choices, archive replacement | Editors render; create/archive defaults fail: 04-007/008. Arbitrary edit propagation was source-inspected only, and is not claimed verified. |
| Tags, groups, edit/hide/delete/reorder ([EZ-tags]) | Tags list/count drill-down; new-tag example; reviewed tag rename | Reviewed Business travel → Work travel, three affected October entries and retained renamed result verified (`tag-rename-sources-*`). The ordinary tag-save page is a fixed November example, source-inspected only. Groups/hide/delete/reorder are upstream differences, outside the approved authored screen inventory; do not silently claim parity. |
| Default reporting currency/timezone/year start ([RIO-preferences], [EZ-preferences]) | Preferences → Reporting; account-language doorway; dated rate list/editor | Currency CZK retained after Save and reopening in the same tab, verified. This proves local form retention only. Original-currency formatting/report calculations are not thereby verified. Dated default rate recovery is 04-002. |
| Statistics defaults ([EZ-stat-defaults]) | Reporting preferences and analysis forms | EZ additionally has default chart type/range, account/category filters, sorting and keyword mode. These separate global defaults are not authored here; excluded from this delivery rather than added as new settings. |
| Locale/formatting | Existing Nessie account language, seven translated Finance menu/control catalogues | Menu's nine ordinary destinations verified in en-GB, en-US, cs, de, fr, it, es. English authored financial copy is approved. Account authority/production locale mutation is not verified by fixtures. No duplicate Finance login/settings authority is required. |
| Finance home/flat menu/icons | Real main rail/tab → Finance → Reports; phone contextual menu | Present + verified. Ordinary rows each have one icon and no repeated Finance group heading. Review catalog/reset controls are being removed, not acceptance requirements. |
| Selected-team/access/rollout | Whole-section gate; Retail empty report; view-only shared receipt/original/explanation | Member/owner/admin without platform superuser denied before mount; superuser reaches Finance. View-only original/Back/agent explanation executed; no write action on explanation. Retail reports shows no OfficeLab. Team-content retirement resets a locally edited supplier. These do not prove live UOA access enforcement or unrestricted deep-link security. |
| Shared Help, automatic assistant, control parity | `FinanceHelpLayout`, shared global rail, existing page SDK | Help opens on desktop/phone. Assistant offers Try again in the fixture's intentional connection-recovery state. WebMCP fills the report-question field and refuses a reference after navigation. No replacement Help panel or Finance-only privileged dispatcher is required. |
| Fictional CFO/PA actor/context/replies | Category report → agent request → choose PA → Send → received | Present + verified: actor, original report context and typed request retained (`agent-context-*`). No live model reply generated. |
| Agent permissions and approval preview | Denied → choose access; save a locally unchecked edit grant; reviewed tag table/apply | Local checkbox retained on reopening, denial/recovery screens reachable, tag action preview lists all three records and outcome persists. Actual grant enforcement/tool authorization belongs to production/backend contracts. |

### Upstream differences intentionally outside the approved mock inventory

- EZ [chart types and dimensions][EZ-types]: RIO/EZ are capability references,
  not an instruction to duplicate every graph. EZ includes account inflows and
  outflows separately from income/expense; income/expense by primary/secondary
  category; assets/liabilities by account and currency; total inflows/outflows,
  net cash flow, net income and net worth. Its chart variants include pie, bar,
  radar, area, column, bubble, boxplot, candlestick and Sankey. Nessie authors
  income/spending, category, balance, activity and one travel analysis example.
  Missing extra variants are explicit unapproved UI scope, not covertly counted
  as delivered and not a backend prerequisite for repairing the seven findings.
- EZ [sorting and aggregation][EZ-aggregation] includes amount/display-order/name
  sorting and daily/monthly/quarterly/yearly/fiscal-year grouping, with a
  billing-cycle type. The authored sample is monthly travel and dated balances;
  no extra global sorting/aggregation screen is required. EZ [CSV/TSV/SSV,
  Markdown, Mermaid and clipboard/file actions][EZ-formats] are not separately
  authored export catalogues here; requested files belong to conversations.
- EZ [category icon/color/description/visibility][EZ-category-edit] and tag
  groups/hide/delete/reorder are broader than Nessie's authored category/tag
  controls. Preserve the actual approved create/edit/archive/rename surfaces;
  adding a second category manager or restoring destructive upstream deletion
  semantics is not the remedy.
- RIO [P&L summary][RIO-pnl] includes revenue, expenses, profit and VAT plus
  provider-derived metrics; its [cash-pressure page][RIO-cash] has vertical
  examples. Nessie explicitly calls the displayed transaction difference neither
  statutory profit nor tax due. Real POS/provider reporting, VAT/tax filing,
  payroll, budgets, sales catalogue and new CRM remain outside scope. RIO's P&L
  source itself contains fixed display data in places; source existence is not
  a claim of verified upstream execution.
- RIO [currency and VAT preferences][RIO-preferences] do not authorize a second
  Nessie account/profile/organisation hierarchy, subscription page, financial
  backend, provider exchange-rate feed or provider export. Existing Nessie
  surfaces own identity, membership, connections, clients and conversations.

## Reproduce and limitations

From this worktree, with its own installed dependencies and initialized executor:

```powershell
$env:CHROMIUM_PATH='C:\Program Files\Google\Chrome\Application\chrome.exe'
$env:NESSIE_ADMIN_PORT='6537'
$env:NESSIE_API_PORT='6536'
$env:FINANCE_EVIDENCE_DIR='D:\BuildArtifacts\nessie\finance-completeness-20261107\04-reports-agent'
node admin/e2e/finance-mock/completeness-20261107/04-reports-agent/run.mjs
node admin/e2e/finance-mock/completeness-20261107/04-reports-agent/remaining.mjs
```

Run sequentially. Both helpers stop their Vite/browser processes in `finally`.
Port 6537 was no longer listening after the final run; the task preview tab was
closed. The final runs exited 0. Their expected-gap probes record defects rather
than treating their continued existence as an assertion failure. Fix validation
must update each expected/observed probe and inspect its actual result.

Manual browser work was also opened through the shared T3 preview. The durable
headless scripts supply the actual interaction/screenshot receipts. The main
Reports journey enters through the real shell; failure, permission and other
focused examples also use direct fixture entries, then ordinary rendered controls.
Node syntax checks and ESLint passed for all three local audit scripts. I visually
inspected representative desktop/phone report, rate, category, source, Help,
WebMCP and implementation-copy screenshots. No full build/typecheck/test suite,
database, API/worker dev service, native build, SSO login or production flow ran.
The two exact upstream source revisions were inspected, not executed. All other
owners' product work remains untouched. The final integration revision still
needs its focused rerun after the coordinator's fixes and copy removal.

## Immutable source references

[N-proposal]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/README.md#L12-L89
[N-question]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/agent_report_request.yaml#L49-L84
[N-income]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/report_income.yaml#L69-L158
[N-rate]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/exchange_rate_edit.yaml#L77-L142
[N-category-report]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/report_categories.yaml#L160-L200
[N-search]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/transactions.yaml#L76-L96
[N-fields]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/admin/src/components/features/finance/MockFields.tsx#L9-L33
[N-runtime]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/admin/src/components/features/finance/FinanceMockScreen.tsx#L47-L88
[N-form-effects]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/admin/src/components/features/finance/mock-form-state.ts#L5-L33
[N-filter]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/transaction_filters.yaml#L70-L161
[N-filter-result]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/transactions_filtered.yaml#L70-L130
[N-archive]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/category_archive.yaml#L70-L108
[N-new-category]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/category_new.yaml#L71-L103
[N-file]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/agent_file.yaml#L50-L111
[N-file-copy]: https://github.com/UnlikeOtherAI/Nessie/blob/edfd19611e5fc4f5a8ca204300c59ac8f636d802/docs/plans/2026-11-04-finance/wireframes/pages/agent_file_downloaded.yaml#L40-L56
[EZ-report]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/statistics/TransactionPage.vue#L1-L306
[EZ-report-export]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/statistics/TransactionPage.vue#L1228-L1280
[EZ-drilldown]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/statistics/TransactionPage.vue#L729-L743
[EZ-rate-save]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/exchangerates/list/dialogs/UpdateDialog.vue#L125-L143
[EZ-keyword]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/transactions/ListPage.vue#L1568-L1621
[EZ-category-hide]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/categories/ListPage.vue#L394-L407
[EZ-category-save]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/categories/list/dialogs/EditDialog.vue#L227-L251
[EZ-category-edit]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/categories/list/dialogs/EditDialog.vue#L13-L85
[EZ-tags]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/tags/ListPage.vue#L47-L281
[EZ-types]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/core/statistics.ts#L4-L136
[EZ-aggregation]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/core/statistics.ts#L200-L242
[EZ-preferences]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/base/settings/AppSettingsPageBase.ts#L82-L180
[EZ-stat-defaults]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/views/desktop/settings/StatisticsSettingPage.vue#L4-L214
[EZ-formats]: https://github.com/mayswind/ezbookkeeping/blob/ec335702d633074e8963a9a7e81123c910d73992/src/components/desktop/DataExportDialog.vue#L14-L62
[RIO-search]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/InboxPage.tsx#L21-L50
[RIO-exports]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Docs/public/tutorials/export-documents.md#L18-L35
[RIO-preferences]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/settings/general/SettingsPreferencesCard.tsx#L31-L58
[RIO-pnl]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/pnl/PnlDashboardPage.tsx#L42-L86
[RIO-cash]: https://github.com/UnlikeOtherAI/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/pages/pnl/PnlCashPressurePage.tsx#L18-L83
