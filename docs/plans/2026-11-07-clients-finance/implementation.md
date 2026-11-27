# Implementation sequence and acceptance ownership

These packages define implementation scope; integrated source and executed evidence are tracked in [build progress](build-progress.md), while [evaluations](evaluations.md) remain the acceptance register. Dependencies are intentional: no Finance effect is enabled because its UI illustration exists. Each tranche includes implementation, translations, affected documentation, service tests and manual use of its real doorway. A release gate may be implemented behind a disabled capability, but it is not complete until its named evidence exists.

## Native Finance and optional connector tracks

W05, W06, W07a/b/d/e/f/g and W08–W10 implement native Nessie Finance. Xero is a functional reference for these capabilities, not their data source or release prerequisite. W07c owns optional Apps connectors for agent-driven transfer or sync; its provider permissions, books declarations and mapping requirements remain inside that track. Native work does not wait for an external sales reader or writer.

- [ ] Exercise the native CRM selection and saved-draft main/recovery paths with no Xero connection, books declaration or finance_books grant. Verify no Xero request occurs.
- [ ] As native invoice reads, issue/correction, settlement and forecasts are enabled, exercise each with no connector configured and with an optional connector unavailable. Verify native records and actions remain usable under their own Finance/CRM permissions.
- [ ] Verify an explicitly requested external transfer/sync uses the connector’s own grants, mappings and receipts and cannot duplicate or silently replace a native economic event.

## Work packages

| Package | Cohesive change and owner modules | Depends on | Acceptance IDs |
| --- | --- | --- | --- |
| W01 source contract | Reconfirm source baseline, ready CRM roles, existing helper semantics and provider capability inventory; correct stale Clients directory wording in clients-crm-records.md | None | REF-004/005/010, MONEY-006 |
| W02 reference and resolver | FinanceClientRef schema, immutable binding lifecycle and current-viewer resolver reusing crm-records/access.ts and selected-team guard; API error/provenance contract | W01 | SEC-001–008, REF-001–009 |
| W03 shared selection | Cohesive selector/context extraction from existing CRM UI/facade; canonical crmRecordPath; no duplicated record form | W02 | UI-003/006/010/013 |
| W04 P1 live connection | Live route registry, Finance home doorway, business/person Finance section, explicit separate demo, shared header/Back and assistant context | W03 | UI-001–008/012–014, SEC-012, AGENT-002, OPS-001 |
| W05 document rules | Native invoice/issuer model, capability matrix, draft/commercial-field policy, exact money, jurisdiction and retention prerequisite record | W02 | SEC-007/008, MONEY-007–010/012–014 |
| W06 P2 drafts and files | Finance persistence/migration, authorised draft inventory/detail routes and deletion conflicts, revisioned document drafts, existing FileService links, reused create-and-return and separate receipts | W04/W05 | REC-001–006, UI-009–011, PROVIDER-007/008, OPS-003/004 |
| W07a native authoritative reads | Native document/event readers, selected-team Finance read admission, exact economic identity and component provenance; no connector dependency | W05/W06 | REF-012, PROVIDER-012, FORECAST-015 |
| W07b native issue | Validated current actor/issuer, exact totals, atomic numbering, immutable commercial evidence and render receipt | W06 and supported jurisdiction rules | MONEY-007–010/012, SEC-011, REC-004–006 |
| W07c optional agent connectors | Separate Apps transfer/import/export/sync capabilities, explicit mappings, pinned external dispatch and per-effect recovery; native records retain their writer | Independent optional track; each native transfer requires its corresponding native contract and each external operation its actual provider grants | MONEY-006, PROVIDER-001–006/009–011, REF-011, REC-007–009 |
| W07d delivery | Existing channel/send authority, named recipient, delivery attempts independent of issuance | W07b | MONEY-011, SEC-003/009/011, AGENT-003 |
| W07e credits and settlements | Credit-only issued corrections, versioned dispute amounts, typed allocations/reversals, unapplied money and transaction-level capacity checks; payment execution remains a separate unenabled capability | W07a/W07b | MONEY-001–005/013/014, REC-004 |
| W07f native bank matching and reconciliation | Link supported statement/payment evidence without counting it twice; replay-safe native reconciliation, with optional feed adapters in W07c | W07e | MONEY-001/003–005, PROVIDER-007/008/012 |
| W07g import review | Retained source, typed extraction candidates, explicit counterparty/duplicate decision and unresolved queue | W06/W07a | SEC-009/010, PROVIDER-007/008, FORECAST-015 |
| W08 shared client finance | Authorised per-client lists, independent balances/states and source drill-through shared between Clients and Finance | Relevant native W07 capabilities | SEC-003–007, MONEY-001–005/012/014, UI-001/004 |
| W09 P4 dated schedule | Point-in-time event inputs, exact per-currency contributions, overdue/unplaced/disputed states, source completeness and isolated scenarios | W07e/W08 | FORECAST-001–005/008/014/015 |
| W10 P5 learned prediction | Frozen eligible data/history, horizon cash-amount-only protocol, baselines, support/calibration gates, versioned outputs and rollback; timing/risk require separate admission | W09 plus matured permitted data | FORECAST-009–014 |
| W11 agent parity | Each enabled business capability reaches its structured supported interfaces; page assistant retains browser-only execution identity and truthful receipts | Alongside each W04–W10 capability | AGENT-001–003, SEC-001–017 as applicable, corresponding business cases |
| W13 later commercial pipeline | Explicit DeepCRM opportunity/contract mapping, native source UI/tool support, net conversion allocations and scenario-only probability/timing; preserve existing CRM ownership. Separate future capability, not required for P1–P5 receivables/collection delivery | Verified live schema and conversion contract plus W08/W09; independent of learned-model admission | FORECAST-006 |
| W12 rollout and operation | Capability-gated deployment, reference migration, recovery/retention, focused checks, field documentation and external evidence | Per released tranche | OPS-001–008, REC-006, UI-012/013 |

Before enabling W07b native issuance, W07e must supply the supported correction path; implementation ordering can remain W07b then W07e behind the same disabled writer gate. Each writer owns operation-outcome recovery from its first release, distinct from W07f statement reconciliation. The operations.md contracts and refinement evaluations are part of these package acceptance sets. W02 owns the reference/permission interfaces; historical-document evaluations assigned to it are downstream W05/W06 evidence, not a claim that W02 alone can pass them.

W05 maps Finance sources into existing ConsumedSourceSink/disclosure authority; W11 must pass SEC-017 for every enabled Finance agent read, preserving legitimate live requested sharing and destination limits for unattended work.

FORECAST-007 is owned by W11 and runs alongside the first enabled live Finance answer interface, including W09/W10: unsupported pipeline must be refused without inferred sales. It is not deferred with W13.

W13 is a deliberately later feature, included to give the missing sales/renewal prediction work an owner. Its positive-path cases remain unchecked until enabled; its absence cannot block the initial contractual schedule or create inferred pipeline values.

W07 is deliberately split: native reading, issuing, sending, settlement and bank reconciliation are independent capabilities. Optional W07c connector work does not gate those native capabilities. A provider's issue endpoint is not permission to execute payments. The initial release may deliver native drafts and invoice reads while other operations remain unavailable. Every enabled capability must have its own home and doorway. Do not add disabled-looking controls for features that have no supported operation.

## Permission matrix to implement with existing policy machinery

These names describe required capabilities; they are not new UOA roles or a claim that named grant strings already exist. Use the existing authorisation/grant system and define exact schema names in W05.

| Operation | Required authority |
| --- | --- |
| Read current client | Current selected-team membership plus CRM record/field permission |
| Read Finance record/evidence | Finance read permission for that team/document; current CRM details need their separate permission |
| Select bill-to or save draft | Finance draft write plus current permitted reference resolution and accepted document fields |
| Create/edit CRM customer | Existing Clients write, provider policy and exact continuation rules; Finance draft permission alone is insufficient |
| Issue/correct document | Finance issue/correction capability, current issuer rules and authoritative source checks |
| Send document | Current communication/send authority for the exact recipient/channel and the existing operation policy |
| Record/allocate settlement | Finance settlement capability and valid source/destination; no bank payment execution implied |
| Configure native issuer | Team-scoped Finance administration and supported native issuer rules |
| Configure optional connector mapping | Existing Apps connection authority, connector-specific read/write grants and explicit external books binding where required |
| View/run forecast | Read every included source or an explicitly authorised aggregate; no hidden population leakage |
| Change scenario | Scenario write plus permitted inputs; never source-document write |
| Structured agent work | Same business capabilities under supported current sponsor/delegation, tool grants and operation policy |

Owners and organisation admins have identical product management rules, but neither gains another team's data or the platform-superAdmin rollout condition. Do not manufacture blanket extra approval for all Finance operations. Required explicit human decisions come from the actual operation/provider policy and must be preserved exactly.

## Migration and rollback

P1 stores no CRM profiles or financial documents; W02 may add minimal immutable binding metadata if existing provider identifiers do not support safe cold links. P2 adds only Finance-owned records/reference metadata and durable operation states. The existing demo has no data migration into live Finance. Any later real import requires a dry-run mapping report with unassigned/ambiguous records preserved, idempotent batches and a reconciliation total per currency/source. Do not convert failed reads into deletes or seed replacement customers.

Deploy readers and capability discovery before enabling writers. Persisted operations pin their original contract version; retiring a feature stops new dispatch, not reconciliation or authorised historical reads. A rollout reversal cannot erase accepted invoices, reuse their numbers or delete uncertain operations. Database rollback must respect immutable issuance and migration policy; use forward correction and reconciled capability disable where reverting would lose evidence.

## Verification execution

The main acceptance register is evaluations.md. Add exact new focused gates to docs/testing/focused-gates.md and the owning testing guide when implementation introduces them. Existing useful UI commands include pnpm --filter @nessie/admin test:e2e:crm-records and test:e2e:finance-mock; a proposed test:e2e:clients-finance must be added before anyone cites it as executable. Keep browser/component UI tests out of CI.

Run changed package suites through the documented Turbo path with DATABASE_URL exported so database coverage cannot silently skip. Include isolated two-replica races for receipt/allocation invariants. Use mocked provider failures for deterministic fault coverage and separately record the authorised live provider contract checks; fixtures cannot establish real permissions or external legal behavior.

Portable heavy workloads and dev services run on Maxis after load/resource checks. Start dev through the existing hot-reload workflow and verify health. Headless browser evaluation exercises actual Clients and Finance entry points at desktop/phone widths; capture only visibly changed states for matching before/after PR evidence. Verify the shared native bridge through its supported fixture without rebuilding unchanged native apps. Run translation/navigation/source-parity gates when their inputs change. Documentation-only discovery does not claim these future implementation suites passed.

The delivery manifest identifies changed capability, source revision, host, person-facing flow, success/failure/recovery outcome, evidence and any blocked external prerequisite. A checked implementation box means the reviewer can reproduce the observed result. New jurisdictions, provider operations, pooled training and payment execution remain off until their own gates pass.
