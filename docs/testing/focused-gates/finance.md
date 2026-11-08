# Finance verification gates

Finance compact tasks: `DATABASE_URL=… pnpm exec turbo run test:finance-session
--filter=@nessie/admin --concurrency=2` covers the explicit 495-route disposition
and existing domain reducers (pure browser-local units, no database coverage).
Local-only `node admin/e2e/finance-mock/implementation/compact-tasks.mjs` checks
representative dialogs, ordinary doorways, validation/cancel/Back, deep links and
shared Help/WebMCP at 1280/390. Set the owned ports, `CHROMIUM_PATH` and an external
`FINANCE_EVIDENCE_DIR`; `FINANCE_COMPACT_BASE=1` serves the actual immutable base
modules through the source fixture without changing checkouts. See the
[implementation report](../finance-mock/completeness-20261107/implementation/compact-tasks.md).
The additional local-only `node admin/e2e/finance-mock/implementation/compact-task-decisions.mjs`
checks the short checklist/team/location/filter/issue/template/delete families
and blocking line-removal cancellation, with paired base/final captures.
Import/reconciliation page finishing uses the same focused Turbo gate plus local
headless `admin/e2e/finance-mock/page-finishing/statements-verify.ps1` on Maxis.
Its `before|after|types|unit|gates` modes own ports 6816/6817 and the Finance
verification mutex; the [family report](../finance-mock/completeness-20261107/page-finishing/11-12-statements.md)
records immutable-base pairs, ordinary entries, validation, dismissal, retained
snapshots and shared Help/WebMCP coverage. It starts no API or database.

Finance mock workspace: [source parity and headless desktop/phone journeys](../finance-mock.md#local-verification).
Finance joined accountant export: `test:finance-session` through Turbo and local-only
`admin/e2e/finance-mock/post-fix/accountant-handoff.ps1 -Mode types|before|after`.
Final Finance review residuals use the same Turbo gate and mutex-protected
`admin/e2e/finance-mock/post-fix/final-residuals.ps1 -Mode before|after` on Maxis;
see [repair dispositions](../finance-mock/completeness-20261107/post-fix/implementation/10-final-review-contracts.md).
The same journey measures desktop export-column fit and covers the final
[screenshot-review repairs](../finance-mock/completeness-20261107/post-fix/implementation/11-final-visual-repairs.md).
Finance tax-document review: the same `test:finance-session` Turbo gate and local mutex-protected
`admin/e2e/finance-mock/post-fix/tax-documents.ps1`; see [contracts and evidence](../finance-mock/completeness-20261107/post-fix/implementation/06-tax-documents.md).
Finance credit-line allocations and independent tax evidence: the same unit gate and local
`admin/e2e/finance-mock/post-fix/credit-lines.ps1 -Mode types|before|after` journey at 1280/390.
Finance UK review residuals: the same unit gate and local
`admin/e2e/finance-mock/post-fix/uk-residuals.ps1 -Mode types|before|after` for denomination,
line-price/treatment readback, fractional credited quantity and monetary allowances.
Finance numbered credit documents: the same `test:finance-session` Turbo gate and local mutex-protected
`admin/e2e/finance-mock/post-fix/credit-documents.ps1`; see [contracts and evidence](../finance-mock/completeness-20261107/post-fix/implementation/05-credit-documents.md).
Finance invoice identity: the same `test:finance-session` Turbo gate and local mutex-protected
`admin/e2e/finance-mock/post-fix/invoice-identity.ps1`; see [contracts and evidence](../finance-mock/completeness-20261107/post-fix/implementation/01-invoice-identity-recovery.md).
Finance ledger integrity: the same `test:finance-session` Turbo gate and local mutex-protected
`admin/e2e/finance-mock/post-fix/ledger-integrity-verify.ps1`; see [contracts and evidence](../finance-mock/completeness-20261107/post-fix/implementation/02-ledger-integrity-recovery.md).
Finance intake/upload finishing uses the same `test:finance-session` unit gate and the local mutex-protected
`admin/e2e/finance-mock/page-finishing/05-intake-upload/verify.ps1`; see [page dispositions and evidence](../finance-mock/completeness-20261107/page-finishing/05-intake-upload.md).
Finance shared rendering/control geometry: [local mutex-protected shared-pattern journey](../finance-mock/completeness-20261107/implementation/shared-controls.md#verification-and-evidence).
Receipt page finishing: [group 02's focused checks and paired desktop/phone evidence](../finance-mock/completeness-20261107/page-finishing/02-receipt-review.md#verification-and-external-evidence).
Finance supplier page finishing: `test:finance-session` and local `admin/e2e/finance-mock/page-finishing/suppliers.ps1`; see [scope and evidence](../finance-mock/completeness-20261107/page-finishing/17-suppliers.md).
Finance local agent requests and generated file bytes: the same `test:finance-session`
Turbo unit gate plus local-only `node admin/e2e/finance-mock/implementation/agent-exports.mjs`;
see [contracts and evidence](../finance-mock/completeness-20261107/implementation/agent-exports.md).
Finance agent page finishing: the same unit gate plus local-only mutex-protected `admin/e2e/finance-mock/page-finishing/20/verify.ps1`; see [scope and evidence](../finance-mock/completeness-20261107/page-finishing/20-agents-scenarios.md).
Finance browser-local record transitions: `DATABASE_URL=… pnpm exec turbo run test:finance-session --filter=@nessie/admin`;
this unit-only gate makes no database or provider calls. See [the delivery ledger](../finance-mock/completeness-20261107/delivery.md) and [account presentation/browser gates](../finance-mock/completeness-20261107/page-finishing/08-accounts.md).
Finance filters, selection, category bulk review and tag decisions use the same unit gate and the local-only
[filters/bulk journey](../finance-mock/completeness-20261107/implementation/filters-bulk.md#verification).
Finance transaction-family finishing: [scoped types, unit gate and paired headless journey](../finance-mock/completeness-20261107/page-finishing/09-10-transactions.md).
Finance home/Retail consumer acceptance runs locally and headless with
`node admin/e2e/finance-mock/implementation/home-retail.mjs`; its exact-base mode,
shared verification mutex, ordinary shell flows and external evidence are
documented in [the home/Retail handoff](../finance-mock/completeness-20261107/implementation/home-retail.md).
Home/access page finishing uses the same unit gate and local-only
`admin/e2e/finance-mock/page-finishing/01-verify.ps1 -Mode before|after|checks`;
its 43-page dispositions and matching required-base captures are recorded in
[the family report](../finance-mock/completeness-20261107/page-finishing/01-home-access.md).
Finance menus/header/copy/language: the same gate includes `finance-session-chrome.test.ts`;
local headless `node --import tsx admin/e2e/finance-mock/implementation/chrome.mjs` and
`chrome-copy.mjs` follow the [chrome verification contract](../finance-mock.md#local-verification).
Finance shared Help/assistant and native WebMCP: [local flows and complete control inventory](../finance-mock.md#shared-help-assistant-and-webmcp).
Finance WF prototype: `node docs/plans/2026-11-04-finance/verify-prototype.cjs`
checks desktop/phone routes, actions and layout. `node docs/plans/2026-11-04-finance/verify-journeys.cjs`
checks intake, evidence, financial outcomes and leave/reopen continuity.
Use the local environment in the [proposal](../../plans/2026-11-04-finance/README.md#reproduce-the-preview)
and [journey audit](../../plans/2026-11-04-finance/journey-audit.md). Neither runs in CI,
builds Nessie applications, uses a database or verifies production Finance behavior.
