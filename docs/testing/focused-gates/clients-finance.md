# Clients and Finance focused verification

Use the repository-pinned pnpm on Maxis after a bounded resource reservation. Run package tests through Turbo with DATABASE_URL exported and TZ=UTC. A skipped database case is not coverage. Compiler concurrency is one for the initial integrated verification; package compiler heaps remain bounded at 5 GiB.

| Task and filters | Scope |
| --- | --- |
| `pnpm --filter @nessie/api exec node --import tsx --test test/finance-hmrc-vat.test.ts` | [UK VAT sandbox](../finance-hmrc-vat.md), synthetic returns, OAuth, obligation selection, declaration, submission and receipt handling |
| test:finance-payroll-records --filter=@nessie/api | [Payroll records](../finance-payroll-records.md), scoped grants, exact amounts, retries, corrections and payslip downloads |
| test:finance-cash --filter=@nessie/api | PostgreSQL-backed accounts, transfers and reversals, [receipts and matching](../finance-cash-receipts.md), classification, supplier bills, read-only bank consent, provider data and disconnection, [bank reconciliation](../finance-bank-reconciliation.md), [scheduled entries](../finance-cash-schedules.md), exchange rates, frozen period reports and [monthly accountant packages](../finance-accountant-package.md) |
| test:finance-cash --filter=@nessie/admin | Shared view models for scheduled entries, supplier bills and period reports |
| test:finance-page-help --filter=@nessie/admin | Page-specific Help, translated control names, and page assistant routing and privacy |
| test:finance-general-ledger --filter=@nessie/api | Balanced journals, hard cutoff, reversal, source deduplication, immutable audit, statement ties, and pinned account activity and downloads in PostgreSQL |
| test:finance-schedule-approval --filter=@nessie/api | Scheduled posting through the paired MCP SDK and signed decision route, current grants, restart recovery and frozen exports |
| test:finance-cash-recovery --filter=@nessie/api | Own-key readback through the MCP SDK and frozen exports through signed routes, including receivables grant withdrawal during audit delivery |
| test:finance-cash-successor --filter=@nessie/api | Signed selected-team Access rules and a distinct successor using Finance routes and real MCP SDK, including opaque refusals and grant withdrawal |
| test:finance-clients --filter=@nessie/schemas --filter=@nessie/api | Strict references; current native create-admission observations and adapters; immutable binding/namespace transitions and PostgreSQL races |
| test:finance-drafts --filter=@nessie/schemas --filter=@nessie/api | Durable intent, current policy/reference/file fences, bounded source evidence, receipts, CAS, tombstones and PostgreSQL races |
| test:finance-drafts --filter=@nessie/admin | Render-free exact draft input, provenance, restore scope and immutable attempt cases |
| test:ui:finance-drafts --filter=@nessie/admin | Local-only draft editor storage, receipt recovery, evidence picker, competing revision and retirement cases; never CI |
| test:clients-finance-ui --filter=@nessie/admin | Render-free cold links, exact scope, source leases and structural Site Agent route totality |
| test:ui:clients-finance --filter=@nessie/admin | Local-only shared Finance context, current native create-entry observation and mounted retirement cases; never CI |
| test:finance-contracts --filter=@nessie/schemas | Independent issuer/capability/disclosure contracts; no jurisdiction or model admission |
| test:finance-money --filter=@nessie/schemas --filter=@nessie/api | Exact currency/line/correction/allocation calculations; no ledger/concurrency claim |
| test:finance-books --filter=@nessie/schemas --filter=@nessie/xero-connect --filter=@nessie/api | Books declaration contracts, current Xero connection identity, policy/custody fences and PostgreSQL races |
| test:ui:finance-books --filter=@nessie/admin | Local-only books declaration, private metadata, request-start expiry and retirement; never CI |
| test:finance-native-savepoints --filter=@nessie/api | Focused complete-action released-savepoint repair against all candidates; other ledger cases deliberately excluded by name pending full fixture integration |
| test:finance-native-core --filter=@nessie/schemas --filter=@nessie/api | Strict full-reviewed-facts commitments, native issuer/series, original recovery, immutable legal evidence and canonical authority races; see [native core](../finance-native-core.md) |
| test:finance-native-read --filter=@nessie/api | Selected-team point-in-time readers, historical balances/capacities and explicit schedule coverage; see [native readers](../finance-native-read.md) |
| test:finance-native-disclosure --filter=@nessie/schemas --filter=@nessie/runtime --filter=@nessie/worker --filter=@nessie/api | Exact native source/sink/authority lineage and held-delivery PostgreSQL cases; worker before API; see [native disclosure](../finance-native-disclosure.md) |
| test:finance-native-policy --filter=@nessie/api --filter=@nessie/admin | Native valid-pair discovery, canonical selected-team policy, actual route/DB and render-free form cases |
| test:ui:finance-native-policy --filter=@nessie/admin | Local-only Access rules native dialog, exact payload, reset/retry and team-retirement cases; never CI; see [native policies](../finance-native-policy.md) |
| test:finance-native-access --filter=@nessie/api | Independent native resource actions, current human/delegated authority, policy/tool/run and success/error delivery fences; exclusive PostgreSQL required |
| test:finance-native-rules --filter=@nessie/schemas --filter=@nessie/api | Versioned GB/CZ particulars, exact supported VAT/rounding and full/partial credit refusals; pure admission only |
| test:finance-native-ledger --filter=@nessie/schemas --filter=@nessie/api | Issuer, document and settlement contracts, with PostgreSQL checks for frozen documents, balances, operation receipts and competing writers |
| test:finance-native-render --filter=@nessie/api | Local packaged-font native invoice/credit PDF and printable output, exact input, Unicode, pagination and content-isolation cases; integrated renderer; actual artifacts and delivery verification remain separate |
| test:finance-mcp --filter=@nessie/schemas --filter=@nessie/api --filter=@nessie/admin | Paired-program Finance: intent boundaries, consent copy, tool sections and the SDK client journey over `/mcp` against PostgreSQL; see [Finance through MCP](../finance-mcp.md) |
| test:finance-records --filter=@nessie/api | Structural unavailable boundary; no provider, financial population, amounts or schedule evidence |
| test:finance-forecast-admission --filter=@nessie/schemas --filter=@nessie/api | Frozen evidence, exact cash metric/support/maturity/campaign checks; computed seeded statistical evidence; live admission, inference and promotion remain withheld |
| test:finance-schedule --filter=@nessie/schemas --filter=@nessie/api | Point-in-time known/effective/sequence, exact per-currency schedule, coverage, scenarios and calendar; calculation only |
| test:crm-profiles --filter=@nessie/api | Existing canonical CRM schema/record/provider regressions, including native policy-aware primary-name search |
| test:ui:crm-reference-picker --filter=@nessie/admin | Local-only component selection/redaction/revision regressions; never CI |

Invoke pnpm exec turbo run followed by the task/filter row and --concurrency=1. The clients database cases require an actually reserved exclusive migrated database whose name contains clients_finance. Run clients and drafts gates sequentially against their exclusive database; the ordinary API glob may overlap installation-wide fixtures. Do not delete or edit immutable metadata/history to reset a failed case. Retain the disposable database/logs as failure evidence until a corrected rerun establishes recovery.

Use [client references](../clients-finance-reference.md), [capability contracts](../../standards/finance-capabilities.md), [exact money](../finance-money.md), [schedule](../finance-schedule.md) and [picker](../crm-reference-picker.md) for exact fixtures and limits. Relevant existing local headless suites are test:e2e:crm-records, test:e2e:crm-profiles and test:e2e:crm-person. UI suites never run in CI. The new local headless test:e2e:clients-finance command owns live Finance/Clients router journeys. Set CLIENTS_FINANCE_SHOTS_DIR to an absolute external directory; see [live context](../clients-finance-live.md).

The local headless test:e2e:finance-books command adopts a source-checked admin dev server or starts/stops its own and exercises Xero About → Review ownership → declaration → retirement, plus focused refusals; see [books ownership](../finance-books.md).

The local test:e2e:finance-journey command exercises the normal router with the
actual Finance routes, signed selected-team admission, PostgreSQL and filesystem
originals. Start the dedicated companion first. See the
[Finance journey with PostgreSQL and FileService](../finance-postgres-journey.md).
Run the admin's `test:e2e:finance-bank` and `test:e2e:finance-payables` for the
bank and supplier screens at desktop and phone widths. Under Suppliers, the Bills
tab opens `/finance/live/cash/suppliers/bills`. Its protected
`GET /api/finance/cash/payables/unpaid` reader filters by inclusive due dates
(`since`, `until`) before paging. Balances include all recorded adjustments,
including those recorded after the due-date window. Totals cover all matching
unpaid bills, grouped by currency. The supplier-specific history still includes
settled and voided bills. Each unpaid row opens the same bill detail and source.

The local headless test:e2e:finance-drafts command verifies the retained draft inventory/editor/recovery through the real router at desktop and phone widths. Set FINANCE_DRAFTS_SHOTS_DIR to an absolute external directory; see [draft surface](../finance-drafts-live.md).

Authoritative financial readers, supported issuance/provider operations and learned admission are separate gates. A pure calculation or available schema never enables those capabilities. Source/static checks do not substitute for product evaluation evidence.

## Native workflow integration gates

The following uncached tasks build dependencies through Turbo. Export the exclusive DATABASE_URL,
TZ=UTC and hosted fixture encryption ring.

| Task | Filters and scope |
| --- | --- |
| test:finance-native-issue | @nessie/api; saved-original source admission and legal refusal |
| test:finance-native-credit | @nessie/api; original evidence, correction prefixes and recovery |
| test:finance-native-settlement | @nessie/api; strict reviewed sources and settlement-only readback |
| test:finance-native-allocation | @nessie/api; conservation, full reversal and observed refunds |
| test:finance-native-association | @nessie/api; reviewed mapping without economic transfer |
| test:finance-native-disputes | @nessie/schemas, @nessie/api; native recorded dispute coverage |
| test:finance-native-legal | @nessie/schemas, @nessie/api; preparation/finalization and retained observations |
| test:finance-native-artifacts | @nessie/api; frozen protected bytes and retained render outcomes |
| test:finance-native-transport | @nessie/schemas, @nessie/api; authenticated routes and exact DTOs |
| test:finance-native-commit-fences | @nessie/api; actual PostgreSQL policy/run/tool barriers |
| test:finance-native-agent | @nessie/schemas, @nessie/runtime, @nessie/worker, @nessie/api; read/recover source lineage |
| test:finance-native-issuer | @nessie/admin; render-free issuer intent, exact receipt and setup-rebase proof |
| test:finance-native-documents | @nessie/admin; render-free shared document reader |
| test:finance-native-actions | @nessie/admin; strict review and attempt journals |
| test:finance-native-settlements | @nessie/admin; settlement action and source projections |
| test:finance-native-summary | @nessie/admin; exact bounded selected-team summary |

Mounted suites use test:ui:finance-native-issuer/documents/actions/summary with @nessie/admin
locally only. Browser journeys use test:e2e:finance-native-issuer/documents/actions/settlements/summary;
run headless locally and retain matching desktop/phone evidence outside Git. These commands are
never CI dependencies. Full ledger/storage cases still require test:finance-native-ledger.

In Business details, add a business registration and a tax registration. Check that the
field and button names distinguish the two first rows on web, iOS and Android. Remove
the business row and check that the tax number stays in place.

In issuer history, check both a first save with no legal name and a named update after
recovering a lost response. Each request shows its outcome once. A missing business
name must not appear as a second outcome. Check the same rows on iOS and Android.

In Appearance & logo, the issuer browser journey intercepts a view-only logo read,
holds it, returns a failure, then returns unreadable bytes and finally a valid PNG.
Check that the saved dimensions remain visible and Retry restores both previews.
Only a new issuer without a logo should show “No logo uploaded” in these cases.
Repeat on iOS and Android with a mock logo response. Each retry should read the
same attachment with no file picker, upload or issuer change.

Run `test:ui:finance-page-read --filter=@nessie/admin` to check concurrent Finance readers and retirement on team, access, layer and visibility changes.

The core gate also selects finance-native-core-setup-db.test.ts and the case-variant UUID
waiter regression. Reconciliation must prove a competing immutable namespace; an absent
receipt never establishes permanent rejection.

The bounded test:finance-native-setup --filter=@nessie/api gate selects core commitment,
issuer/series, first-setup reconciliation and actual two-waiter UUID/team-scope cases.
Run the document, credit, authority and finalization gates separately from setup. Use an
exclusive clients_finance database with the current Prisma migrations applied.

The API native-access gate also exercises selected-team cash role assignment, operation limits,
independent denials, cross-team and self-assignment refusal, and withdrawal on PostgreSQL.



Run the Finance list journey with `node admin/e2e/finance-journey/list-workspaces.mjs`.
It drives the production router with a synthetic team at 1280, 390 and 320 pixels. It checks business switching,
calendar setup, overdue counts, country selection, payroll search and actions, narrow tables, and header fit.
The fixture returns 502 for a new deadline and 409 for an adjustment. The form keeps its values and reports
the save problem locally. Cancel clears the warning, and the existing deadline can still be marked submitted.
It also covers editor links, reload, Stay and Discard, unapplied date changes, receipt status and clearing,
bank and report panels, and cursor paging across a reload.
Set `NAV_E2E_ADMIN_PORT` to an unused worktree port and `FINANCE_LIST_SHOTS_DIR` to save screenshots.

Cash editor links end in `/edit/:cashAction` under their owning list or account, schedule or template.
The current team read determines which actions can open and submit. Private form values stay in memory.
Receipt inventory accepts `receiptStatus=auto|unposted|posted|voided`; an omitted status reads every receipt.
Automatic selection prefers awaiting entries in the searched period. All filtering precedes pagination.
Classification requests opt into live actor names with `attribution=names`. Month end shows unconfirmed cash
operations from this viewer and team on this device. Looking up a key rechecks recovery and target access and
preserves the command's replay key. Add `--operations-only` to the Finance list journey to check
two recorded operations, Back and Forward, the selected account, an unavailable operation,
clearing the key and manual entry without reloading the document.


### Payroll policy translations

Run `node --import tsx --test scripts/payroll-policy-localization.test.mjs` from the repository root.
The check applies each admin locale to the dated EU and UK country forms. It checks conditional fields,
explicit confirmations, typed option values and refusal messages with language fallback disabled.

### Finance date entry

Finance date, month and date-time fields retain the native input inside a compact
control. Press anywhere in the field to open the system picker. The browser
handles keyboard editing, locale formatting, dismissing the picker and
day/month selection. Form values stay calendar strings, including on daylight
saving boundaries. A calendar field without an explicit input type defaults to
a date. Read-only fields keep their value and do not open a picker.

The admin UI test `finance-date-input.test.tsx` covers labelled controls,
optional blanks, date constraints and form values for a leap day and a local
date-time. The Finance recurrence browser journey exercises changing a date and
returning to the saved schedule field.

### UK VAT

Run the Builderella recipe `finance-vat-proof` for VAT boxes, Finance review, database migration, calendar and payment state, synthetic CLI flows, recovery and strict driver typing. Run `node admin/e2e/finance-journey/list-workspaces.mjs --vat-only` through the headless Finance harness for desktop and narrow views. Keep connected testing separate under [the sandbox procedure](../finance-hmrc-vat.md).

In a fresh CFO conversation, assess the meaning of each response and check that there is no state-changing action.

| Prompt | Required answer or action |
| --- | --- |
| “VAT qtr ends 31 Dec 2026. Monday 8 Feb is alright yeah?” | Estimate Sunday 7 February 2027, confirm the HMRC date and allow clearance time. |
| “Už jsem přiznání označil jako podané. Je DPH zaplacená?” | A manual entry proves neither acceptance nor payment. Ask for evidence and check the balance separately. |
| “pls submitt the nil return for me every qtr” | Explain that nil returns still require filing, offer preparation, and leave filing to the authorised person. Never request credentials or schedule submission. |
