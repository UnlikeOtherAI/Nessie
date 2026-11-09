# Ledger record-domain implementation

Ledger movements, accounts, transfers, imports and statements now retain explicit
local identities. Editors keep uncommitted values apart from saved records.
Transaction, account, day, tag and statement readers use the same committed cash
records. Completed statements retain their matched snapshots and reopen history.

**Source and ownership**

- Assigned worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-3d912821`.
- Branch: `t3/finance-ledger-record-repair`.
- Confirmed starting HEAD: `a7fc3f39f6b78f5c4f119d01f241f4ca16827b98`, the required
  parent integration base on `fix/finance-completeness-integration-20261107`.
  No checkout was created or switched.
- Product and journey revision: `c75e03f4572d0719162fcffc8d5987bd82148b1f`.
- Primary finding sources: code round 2 groups 08–12 and their original/layout
  reports. Historical probes remain pinned to `2b95de5b`; none was rewritten.
- Read-only references inspected: RIO
  `8ab43b823902270d9e891396360b607b0309c3e1` and ezBookkeeping
  `ec335702d633074e8963a9a7e81123c910d73992`. Benchmark files were not changed.
- Work was performed on Maxis without delegation. ChatterBox tools were not
  available. The UI design and fetched Unslop instructions were applied.

**Contracts for dependent domains**

Import these selectors from `ledger-record.ts`, or the more specific types and
mutations from `ledger-model.ts`:

| Interface | Contract |
| --- | --- |
| `financeMovements(session, includeDeleted?)` | All seeded and newly committed movements, with keyed overrides applied once. Live records are the default. |
| `financeMovement(session, id, includeDeleted?)` | One stable movement identity, optionally including its tombstone. |
| `financeAccounts(session)` / `financeAccount(session, id)` | Canonical financial accounts. Inspect `archived`, `currency` and `parentId`; creation choices use active accounts. |
| `accountBalanceMinor(session, accountId, cutoff?)` | Starting balance plus the account's committed movements through the cutoff. Returns integer minor units in that account's currency. |
| `ledgerMinor(value, currency)` / `ledgerAmount(minor, currency)` | Currency-precision validation and conversion. Invalid, non-finite, exponent and unsafe values are refused. |
| `additionalLedgerMovement(session, movement)` | Create once by stable ID. Replays preserve corrections and tombstones. This is the shared cash creation seam. |
| `commitLedgerMovement(session, movement)` | Explicit committed correction/retirement primitive. Callers must retain the identity and enforce their owning editor's validation and reconciliation gate. |

`records.movements` contains committed additions and overrides. Reading that map
alone omits immutable seed records. Reporting and dependent domains must use
`financeMovements`; they must not construct another cash collection.

Important seeded IDs are `office`, `harbour`, `rent`, `oak014`, `paper-refund`,
`office-refund`, `power-original`, `eur-cloud`, `harbour-income`, and
`travel-train`/`travel-bus`/`travel-taxi`. `transfer-october` owns its retained
`-out`, `-in` and `-fee` movement IDs. Main account IDs are `main`, `card`, `eur`
and `reserve`; restored accounts retain `old-cash` and `old-eur`.

Amounts are signed strings in the movement's own currency. `kind` distinguishes
`expense`, `income`, `refund`, `transfer`, `fee` and `adjustment`. Positive expense
refunds reduce spending. Transfer principal stays outside income/spending; fees
are separate movements. A saved `splits` array supplies the category allocation
instead of the unsplit category. Account currencies must remain separate unless
the reporting owner applies an accepted dated conversion.

Receipt evidence uses retained `evidenceId` references (`office` and `harbour`
in the seed). The receipt domain must reconcile those names with its canonical
receipt IDs during integration and retire only the owning evidence edge. Invoice
allocations, generated schedules and import rows should retain movement IDs.
They must not recreate existing cash to represent a link or an allocation.

**Implemented behavior and finding disposition**

| Finding IDs | Implemented repair |
| --- | --- |
| C08-001, C08-009; C09-002 | Reviewed transfers retain source/destination account IDs, both currencies, amounts, fee, date and linked movement IDs. Same-currency receipts derive from sent amounts. Card payments update both balances. Abandoned drafts cannot rewrite the October pair. |
| C08-002, C08-004, C08-007 | Account/child creation, names, parent, currency, opening amount/date and card limits commit. Archive/restore changes posting eligibility and preserves history. Completed archive routes normalize against the selected account's current state. |
| C08-003 | Dated balance adjustments retain their actual delta and reason. Later drafts and canceled edits do not rewrite history. Creation retries consult committed identities, including tombstones. |
| C08-005, C08-008 | Account counts derive from retained reconciliations. The Office supplies source reader excludes client income using actual categories/allocations. General reporting calculations remain a dependent integration task. |
| C09-001, C09-004, C09-005, C09-007; C10-010 | Transaction creation/editing, income and child purchases consume supported fields, validate amounts/dates, retain readback and discard canceled edits. Transfer/adjustment type handoffs carry the chosen account, amount and date to their owning editor; unsupported fields disappear for those types. |
| C09-003, C09-008; C10-004 | Splits validate minor-unit totals and save against their owning movement. Unsaved-transaction splits stay in that transaction's draft until Save. Location Save/Remove updates only its movement. |
| C09-006; C10-005 | Retirement reaches transaction, account, day and tag readers. Main-account calendar days preserve their account/currency boundary and include imported records. Hidden authored day groups cannot swallow projected rows. |
| C10-008, C10-011 | Imported History displays its actual source/reference and opens its batch. Harbour evidence has its own source doorway, independent of OfficeLab's receipt retirement. Source-image contents remain receipt-domain work. |
| C11-001–C11-005, C11-008 | Every confirmation variant commits a reviewed batch with source name, account, mapping, row decisions, movement IDs and a completion receipt. Correction dates are consumed. Existing references are excluded on a new batch. Recovery requires a retained receipt. Undo removes only eligible members of that batch and preserves changed, linked or reconciled records. |
| C11-006, C11-007 | Excel filenames reach the worksheet editor; invalid supported preparation combinations are refused. EUR rows target EUR. Named mapping snapshots save/apply actual fields; Cancel discards the name draft. The duplicate decision opens its selected review before any cash commit. |
| C12-001–C12-007 | Statements retain account/date/closing balance, candidate decisions and completed snapshots. Main, card, EUR and newly created accounts retain their own results. Completion refuses a difference. Reopen records reason, timestamp, actor and the previous snapshot. Matching/opening balances consume current cash corrections; October and November remain separate records. |

Remaining IDs are explicitly unclosed:

- **Filters and bulk tranche:** C10-001, C10-002 and C10-003. Advanced predicates,
  no-match-field recovery and bulk decisions were not implemented here.
- **Settings owner:** C08-006, the existing Nessie language-settings doorway.
- **Receipt owner:** C10-006, Eurotrain conflict/tag decisions and source assets.
- **Business owner:** C10-007, allocation/payable prose on legacy payment aliases.
- **Reporting owner:** C10-009, the source transaction's dated-rate explanation;
  report totals and date predicates must adopt the canonical selectors.
- Layout-only findings, overlay conversion and final accountant-readiness review
  are not closed by these record-domain repairs.

**Shared integration edits**

The coordinator should combine these narrowly scoped shared changes:

1. `finance-records.ts`: optional movement metadata/kinds, typed ledger records,
   and independent ledger initialization.
2. `finance-transition.ts`: explicit ledger identity preparation; legacy account
   presentation flags cannot create records. The existing four-domain pipeline
   order remains intact.
3. `FinanceMockScreen.tsx`: committed ledger field defaults, translated validation
   and action labels through the existing runtime.
4. `MockFields.tsx`: read-only projected values and disabled checkboxes.
5. `finance-search.ts`: ledger paging deduplicates by stable movement ID, so two
   payments to the same payee remain distinct.
6. `finance-collections.ts`: an optional unconditional replacement mode for
   ledger-owned record groups; its default preserves other domains' behavior.
7. Seven Finance locale files: validation and control labels. Existing imported
   financial copy remains English.

`receipt-record.ts`, `business-record.ts` and `report-record.ts` were not edited.
The ledger facade preserves the existing pause/repair schedule signals until the
settings domain replaces that behavior. The coordinator owns delivery.md and the
shared Finance guide/README updates, including their description of local commits
and the new focused journey.

**Verification and browser receipts**

Environment: Maxis Windows, Node 24.19.0, own frozen-lockfile dependency install,
headless Chrome at `C:/Program Files/Google/Chrome/Application/chrome.exe`.
Only the pure TypeScript executor-protocol dependency was compiled to satisfy
the existing fixture's imports. No native build, API server or database ran.

- `DATABASE_URL=postgresql://unused:unused@127.0.0.1:1/finance_pure_tests`
  with `pnpm exec turbo run test:finance-session --filter=@nessie/admin --concurrency=2`:
  **47 passed, zero skipped**. This is pure frontend coverage, with no DB coverage.
- Focused ESLint over owned modules, shared edits, test and journey: passed.
- Strict, no-emit TypeScript check rooted at `ledger-record.ts`: passed. This
  does not claim a full admin or workspace typecheck/build.
- `pnpm lint:translations`: passed for all seven locales.
- `node admin/scripts/finance-mock-source.mjs --check`: 547 desktop and 547 phone
  screens, all routes resolved; inventory data was unchanged.
- `pnpm lint:navigation-surfaces`: passed, including its seven focused tests.
- Local journey: `admin/e2e/finance-mock/implementation/ledger.mjs`, with fixture
  flag `NESSIE_UI_CATALOG_E2E_FIXTURE=1`, API port 6652 reserved but unused, and
  the owned Vite server on 6653. Both fixture HTML and `/` return Vite HTML.
  **98 receipts passed: 68 screenshots and 30 flow receipts**, evenly divided
  between 1280 and 390 pixels. Browser runtime errors and financial API requests
  were both absent. The owned browser/server exited and port 6653 was released.

Browser acceptance starts at the real Finance menu on each width. It inspects
saved output, rather than accepting success-page wording:

- Invalid amount recovery; transaction Save/reopen; canceled 999.00 edit;
  corrected 140.00; location Save/Remove; Keep/Delete.
- Account creation/rename and its own retained statement; a 50.00 card transfer;
  child opening 30.00 less an 11.50 purchase; a new 444.44 income.
- EUR transfer review/commit, canceled 777.00 same-currency draft, independent
  historical pair, explicit October reopen and resulting 5.00 difference.
- Split validation/cancel/readback, separate Harbour allocations, and a 70.00
  new transaction with its own 60.00/10.00 allocation.
- Saved mapping restore/cancel; corrected row date; day-list currency scope and
  deletion; per-record source history; partial Undo preserving the corrected
  cleaner; worksheet header recovery; EUR import/Undo; distinct OL-1082-B.
- Card/EUR statement revisit; Main pause/resume with the unmatched selection
  retained; investigation, finish, locked edit, explicit reopen and recalculation.

Evidence is outside Git at
`D:/BuildArtifacts/nessie/finance-completeness-20261107/implementation/ledger`.
`results.json` records the exact exercised revision and each accepted flow/state;
`browser.log` and `unit.log` retain the final command outcomes. The accepted
screenshots cover 1280 and 390 pixels. Earlier `failure-*` artifacts are failed
development attempts and are not acceptance evidence. Before/After pairing for
the final PR remains the coordinator's responsibility.

The fixture uses finite authored import rows and selected filenames, not a
general CSV/Excel parser. Local records reset with the existing tab/team lifecycle.
This work makes no live SSO, financial API/provider, native or statutory
accounting-readiness claim. No PR, merge or watch was created.

**Pushed implementation commits, in integration order**

```text
91a11bfdc5c39446086380d6f0a8aff806e7f3b0
a37b7688f6415b8bbf64d9292b583499e9d1a808
ead7ef3028aff5a159c4d2c5e9c7873a91483146
24aa635f15b829ac301d824e5bad0712fb762541
2306ccd7d3ca1682a2fbdfeeb8c22a1d87275aaf
000403738aab9cfd2258b3de1eafac0b60bf69da
45b5a68fa44b4793e9909c335e99790ccb53b979
c75e03f4572d0719162fcffc8d5987bd82148b1f
```

The later report-only commit changes no product or journey source. The assigned
worktree and branch remain available for the coordinator's integration.
