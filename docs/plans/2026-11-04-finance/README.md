# Finance interface proposal

Status: wireframe review. The user must review this prototype before production implementation begins.

## Problem

Nessie needs one reachable Finance workspace below Clients. It should combine everyday bookkeeping with receipt and invoice workflows, using new native code. Receipts in Order supplies useful receipt structure and status semantics; ezBookkeeping supplies the capability inventory. Neither application is embedded.

## Current behavior

`admin/src/navigation/nav-items.tsx` owns the shared top-level order. Finance does not exist. `docs/standards/localization.md` defines seven UI languages and UOA locale authority. `docs/standards/team-model.md` defines the selected-team boundary. `packages/xero-connect` already owns the first-party Xero connection. Receipts in Order revision `6d946a193951446a80f54d23be236e35ebbb1f93` defines Processing, Needs review, Ready, Duplicate and Failed. ezBookkeeping revision `ec335702d633074e8963a9a7e81123c910d73992` supplies accounts, transactions, reconciliation, recurrence, imports and analysis.

## Desired behavior

People can capture a receipt, review its source and amounts, link it to a transaction, reconcile an account, issue an invoice, record payments, inspect reports and ask their agents to do the same work. Every list and detail has an in-context agent doorway. Exports are agent requests that return files in the existing conversation, not another Finance section.

## Design

The desktop shell places Finance after Clients. The Finance menu owns Overview, Receipts, Transactions, Accounts, Invoices, Suppliers, Scheduled entries, Reports and Preferences. Categories, tags, tax defaults, intake and connection links live under Preferences or their relevant forms. Mobile opens a compact Finance menu and dedicated single-column pages; source previews and editing are separate mobile steps.

The same sample team and records appear throughout. All figures are fictional. Wireframes show behavior, information hierarchy and navigation, not production typography or theme. All visible actions must navigate, open a working overlay, or visibly update prototype state. Scenario controls and the review map are prototype chrome, outside the proposed product.

### Receipt states

| State | Meaning | Next action |
| --- | --- | --- |
| Processing | File retained; extraction is running | Leave and return; do not re-upload |
| Needs review | Amount, date, supplier, category or duplicate check needs attention | Compare source, correct fields, mark ready |
| Ready | Document reviewed and available for use | Link a transaction or ask an agent |
| Duplicate | Kept as a non-counting alternative to a chosen document | Inspect the canonical document or decision history |
| Failed | Source retained but extraction could not complete | Retry processing or enter details manually |

Document status does not imply payment, ledger posting, bank matching or external accounting delivery. Receipt, supplier bill and credit note are document types. Invoice draft/issued/partial/paid/overdue/cancelled is a separate workflow. Account reconciliation is a separate fact.

### Financial integrity and agent parity

- Original evidence, extracted fields, invoice obligations, account transactions, payments and reconciliation statements remain separate linked records. A receipt or issued invoice alone is not another counted cash movement.
- Amounts preserve currency-specific decimal precision, zero versus unknown, and dated exchange-rate provenance. UI locale changes formatting only. Missing rates exclude the affected amount with a visible explanation.
- Every human capability has structured agent access with the same selected-team, current-user and object permissions. Read/search/filter, create/edit, evidence access, status transitions, duplicate decisions, imports, reconciliation, schedules, reports, preferences and audit reads are covered.
- Agents use existing Nessie conversations, attachments, tool grants and approval cards. Export requests carry an explicit selection/filter snapshot, currency/date basis and requested format. Results show included records, exclusions and downloadable files; sending externally requires the ordinary explicit recipient action.
- Financial changes use stable retry keys and revision checks. A lost response must not create a second transaction, invoice or import. Bulk partial results name the unchanged rows and preserve recovery.
- UOA remains the identity authority. Finance requires an explicit enabled flag and the current installation-superuser permission for the initial rollout, plus current selected-team access. An off or unavailable flag denies access, including agent work; no local SSO identity copy is introduced.
- Existing Clients own customers; existing Apps own provider connections. The prototype includes those doorways without proposing duplicate management surfaces.

## Implementation order after review

1. Agree on receipt/transaction/invoice links, money precision and access contract.
2. Build the UOA availability integration and native Finance navigation.
3. Implement receipt intake/review and linked accounts/transactions with agent tools in the same tranches.
4. Add invoices/payments, reconciliation, recurrence, imports and reports, each with agent parity.
5. Complete seven-language copy, real browser journeys, relevant API/worker checks and migration verification before release.

## Edge cases represented

Empty setup, unknown amounts, zero amounts, multi-currency totals, stale/missing rates, processing delay/failure, unsupported/encrypted upload, partial upload, manual entry, receipt conflicts and unsaved edits, duplicate keep/separate decisions, document history, credit notes/refunds, split transactions, transfer fees, archived accounts, statement mismatch, partial reconciliation, locked-period correction, duplicate import and uncertain completion, bulk partial results, partial invoice payment, cancellation, schedule failure, report loading/no data/failure, agent scope/approval/denial/retry, expired access, feature-off and team switching.

## Non-goals

No production Finance code or live flag mutation before user review. No embedded upstream application, separate Finance login, copied UOA profiles, export catalogue, payroll, tax filing, invented budgets, provider subscription management or new customer CRM. Agent-generated files remain part of ordinary chat. English wireframe copy is a design artifact; production delivery requires all seven supported locales.

## Review and verification

WF CLI schema validation and static build must pass. Headless Playwright must visit every route, click each navigation/action edge and check relevant multi-step journeys at 1280px and 390px. Review findings and adopted/deferred decisions are recorded alongside the prototype. Screenshots are evidence of this mock interface only; they do not prove backend functionality.
