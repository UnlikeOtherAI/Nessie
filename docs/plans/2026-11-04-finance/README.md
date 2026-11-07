# Finance interface proposal

Status: frontend-only mock workspace in Nessie.
The user requested every desktop and phone screen with mock data and no backend
functionality. See [the mock workspace contract](../../testing/finance-mock.md).
The source wireframes remain the reference inventory; production Finance is separate.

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
- UOA remains the identity authority. Production Finance requires an explicit enabled flag and the current installation-superuser permission for the initial rollout, plus current selected-team access. An off or unavailable flag denies access, including agent work; no local SSO identity copy is introduced. The greenfield mock is deliberately visible to every signed-in team member by the user's instruction; its fictional access states do not grant real authority.
- Existing Clients own customers; existing Apps own provider connections. The prototype includes those doorways without proposing duplicate management surfaces.

## Production implementation order

1. Agree on receipt/transaction/invoice links, money precision and access contract.
2. Add authoritative UOA availability and access checks to the Finance navigation.
3. Implement receipt intake/review and linked accounts/transactions with agent tools in the same tranches.
4. Add invoices/payments, reconciliation, recurrence, imports and reports, each with agent parity.
5. Complete seven-language copy, real browser journeys, relevant API/worker checks and migration verification before release.

## Edge cases represented

Empty setup, unknown amounts, zero amounts, multi-currency totals, stale/missing rates, processing delay/failure, unsupported/encrypted upload, partial upload, manual entry, receipt conflicts and unsaved edits, duplicate keep/separate decisions, document history, credit notes/refunds, split transactions, transfer fees, archived accounts, statement mismatch, partial reconciliation, locked-period correction, duplicate import and uncertain completion, bulk partial results, partial invoice payment, cancellation, schedule failure, report loading/no data/failure, agent scope/approval/denial/retry, expired access, feature-off and team switching.

## Non-goals

Real Finance operations and live flag mutations remain outside this mock delivery.
No embedded upstream application, separate Finance login, copied UOA profiles,
export catalogue, payroll, tax filing, invented budgets, provider subscription
management or new customer CRM. Real agent-generated files remain part of ordinary
chat. The user approved English imported screen copy for the in-app mock;
Nessie's navigation and mock-mode controls support all seven UI languages.

## Review and verification

WF CLI schema validation and static build must pass. Headless Playwright must visit every route, click each navigation/action edge and check relevant multi-step journeys at 1280px and 390px. Review findings and adopted/deferred decisions are recorded alongside the prototype. Screenshots are evidence of this mock interface only; they do not prove backend functionality.

The prototype contains 547 named screens and states, including the grouped review index, each with desktop and phone routes. The review map links every state; ordinary navigation starts at Finance overview. Error examples and fixed asynchronous outcomes live in the review map or a labelled prototype strip, separate from proposed product controls.

This is a scenario prototype. Forms accept edits, but most Continue/Save actions open a curated sample outcome rather than calculating or storing arbitrary input. The named receipt review/category/duplicate decisions, evidence links, account archive/restore, invoice lifecycle, supplier payments and customer credit/refund examples retain their illustrated outcomes during navigation. Chat demonstrates request, proposal, approval and file outcomes; it does not invoke a live agent. Sample file previews do not generate real exports. These limits must not be represented as completed production capabilities.

### Reproduce the preview

Use the parallel Wireframes repository at revision `47aaeeec9a75afc6ad57d1d93aef6c2f9f9882bf`. Install its CLI dependencies with `pnpm install --filter @wireframes/cli... --frozen-lockfile --ignore-scripts`. From this plan's `wireframes` directory, invoke that repository's `cli/bin/wf.js` explicitly:

```text
node <Wireframes checkout>/cli/bin/wf.js validate --json
node <Wireframes checkout>/cli/bin/wf.js build --output <artifact directory>/build
node <Wireframes checkout>/cli/bin/wf.js serve --platform all --port 6415
```

An explicit CLI path avoids Windows resolving `wf` to its Firewall console. This CLI revision also needs the explicit `--platform all` argument when serving. Desktop starts at `/web/overview.html`, phone at `/mobile/m_overview_mobile.html`; their review maps use `review_map` and `m_review_map_mobile` respectively.

Run `verify-prototype.cjs` locally with `WF_CLI_ROOT` pointing to the CLI directory, `WF_PREVIEW_URL` set to the preview origin, `WF_EVIDENCE_DIR` outside the worktree, and `WF_SOURCE_REVISION` set to the checked-out commit. It uses headless Chrome at 1280×900 and 390×844. `--quick` checks eight representative screen pairs; `--screenshots-only` checks every page's layout and images and captures every state. The full command additionally clicks navigation, opens/closes help, and checks invoice and access-loss journeys. It is deliberately not connected to CI or any production package test command.

For a focused correction, set `WF_REVIEW_ROUTE_IDS` to comma-separated route IDs
without the `m_` prefix. Both desktop and phone variants run, followed by the
invoice and access-loss journeys. Record the preceding full run and the focused
revision separately; a focused result is not a new full-suite pass.
For the full sweep, optional `WF_REVIEW_SHARDS=4` uses four isolated browser
contexts per viewport on Maxis. Every independent edge starts from its source
fixture; the continuous journey suite owns stateful multi-step checks.

Run `node docs/plans/2026-11-04-finance/verify-journeys.cjs` with the same
environment for continuous record-specific journeys, including leave/reopen,
recovery, actor and team continuity. Each case starts a fresh prototype session;
steps within a case preserve its state. Optional `WF_CAPTURE_MANIFEST` names a
JSON file with `captureIds` for visibly changed routes only. This limits
screenshots, while geometry and journey assertions still run on every visited
screen. See [the journey audit](journey-audit.md) for the upstream benchmark,
review rounds and current verification.
