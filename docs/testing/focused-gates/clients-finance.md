# Clients and Finance focused verification

Use the repository-pinned pnpm on Maxis after a bounded resource reservation. Run package tests through Turbo with DATABASE_URL exported and TZ=UTC. A skipped database case is not coverage. Compiler concurrency is one for the initial integrated verification; package compiler heaps remain bounded at 5 GiB.

| Task and filters | Scope |
| --- | --- |
| test:finance-clients --filter=@nessie/schemas --filter=@nessie/api | Strict references; current-viewer native adapters; immutable binding/namespace transitions and PostgreSQL races |
| test:finance-contracts --filter=@nessie/schemas | Independent issuer/capability/disclosure contracts; no jurisdiction or model admission |
| test:finance-money --filter=@nessie/schemas --filter=@nessie/api | Exact currency/line/correction/allocation calculations; no ledger/concurrency claim |
| test:finance-schedule --filter=@nessie/schemas --filter=@nessie/api | Point-in-time known/effective/sequence, exact per-currency schedule, coverage, scenarios and calendar; calculation only |
| test:crm-profiles --filter=@nessie/api | Existing canonical CRM schema/record/provider regressions, including native policy-aware primary-name search |
| test:ui:crm-reference-picker --filter=@nessie/admin | Local-only component selection/redaction/revision regressions; never CI |

Invoke pnpm exec turbo run followed by the task/filter row and --concurrency=1. The clients database cases require an actually reserved exclusive migrated database whose name contains clients_finance. Run that focused serial gate alone against its database; the ordinary API glob may overlap installation-wide fixtures. Do not delete or edit immutable metadata/history to reset a failed case. Retain the disposable database/logs as failure evidence until a corrected rerun establishes recovery.

Use [client references](../clients-finance-reference.md), [capability contracts](../../standards/finance-capabilities.md), [exact money](../finance-money.md), [schedule](../finance-schedule.md) and [picker](../crm-reference-picker.md) for exact fixtures and limits. Relevant existing local headless suites are test:e2e:crm-records, test:e2e:crm-profiles, test:e2e:crm-person and test:e2e:finance-mock. UI suites never run in CI. Add the new live Finance aliases here only when their package/Turbo registration lands.

Authoritative financial readers, draft UI, supported issuance/provider operations and learned admission are separate gates. A pure calculation or available schema never enables those capabilities. The central [acceptance register](../../plans/2026-11-07-clients-finance/evaluations.md) records product evidence; source/static checks do not complete it.
