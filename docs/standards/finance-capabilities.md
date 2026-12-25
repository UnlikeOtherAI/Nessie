# Finance issuer and capability contracts

**Scope:** Machine-readable Finance issuer configuration, immutable economic anchors, capability manifest, forecast/complete-zero semantics, native policy admission, disclosure handoff, and cash/payroll role delegation.
**Modules:** `packages/schemas/src/finance-issuer.ts`, `packages/schemas/src/finance-capabilities.ts`, `api/src/services/finance-native-access.ts`.
**Gates:** `@nessie/schemas` `finance-issuer.test.ts` & `finance-capabilities.test.ts`; [finance-native-access.md](../testing/finance-native-access.md).

## Cash originals

- Receipt & bank CSV originals store through `FileService` (charged to selected team); private attachment + Finance record commit atomically. Reads recheck current team access + saved checksum. Account lists/details use PostgreSQL numeric addition for exact minor units.

## Issuer configuration & immutable economic anchors

- **`FinanceIssuerConfigurationSchema`:** Commercial issuer data inside one selected team (`organizationId`, `teamId`, `issuerId`, `configurationVersion`). `issuerId` stays stable across revisions; a new legal creditor requires a new identity. Retain original config version + commercial evidence on issued documents.
- **No UOA/CRM profile copying:** `business` allows only `{ legalName, postalAddress, registrations, taxRegistrations }` from explicit commercial config — never UOA team/org labels or operator profiles.
- **Rulesets & readiness (`evaluateFinanceIssuerReadiness(config, supportedRulesets?)`):** `FINANCE_SUPPORTED_ISSUER_RULESETS` defaults empty (trusted server input only, never caller-supplied; no caller `ready` flag). Statuses: `unconfigured` (missing fields), `unsupported` (version/country/currency/retention mismatch — including fully filled config against empty default registry), `ready` (structural prerequisites met; grants nothing and does not admit issuance).
- **Immutable anchors (`FinanceEconomicAuthoritySchema`, frozen):** Combines `FinanceIssuerReferenceSchema` + `FinanceLedgerReferenceSchema` (`native` `ledgerId` or external `provider` + immutable `authorityBindingId` + `externalOrganizationId` within local org/team). Mutable books selection, credential ID, display name, or CRM remaps never rewrite anchors.
- **`hasSameFinanceEconomicAuthority(a, b)`:** Compares stable issuer ID + canonical writer ledger (ignores config version; rejects cross-team/org or native↔mirror mismatch). Allocation must separately verify immutable debtor, currency, capacity, and permissions in tx.

## Operation availability & forecast semantics

- **`FinanceCapabilityManifestSchema`:** Strict ephemeral observation per viewer + selected team (`schemaVersion`, `evaluatedAt`, `issuerReadiness`, `nativeCorrectionReadiness`, `cashAmountHorizons`, `capabilities`). Never a grant or persisted receipt; recheck live policy at every boundary.
- **Statuses:** `available` | `unsupported` | `unconfigured` | `denied` | `unavailable`. Structural reason codes only (never private names/counts/raw errors/secrets; auth outage = `authorization_unavailable`).
- **Operations (`FINANCE_CAPABILITY_IDS`):** `crm_context_read`, `native_draft_read`/`write`, `invoice_read`/`invoice_evidence_read`, `native_issue`/`native_correction` (require ready issuer + verified product correction path), `external_sales_read`/`draft`/`issue`/`correction` (require pinned exclusive books binding; supplier tools prove none), `delivery`, `settlement_record` (no money movement), `payment_execute` (unsupported), `receivables_schedule`, `cash_amount_prediction`/`cash_amount_interval`, `collection_timing_prediction`/`collection_risk_prediction` (unsupported), `commercial_pipeline` (unsupported). No capability implies another; `createFinanceFoundationManifest` starts every operation blocked; `isFinanceCapabilityAvailable` validates whole manifest.
- **Cash horizons (`FinanceCashAmountHorizonSchema`):** `7d` (168h), `30d` (720h), `90d` (2160h) elapsed hours (not calendar midnight). Interval requires admitted point amount for the same horizon; use `isFinanceCashAmountAvailable(manifest, horizon, output)`.
- **Data states (`FinanceDataStateSchema`):** `complete` | `complete_zero` | `partial` | `stale` | `unavailable` | `denied` | `unconfigured` | `unsupported`. `complete_zero` requires proved complete authoritative read with zero items — never convert missing storage, denials, pagination failure, or outages to zero.

## Native operation admission & disclosure handoff

Independent `PolicyAction` matrix (no action implies another, incl. `view`; none seeded; org owner/admin never bypasses team membership or deny-overrides):

| Resource | Actions |
|---|---|
| `finance_issuer` | `view`, `admin` |
| `finance_invoice` | `view`, `create`, `assign` (reviewed association change) |
| `finance_credit` | `view`, `create` |
| `finance_settlement` | `view`, `create` (record only), `link` (allocate), `revoke` (reverse) |
| `finance_forecast` | `view`, `create` |

- **`prepareFinanceNativeAccess(db, originalActor, requirement, runtime?)`:** Prepares before I/O/locks via original actor's factory; returns `{ organizationId, teamId, sponsorUserId, requirement, consume(dbOrTx), recheckDelivery(dbOrTx) }`. Call `consume` after locks, before effects/commit (no remote refresh).
- **Delegated/paired calls:** Live uncancelled run must match immutable `authorizationOrigin`, selected-team channel, and agent. Sponsor needs exact policy action + live team membership; agent independently needs resource/action policy + `isExplicitToolGranted` (no borrowed sponsor roles; no unattended machine origins). Paired external programs require live `finance_read` / `finance_write` credential (cash preparation only — never posting/legal/settlement/issuer writes; [paired-agents.md](paired-agents.md#finance)). Approval conditions stay `approval_required` (no `approvalSatisfied` boolean).
- **Disclosure (`FinanceSourceDisclosureSchema`, `recordFinanceSourceDisclosure(disclosure, sink)`):** `ConsumedSourceSink` has no Finance-document scope (never approximate with a team/project/empty stamp). `withFinanceNativeRead` / `recheckDelivery` refuses structured agent Finance reads with `disclosure_unrepresentable` until full authority is representable in the sink. Call `recordFinanceSourceDisclosure` before content enters context and stop on `false`.

## Cash book & payroll role delegation

- **Finance settings › Access:** Assigns per-action allow rules to active selected-team members (`Cash book reader` = `finance_cash.view`; `Bookkeeper` adds Create/Edit/Link). Audited, stale-edit safe, removes only its own grants; independent denies/conditions remain authoritative.
- **Delegation prerequisite:** Platform admin grants **Bind** on Finance cash (or Payroll setup) in that exact team via Super users › Access rules, AND the delegating team owner/admin must hold unconditional grants for every action they assign (org-wide Bind, paired creds, approvals, denies, or self-granted rules cannot delegate; cash delegation ≠ payroll authority).
- **Payroll self-assignment:** The selected team's sole active owner/admin may choose **Yourself** to save Payroll manager/approver/setup (verifies authority + complete roster; audited; preserves approval department limits & independent-approval rules; cannot delegate). Multiple payroll roles may be assigned per member.
