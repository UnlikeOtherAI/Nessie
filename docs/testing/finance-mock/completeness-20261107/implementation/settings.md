# Finance settings record-domain implementation

Schedules, templates, categories, dated rates, tags and preferences now commit
identified local records separately from editor drafts. Rent changes cannot
repair software. Missed occurrences retain their ledger movement IDs and cannot
create another entry on repeated Save.

## Ownership and revision

- Worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-b25dd5dd`.
- Branch: `t3/finance-settings-record-repair`.
- Confirmed clean starting HEAD: `a7fc3f39f6b78f5c4f119d01f241f4ca16827b98`,
  the requested parent integration base.
- Implemented and browser-exercised revision:
  `7483d81497db508cf2696cdd7ef50b78ee451bbb` (clean working tree).
- Pushed implementation commits, in order:
  `c996c4e93ea3f1618aaac6163bc9dce87de2aa26`,
  `620cb31ca9804d1b523ea39025507c64a2740746`,
  `7483d81497db508cf2696cdd7ef50b78ee451bbb`.
  The final follow-up commit updates this report only.
- Host: Maxis, Windows, Node 24.19.0, pnpm 10.22.0, installed Chrome headless.
- Historical review target remains `2b95de5b0118f879d9f94ef9ac20a95d52c14790`.
  No historical probe or benchmark was changed. No other checkout was created,
  switched or written. No subdelegation, PR, merge or watch was used.
- Read the project instructions, UI design, navigation/overlay/native-shell,
  testing/focused gates, Finance guide, implementation brief and assigned 18/19
  reports. Applied the fetched Unslop skill. ChatterBox tools were not exposed.

## Implemented behavior

| Finding | Result in this branch |
| --- | --- |
| C18-001, C18-002 / 02-004 | Stable schedule IDs own status, account and values. Visible rent/software pause, repair and normal list/detail reopening use those records. Repaired and non-monthly details expose Pause. A rent Save cannot change software. |
| C18-003, C18-008 | Monthly, weekly, yearly and custom inputs commit; Repeats reaches the existing matching editor with its draft. Calendar previews consume weekdays, interval/unit, start, missing/leap-day policy and end count/date. Invalid values stay in that editor. Hidden end drafts remain retained. New records appear through shared paging and reopen from the list. |
| C18-004, C18-005 | Resume retains Skip versus Review. Review leaves rent paused until commit; occurrence drafts are keyed by schedule and occurrence. Expense, income, transfer and balance adjustment inputs are consumed, including notes/tags. A transfer retains both movement IDs. Repeated Save/reopen returns the recorded result. A future schedule does not invent a missed date. |
| C18-006, C18-007 | Templates create/update once, reopen for review, discard unsaved edits on Back, and apply supported defaults to the originating task. The directory has one row per template; it opens the existing editor with Save and Use. Missed-entry template use keeps its schedule/date context. |
| C18-009 | Generated-entry navigation filters the existing transaction body by retained occurrence movement IDs, including both transfer legs, and has a return action. Mapping historical seed movements still depends on the ledger integration below. |
| C18-010 / 04-004 schedule portion | The retained no-match Search edits the schedules query, recovers actual matching rows and clears without losing records. |
| C19-001, C19-002 / 04-007, 04-008 | Seeded and new categories use stable IDs. Save validates and checkpoints the selected record. Drafts do not cross categories. Archive identifies the committed subject, consumes an active replacement ID, preserves history and removes the category from new-use choices. Keep/Back leaves it active. Archived readback remains visible. |
| C19-008 | Tag Save validates and creates/merges the entered tag once. Success, list readback and available-tag hints use that record. |
| C19-009, C19-010 / 04-002 dated-rate portion | Finite positive decimal rates require valid dates, supported unequal currencies and a source. Correction replaces the normalized pair/date row; Cancel restores the saved rate. The authored EUR→GBP seed report chart and stats use the same converted amount and provenance. General report aggregation remains deferred. |
| C19-007, partial | Reporting and receipt-review preferences have committed records and cancel/reopen boundaries. Reports default to the saved currency; validated report snapshots retain date range, currency, timezone and financial-year basis. Effective consumer selectors are available. Report/receipt consumers still need the integration below. |
| C19-011, local finite outcome | The authored mailbox reconnect/check sequence retains its explicit prerequisite and checked result. Directory and reopen use the same result. This is local fixture continuity, not OAuth, provider verification or a grant change. |

The existing conditional Ends behavior and template Help guidance remain covered
by their original tests. Source inventory JSON, shared header, forms, table,
paging, Help/assistant, WebMCP and overlay owners are retained. New validation
messages are translated in all seven locales; imported financial copy remains
English under the existing exception.

## Interfaces for integration

`FinanceRecords.settings` is initialized by `initialFinanceSettings()`. It owns
schedule/template collections, committed preferences/tags and their distinct
editors. Categories remain solely in `FinanceRecords.categories`; rates remain
solely in `FinanceRecords.rates`. Consumers must use committed selectors, not
`settings.*Editor.values` or raw screen field strings.

- `settings-model.ts`: `selectFinanceSchedules`, `selectFinanceTemplates`,
  `selectFinanceCategories(session, includeArchived?)`,
  `resolveFinanceCategoryForNewUse(session, stableCategoryId)`,
  `selectFinancePreferences`, `selectFinanceTags`,
  `selectFinanceMailboxConnection`, `selectFinanceReportScope`.
- `rate-record.ts`: `selectFinanceRate(session, from, to, ISODate)` performs exact
  dated-pair lookup. No rate feed, inverse or cross-rate is invented.
- `schedule-model.ts`: `previewSchedule(record, limit?)` is a bounded date-only
  calendar preview, never a clock executor. `scheduleEditorRoute` and
  `scheduleDetailRoute` retain the existing route inventory.
- `template-record.ts`: `applyFinanceTemplate(session, template, origin?)`
  returns a `FinanceTransition`. It applies defaults to the existing transaction
  draft, or to the identified missed-occurrence editor, preserving the date.
- Public editing still enters through `setFinanceSearch` / `settingsFieldChange`
  and `applyFinanceCommand`; domain reducers handle qualified screen/control
  identities. Directory commands include the stable record ID.

Schedule occurrence identity is `<scheduleId>:2026-11-01` for the two authored
missed examples. Its retained primary movement ID is
`schedule-<scheduleId>-2026-11-01`; a transfer also retains the `-received` ID.
`occurrences[date]` stores disposition, `movementId` and `movementIds`.
Creation uses **the existing `additionalLedgerMovement` seam**. There is no
second cash collection. Optional shared movement metadata added here is
`kind`, `note`, `tags`; kind values follow the authored Expense/Income/Transfer/
Balance adjustment enum. The existing transaction table also reads these saved
fields. Ledger integration must preserve both legs and their original currencies.

## Shared edits the coordinator must combine

1. `finance-records.ts`: initialize settings and seeded category records; add
   category replacement ID and optional movement metadata above.
2. `finance-transition.ts`: register the settings domain reducers and resolve
   typed schedule destinations after existing domain resolution.
3. `finance-record-presentation.ts`: compose template, preference and schedule
   projections. Report projection delegates category/rate presentation.
4. `finance-search.ts`: delegate owned fields to settings editors and bind
   `input_2296` to schedules search.
5. `FinanceMockScreen.tsx`: supply owned editor values after generic fields,
   navigate recurrence/template type choices through `useOpenRoute`, and render
   the translated validation error in the existing body.
6. Seven `finance.json` catalogs: seven validation keys.
7. `finance-session.test.ts`: replace the obsolete Office archive boolean
   assertion with the committed category record assertion. Historical pinned
   audit probes remain untouched.

Receipt, ledger and business reducers were not edited. `reduceScheduleRecord`
retires obsolete `rent_paused` / `software_fixed` flags written by the old ledger
reducer, so typed schedules remain the authority. The coordinator should remove
those old ledger cases while combining the ledger worker's branch.

## Remaining dependencies — do not mark reports complete

- **C19-003, C19-004, C19-006 remain open.** Report filter validation/snapshots
  exist, but aggregate income/categories/balances/activity and saved analysis
  definitions must consume the ledger worker's committed movement selector.
  No replacement ledger or guessed seed dataset was introduced here.
- **C19-005 and C19-007 remain partial.** The Office source filter excludes
  unrelated local movement IDs, dates and currencies, but its seed summary still
  needs aggregation from the same committed selector. Timezone/year-start basis
  and saved review defaults must be consumed by the dependent report/receipt
  implementations through the selectors above. Saving a preference alone does
  not establish fiscal grouping or receipt-readiness behavior.
- **C18-009 historical history remains partial.** Newly recorded occurrences are
  scoped correctly. The ledger worker must provide the stable IDs for any
  historical seeded movements genuinely generated by rent/software, then attach
  them to the corresponding occurrence. Do not infer that link from payee text.
- Dependent receipt/ledger/business forms should migrate new category references
  to stable IDs and apply `resolveFinanceCategoryForNewUse`; existing historical
  labels remain snapshots. This branch does not rewrite those domains' history.
- Layout-only compact-overlay changes, agent/export/access/home work and the
  Czech/UK accountant review are outside this prerequisite tranche. There is no
  claim of statutory accounting readiness.

## Verification and browser receipts

- Own frozen pnpm install with ignored scripts, no borrowed dependencies; public
  executor submodule initialized in this tree. No native, API or database server.
- `DATABASE_URL=postgresql://unused:unused@127.0.0.1:1/finance_unit_only pnpm exec
  turbo run test:finance-session --filter=@nessie/admin --concurrency=2`: **39/39**
  unit tests, including 16 settings-domain cases. **No database coverage**.
- Focused ESLint over Finance and the new settings test; strict TypeScript check
  rooted only at the pure Finance transition/presentation/settings modules.
- Translation lint, navigation surface gate (including seven root tests),
  source parity (**547 desktop / 547 phone screens**) and `git diff --check`.
  No full project build/typecheck, admin bundle, backend/provider or native check.
- Owned journey: `admin/e2e/finance-mock/implementation/settings.mjs`.
  Explicit API/admin ports `6656/6657`; only the local Vite fixture starts.
  `NESSIE_UI_CATALOG_E2E_FIXTURE=1`, installed Chrome headless, widths 1280/390,
  height 900, Nessie theme. The harness checks HTTP 200 and `@vite/client`, then
  closes its own browser/server in `finally`.
- The fixture uses this worktree's executor-protocol source alias because an
  ignored-scripts install has no protocol `dist`. No unrelated build or stubbed
  protocol implementation is needed.

Evidence root: `D:\BuildArtifacts\nessie\finance-completeness-20261107\implementation\settings`.
`before/results.json` records the actual pinned base above, loaded read-only from
Git by a Vite load hook. No checkout switch or copied source tree is involved.
`after/results.json` records the implementation revision and dirty flag.
`unit-check.log`, `navigation-check.log` and the browser logs retain outcomes.
Screenshots stay outside Git. The final run passed **42 After captures across
21 states**, at both widths, with **zero runtime errors and zero Finance API
requests**. The clean source revision above is recorded with `dirty: false`.
The pinned-base run passed **34 Before captures across 17 states**, also with
zero errors/Finance API requests. `pairs.json` maps every After capture to its
matching Before image or explains the new reachable state. The four states
without a prior equivalent are the rent-scoped reviewed occurrence result,
the newly created yearly definition reached through Repeats, Pause after
software repair, and the inspectable scheduled transfer. The coordinator can
use those explanations in the PR's Before cells. This worker opens no PR.
The owned server closed after the journeys; port 6657 had no listener at the
final checkpoint. API port 6656 was never started.

The journey enters through the real fixture Finance menu, edits/saves rent,
pauses/reopens/resumes it with a reviewed occurrence, corrects invalid recurrence,
retains hidden ending drafts, creates a yearly rule and reopens it through paging,
recovers schedule search, changes weekly days, repairs/pauses/reopens software,
records a transfer with saved note readback, creates/reopens/cancels/uses a
template, reviews/keeps/archives an identified category, rejects/corrects/cancels
a rate, reads the converted chart, commits/reopens/cancels preferences, saves the
entered tag, completes the finite local connection check, and records an explicit
balance adjustment. Results record runtime errors and Finance API requests.

The first browser attempts exposed harness prerequisite/timing issues (the
protocol source export, lazy menu loading, header Back naming and paging settle),
which were corrected in the owned journey. Screenshot review found a clipped
phone date list, tiny chart text, an unscoped occurrence-result title and stale
search-field readback; the final body uses separate occurrence rows, a readable
chart viewport, the owning record's title and the displayed query that produced
the results. These repairs have focused regression assertions. No live SSO, actual connector,
provider, backend, persistence across reloads or native behavior is claimed.
