# Finance catalogue retirement checklist

The [catalogue manifest](../../admin/src/components/features/finance/data/manifest.json) names 547 desktop screens and their phone counterparts. The [task assignments](finance-mock/completeness-20261107/layout/assignments.json) list 495 screen IDs in the twenty groups below and 52 review screens separately. The [per-screen register](../plans/2026-11-04-finance/coverage.md) tracks each example by group. Record the live route, exercised task, revision and desktop and phone evidence there before closing its group. The [Clients–Finance acceptance register](../plans/2026-11-07-clients-finance/evaluations.md) documents the expected behaviour for cross-product flows. Multiple example screens can map to the same live task.

| Verified | Group | Live entry point | Task to establish in live Finance |
| --- | --- | --- | --- |
| [ ] | 01 Home and access | `/finance` and the Finance section of a client record | Enter from Finance and Clients, switch team, and recover from restricted access. |
| [ ] | 02 Receipt review | `/finance/live/cash/receipts` | Review a receipt against its source and save corrections. |
| [ ] | 03 Receipt currency and lines | Receipts → receipt detail | Record line items and reconcile totals in the original currency. |
| [ ] | 04 Duplicates and conflicts | Receipts → receipt detail | Compare receipts, resolve a duplicate and recover from concurrent edits. |
| [ ] | 05 Intake and upload | Receipts → new receipt | Import a file and find the resulting receipt. |
| [ ] | 06 Scan recovery | Receipts → source file | Recover a damaged, unreadable or locked document. |
| [ ] | 07 Source evidence | Receipts → evidence | Open and retrieve the evidence for the recorded revision. |
| [ ] | 08 Accounts | `/finance/live/cash/accounts` | Create, amend, archive and restore accounts, including child accounts. |
| [ ] | 09 Transaction editors | `/finance/live/cash/transactions` | Record and correct income, expenses, transfers and balance adjustments. |
| [ ] | 10 Transaction lists and calendar | Transactions → transaction detail | Search by period and account, select multiple records and review a batch category change. Live classification currently edits one entry at a time. |
| [ ] | 11 Statement import | `/finance/live/cash/reconciliation` → statements | Review a statement, confirm its rows and handle repeat imports. |
| [ ] | 12 Reconciliation | Cash reconciliation → statement or bank line | Match entries, resolve differences, close and reopen a statement. |
| [ ] | 13 Invoice creation | `/finance/live/drafts` | Choose the debtor and save a draft with lines and terms. |
| [ ] | 14 Invoice design | `/admin/finance?section=issuer` and invoice preview | Configure the issuer, layout and tax information and inspect the document. |
| [ ] | 15 Issue and delivery | `/finance/live/invoices/preparations` | Issue an invoice, deliver it and reconcile an uncertain delivery. |
| [ ] | 16 Payments, credits and refunds | `/finance/live/settlements` and `/finance/live/credits` | Record and allocate payments, issue credits and follow refunds through the ledger. |
| [ ] | 17 Suppliers | `/finance/live/cash/suppliers` | Record a supplier bill and review its settlement. |
| [ ] | 18 Schedules and templates | `/finance/live/cash/schedules` and `/finance/live/cash/templates` | Create recurring entries, use a template and stop a schedule. |
| [ ] | 19 Reports and preferences | `/finance/live/cash/reports` | Set the reporting period and currency, inspect source rows and download an accountant handoff. |
| [ ] | 20 Agents and scenarios | Transaction or document proposals and Finance settings | Review an agent request, confirm provider delivery and recover a failed or uncertain result. The example Xero request records its result locally. |

The [bank reconciliation journey](../../admin/e2e/finance-bank/run.mjs) covers the title-row filter, matching and statement closure at desktop and phone sizes. The [invoice journey](../../admin/e2e/finance-native-summary/run.mjs) exercises client selection and clearing, and the [draft journey](../../admin/e2e/finance-drafts/run.mjs) checks an exact client link and recovery from an incomplete one. Use those results as evidence for the steps they exercise within groups 08, 12 and 13.

The 52 review screens index scenarios for reviewers. Reconcile their scenarios with the task evidence above before retiring the catalogue. For intentionally discontinued tasks, record the product decision alongside the group. At cutover remove the demo doorway, resolve bookmarked example routes, and verify links from Clients, settings, help and the website. Keep example data isolated until then.
