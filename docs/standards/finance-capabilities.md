# Finance issuer and capability contracts

The foundation defines machine-readable configuration and availability. It enables no Finance operation. The schema entry points are exported from @nessie/schemas; no API route, database model, UI, provider call or model admission is supplied here. The existing Finance mock keeps its fictional data and dispatch.

This standard implements the independent W05 contract in the [Clients–Finance plan](../plans/2026-11-07-clients-finance/architecture.md). Source modules are [finance-issuer.ts](../../packages/schemas/src/finance-issuer.ts) and [finance-capabilities.ts](../../packages/schemas/src/finance-capabilities.ts). W02 owns the CRM reference and resolver; the money foundation owns arithmetic, currencies and document amounts. These modules import neither foundation.

## Cash originals

New receipt and bank CSV originals use the shared file service, with quota and usage charged to the
selected team. The private attachment and Finance record commit together. Finance checks current team
access and the saved checksum before returning the original bytes. Existing inline originals remain
readable. Account lists and detail use PostgreSQL numeric addition so all supported minor units carry
through to the displayed balance.

## Issuer configuration and readiness

FinanceIssuerConfigurationSchema holds product-specific commercial issuer data inside one selected team. Its reference pins organizationId, teamId, issuerId and configurationVersion. Keep issuerId stable across configuration revisions. A changed legal creditor requires a deliberate new identity or a separately supported continuity decision; changing a name cannot prove continuity. Retain the original configuration version and accepted commercial evidence with an issued document.

The business object allows only legalName, postalAddress, registrations and taxRegistrations. These values come from explicit commercial configuration, never from a UOA team label, organisation display name or operator profile. Identity and membership remain in UOA. The issuer reference contains no operator email, avatar, role or membership hierarchy. It is not a CRM customer record or a copy of an organisation hierarchy.

Draft configuration may omit commercial fields and keep issuingCountryCode, defaultCurrencyCode, ruleset and retentionPolicy null. A candidate country/currency code has structural validation only. It does not establish a supported jurisdiction, a valid currency catalogue entry or legal compliance. Amount admission must also use the money foundation's supported currency/precision contract.

FinanceIssuerRulesetSchema describes an exact versioned product ruleset: issuing country, supported currency codes, required commercial fields and versioned tax, rounding, numbering, correction and retention policy references. The retention reference must identify the supported evidence, erasure and legal-hold policy. No legal retention duration is invented here. The issuing country and default currency remain unanswered; FINANCE_SUPPORTED_ISSUER_RULESETS is an immutable empty registry.

evaluateFinanceIssuerReadiness(configuration, supportedRulesets?) returns:

| Status | Meaning |
| --- | --- |
| unconfigured | An issuer or required configuration is missing |
| unsupported | The selected version is not supported, or its country, currency or retention policy differs |
| ready | The configuration satisfies the supplied trusted registry's structural prerequisites |

The optional registry is a trusted server input for later supported implementations and synthetic checks, never a browser/model parameter. Exact policy ID and version must match. A fully filled configuration is unsupported against today's default registry. Ready describes configuration only: it grants nothing, verifies no law and does not admit issuance. No caller can submit a ready flag in issuer configuration.

Before enabling native issue, the owning services must establish the supported jurisdiction and its actual rules; validate commercial fields and totals; implement revisioned numbering, immutable evidence and exact outcome recovery; and verify the reachable correction path. Retention/hold and source permissions remain real admission checks. This foundation does not implement those services.

## Immutable economic anchors

FinanceIssuerReferenceSchema pins the issuer and document's accepted configuration version. FinanceLedgerReferenceSchema names either a native ledgerId or an external provider, immutable authorityBindingId and externalOrganizationId, always with the local organisation/team boundary. A connection's mutable current books selection, credential ID or display name is not a ledger identity.

FinanceEconomicAuthoritySchema combines these references, rejects mismatched organisation/team scopes and freezes parsed authority objects. Store it beside the immutable economic debtor reference established by W02 and accepted document evidence. A current CRM display association or reviewed remap never rewrites these anchors. Database immutability and transaction fences must enforce this beyond the schema's in-process readonly values.

hasSameFinanceEconomicAuthority(a, b) compares stable issuer identity and canonical writer ledger. Configuration version changes alone do not change the creditor. A different issuer, selected team, native ledger, provider, binding generation or external books identity refuses equality. A native/provider mirror is unequal until the authoritative owner resolves it to the canonical ledger. The helper does not prove debtor identity, currency compatibility, legal continuity, credit capacity or permission; allocation must check those separately in its transaction. A third-party payer can remain separate from the accepted beneficiary/debtor.

## Operation availability

FinanceCapabilityManifestSchema is a strict, ephemeral observation for the current viewer and selected team, with schemaVersion, evaluatedAt, issuerReadiness, nativeCorrectionReadiness, cashAmountHorizons and capabilities. Identifiers are references, not authority. Derive the selected team from authenticated context and use the existing live selected-team guard; never accept the manifest itself as a request grant or persisted authorization receipt. Recheck current policy at each read/effect/delivery boundary.

Each operation has its own FinanceCapabilityAvailability:

| Status | Meaning | Example reason |
| --- | --- | --- |
| available | This exact supported operation was admitted by its canonical service | No blocking reason |
| unsupported | The implementation/source does not support this operation | provider_operation_unsupported |
| unconfigured | Supported configuration or binding is absent | crm_not_configured |
| denied | Existing current policy refuses the caller | policy_denied |
| unavailable | A prerequisite cannot currently be established | source_unavailable |

Reason codes are structural. Never insert private record names, hidden counts, raw provider errors or secrets. An unavailable authorization service is authorization_unavailable, not a claim that current rights were denied. Return only reasons the viewer may learn.

| Capability IDs | Actual prerequisite and boundary |
| --- | --- |
| crm_context_read | Existing selected-team membership and DeepCRM record/field policy; no CRM writes |
| native_draft_read / native_draft_write | Existing supported Finance document-read/draft authority; permitted exact CRM reference resolution for accepted fields |
| invoice_read / invoice_evidence_read | Current Finance document/evidence authority; current CRM information still needs separate CRM access |
| native_issue / native_correction | The operation's actual policy, ready issuer configuration and a verified product correction path |
| external_sales_read / external_sales_draft / external_sales_issue / external_sales_correction | Each verified sales operation, its actual grant and pinned exclusive books binding; supplier tools prove none of these |
| delivery | Actual channel/send authority for the exact recipient/document and existing operation policy |
| settlement_record | Supported recording/allocation authority and valid evidence/capacity/compatibility; no money movement |
| payment_execute | Separate payment execution capability; unsupported in this foundation |
| receivables_schedule | Permitted authoritative inputs with complete economic components and pinned deterministic rules |
| cash_amount_prediction / cash_amount_interval | Separate supported cash-amount and interval admissions for the exact horizon and training-use scope |
| collection_timing_prediction / collection_risk_prediction | Separate future target and admission protocol; unsupported in the foundation |
| commercial_pipeline | Later explicit CRM commercial mapping/conversion contract; unsupported in the foundation |

These are operation identifiers, not newly invented grant strings or UOA roles. Map them to the existing policy machinery as each service ships. Issuer/provider configuration uses existing team administration and Apps authority. An invoice grant implies no send, credit, settlement or payment grant. Settlement recording never means a bank payment was executed. Do not add blanket human approvals: preserve the actual operation's supported policy and existing approval cards.

nativeCorrectionReadiness describes the verified product correction path, independent of the current caller's correction entitlement. A person entitled to issue need not acquire an invented correction role. The schema refuses available native issue/correction when issuer configuration or the product correction path is not ready. A declaration of readiness is not proof that downstream services exist; canonical service admission remains required.

createFinanceFoundationManifest takes the selected organisation/team IDs, evaluatedAt and issuerReadiness. Every operation starts blocked. Native issue/correction report unavailable with unmet ruleset/correction prerequisites; learned amounts/intervals report model_not_admitted; timing/risk and pipeline report their unsupported contract. Replacing a CRM/draft state requires real canonical admission, not inference from a nearby state. isFinanceCapabilityAvailable checks only the exact supplied operation and validates the whole manifest.

## Forecast and complete-zero semantics

FinanceCashAmountHorizonSchema names 7d, 30d and 90d. FINANCE_CASH_AMOUNT_HORIZON_HOURS fixes their elapsed durations at 168, 720 and 2160 hours; these are not local calendar-midnight windows. cashAmountHorizons records pointAmount and amountInterval availability independently for every horizon. An interval also requires its horizon's admitted point amount. The aggregate cash capability is available exactly when at least one corresponding horizon is admitted. Use isFinanceCashAmountAvailable(manifest, horizon, output) for the actual request; the aggregate state never grants all horizons.

An amount model grants no learned date, within-week timing, risk or pipeline output. Those have explicit independent entries. A deterministic due-date schedule is also distinct from a learned amount or scenario assumption. W10 must supply protocol/model/version/permission manifests and actual gates before changing any learned output state.

FinanceDataStateSchema supplies the vocabulary complete, complete_zero, partial, stale, unavailable, denied, unconfigured and unsupported. It does not replace W02's provenance/completeness response or calculate any value. complete_zero requires a successful authoritative read over the declared permitted population with proved coverage and zero contributions. An available invoice reader does not prove that records exist or that economic components are complete. Missing Finance storage, denied access, failed pagination and an upstream outage never become zero, an empty-success ledger or demo values. A partial principal/payment/credit read cannot support an exact outstanding or complete schedule claim.

## Native operation admission

[finance-native-access.ts](../../api/src/services/finance-native-access.ts) adds an internal admission contract for native services. It does not enable a route, tool, writer or source reader. P1 draft/books APIs and signatures remain unchanged. Native operations have no Xero connection, books declaration, external mapping or finance_books prerequisite.

Use these independent existing PolicyAction values with the registered native resources:

| Resource | Action | Operation |
| --- | --- | --- |
| finance_issuer | view | Read native issuer configuration |
| finance_issuer | admin | Save supported native issuer configuration |
| finance_invoice | view | Read native invoices and their permitted evidence |
| finance_invoice | create | Issue a native invoice |
| finance_invoice | assign | Accept a reviewed association change |
| finance_credit | view | Read native credit evidence |
| finance_credit | create | Issue a supported credit/correction |
| finance_settlement | view | Read recorded settlement/allocation evidence |
| finance_settlement | create | Record a settlement; no money movement |
| finance_settlement | link | Allocate compatible settlement/credit |
| finance_settlement | revoke | Reverse an allocation under its supported contract |
| finance_forecast | view | Read a permitted saved forecast/schedule |
| finance_forecast | create | Run/save a supported forecast/scenario |

No action implies another, including view. A writer that reads existing source records separately requires those source permissions. No native grant is seeded. Owner/admin bindings retain their existing equal role semantics in the canonical deny-overrides evaluator; neither role bypasses selected-team membership or an operation grant. No payment, send, model or jurisdiction authority follows from this matrix.

prepareFinanceNativeAccess(db, originalActor, requirement, runtime?) prepares before source I/O and locks through the original actor's carried application factory. It returns selected organizationId/teamId, sponsorUserId, the frozen requirement, consume(dbOrTx) and recheckDelivery(dbOrTx). Consume uses the original actor receipt and the canonical human guard; it performs no remote refresh. Call it after owning lock waits, before effects and before commit. The owning service queries records with the returned organization/team, enforces source/capacity/version/receipt invariants and commits its effect with its durable operation receipt. A failed delivery never means a committed effect was not applied; retain the receipt and recover it through an independently admitted attempt.

A supported delegated call supplies the actual runtime actor, including agentId/threadId/channelId/toolId, and the trusted adapter's runtime.runId. A live running, uncancelled persisted run must match that exact actor's immutable authorizationOrigin, selected-team channel and live agent. The sponsor needs the exact current native policy action and current selected-team membership. The actual agent independently needs the exact resource/action policy plus its current explicit tool grant through isExplicitToolGranted. Agent evaluation carries no borrowed sponsor roles. The service returns the original actor identity; the internal policy projection never becomes an authority carrier. Configured machine origins without an effective human are not supported by this contract. A paired external program is admitted only as its own person with a live `finance_read` or `finance_write` credential: views and writers that declare cash preparation, never a posting, legal, settlement or issuer write ([paired agents](paired-agents.md#finance)). No latest login, inferred agent owner or invented service identity supplies a sponsor.

Policy conditions that require approval remain approval_required. A public approval field or raw proof does not satisfy them. The owning operation must use the existing verified consent/approval path; this admission API accepts no approvalSatisfied boolean and creates no second approval queue.

withFinanceNativeRead(db, originalActor, resourceType, work, runtime?) wraps a human view read with admission and success/error delivery checks. Structured agent Finance reads remain unavailable before work runs: the existing sink cannot represent the exact Finance policy source or retire retained Finance context. recheckDelivery refuses agent source output with disclosure_unrepresentable even when business admission succeeds. Never use consume alone to release a record, amount, name, filename, summary, preview, diagnostic or source-bearing operation receipt into agent context. A team-only stamp, empty sink or caller-supplied representable flag cannot lift that refusal. Existing legitimate requested shares remain governed by the shared disclosure framework.

The five resources also need the coordinator-owned Prisma enum/forward migration and regenerated client before runtime policy use; this scoped change registers only the public governance schema. Root owns policy-form/effective-policy integration and focused Turbo gate wiring. See [native access verification](../testing/finance-native-access.md) for exact handoff and limits.

## Source disclosure handoff

Use the existing [disclosure standard](disclosure-boundaries.md) and ConsumedSourceSink. The sink's supported basis vocabulary is user, channel, team, project, organization and agent. It has no Finance-document scope. A team-only basis cannot express a document restricted to a subset of that team.

FinanceSourceDisclosureSchema carries either representable with a nonempty exact canonical basisScopes array, or unavailable with disclosure_unrepresentable. The trusted reader must prove that the existing scopes represent the source's full access rule; IDs must come from the existing authority resolver. Do not invent a project, user scope or broad team stamp to approximate document grants. Preserve any additional source/version/private lineage required by that canonical reader. If the full authority cannot be represented, keep the affected agent read unavailable before content, filename, amount, preview or metadata enters context.

recordFinanceSourceDisclosure(disclosure, sink) calls the existing addAll interface and returns true only for representable sources. It returns false without touching the sink for an unrepresentable source. Call it before content enters context and stop on false. A true result establishes that scopes were recorded; it does not authorize the source or destination. An empty representable basis is rejected because the existing sink treats empty lineage as unrestricted. The helper creates no new permission/disclosure framework.

W11 must retain normal live requested sharing through the existing sink's requester mechanism. Scheduled/sponsored work has no live person requesting a share and remains limited to its destination audience. The helper does not open requested reads, fabricate a requester, filter room history or erase a legitimate prior share. Restricted Finance assistant reads stay unavailable until the existing authority and context-retirement machinery can represent and enforce them. This foundation includes no such live read path.

## Integration examples

The following calls use synthetic IDs and no effects:

~~~ts
const issuer = FinanceIssuerConfigurationSchema.parse({
  schemaVersion: 1,
  reference: { organizationId, teamId, issuerId, configurationVersion: 1 },
  business: { registrations: [], taxRegistrations: [] },
  issuingCountryCode: null, defaultCurrencyCode: null, ruleset: null, retentionPolicy: null,
})
const manifest = createFinanceFoundationManifest({
  organizationId, teamId, evaluatedAt, issuerReadiness: evaluateFinanceIssuerReadiness(issuer),
})
// Both false. Incomplete commercial configuration can still be saved as document intent later.
isFinanceCapabilityAvailable(manifest, 'native_issue')
isFinanceCapabilityAvailable(manifest, 'payment_execute')
~~~

After the existing live CRM reader admits the current viewer and selected team, its service can replace just crm_context_read with { status: 'available' } and parse the manifest again. Do not infer native_draft_write, invoice_read or any amount. A draft service can later admit its own operation without altering issue/correction or payment state.

For a future admitted seven-day point amount, set cashAmountHorizons['7d'].pointAmount and cash_amount_prediction explicitly. Leave the other horizons, intervals, timing/risk and pipeline blocked. The schema refuses an aggregate available claim without an admitted corresponding horizon.

At allocation, first resolve the original economic owner and compare hasSameFinanceEconomicAuthority(credit.authority, invoice.authority). Independently compare the immutable economic debtor, supported currency and remaining source/destination capacities under the transaction. A display remap or a same-name CRM customer cannot change any of those checks.

## Exported symbols

Issuer contracts: FinancePolicyReferenceSchema/FinancePolicyReference; FinanceIssuerReferenceSchema/FinanceIssuerReference; FinanceIssuerConfigurationSchema/FinanceIssuerConfiguration; FinanceIssuerRulesetSchema/FinanceIssuerRuleset; FINANCE_SUPPORTED_ISSUER_RULESETS; FinanceIssuerReadinessReasonSchema/FinanceIssuerReadinessReason; FinanceIssuerReadinessSchema/FinanceIssuerReadiness; evaluateFinanceIssuerReadiness; FinanceLedgerReferenceSchema/FinanceLedgerReference; FinanceEconomicAuthoritySchema/FinanceEconomicAuthority; hasSameFinanceEconomicAuthority.

Capability contracts: FINANCE_CAPABILITY_IDS; FinanceCapabilityIdSchema/FinanceCapabilityId; FinanceCapabilityAvailabilitySchema/FinanceCapabilityAvailability; FinanceDataStateSchema/FinanceDataState; FinanceCashAmountHorizonSchema/FinanceCashAmountHorizon; FINANCE_CASH_AMOUNT_HORIZON_HOURS; FinanceCapabilityManifestSchema/FinanceCapabilityManifest; createFinanceFoundationManifest; isFinanceCapabilityAvailable; isFinanceCashAmountAvailable; FinanceSourceDisclosureSchema/FinanceSourceDisclosure; recordFinanceSourceDisclosure.

## Focused verification handoff

The owned schema tests are src/__tests__/finance-issuer.test.ts and src/__tests__/finance-capabilities.test.ts in @nessie/schemas. They cover incomplete drafts, the empty supported registry, exact version/country/currency/retention prerequisites, forbidden profile fields, economic anchor compatibility, operation separation, per-horizon admission and source-basis failure. Synthetic country/rules fixtures assert structural behavior and make no tax-law claim.

The coordinator owns the package/Turbo task and focused-gates registration after integration. Execute these files through that registered Turbo path with DATABASE_URL exported; do not claim skipped database suites as coverage. No new test command is claimed here before that wiring exists. No UI changed, so this scope requires no browser screenshot or native build. This is machine-only foundation delivery; person-facing doorways arrive with the dependent live capability tranches.

All central acceptance cases remain unchecked. Historic document behavior, durable identity/privacy assertions, issuance, corrections, provider behavior, disclosure to actual audiences and model admission require their downstream supported service/DB/user-flow evidence.

## Foundation implementation report — 8 November 2026

Source revision: 9a0c92ee97acf18f125418bc01e34d9dce8d0a73, on t3/finance-issuer-capabilities, based exactly on 802a91497cda6111eaefcaee78974f288d3742fe. Owned worktree: C:/Users/ondre/.t3/worktrees/Nessie/t3-fe7b8065. The report-only follow-up changes no source. All work stayed in that worktree; the branch is for coordinator integration, with no worker PR or merge.

Environment: Minis, Windows; TypeScript 5.9.3, Zod 3.25.76 and ESLint 10.2.0 loaded read-only from the existing checkout. This worktree has no node_modules. No package installation, dependency build, broad typecheck, server, database or native application ran. No heavy-work reservation was assigned. exec_command was denied; the supported Node filesystem/execFile fallback performed the work.

Executed lightweight checks:

| Check/interface | Expected and observed |
| --- | --- |
| Isolated TypeScript no-emit program over the two modules and two test files | Zero diagnostics; no workspace graph or emitted files |
| ESLint over those four files, using the existing repository config | Zero errors and zero warnings |
| git diff --check | No whitespace errors |
| Direct exported schema/function smoke, loaded in memory with no emitted build or package runner | All 12 checks passed, as listed below |

Smoke fixture: synthetic UUIDs and commercial fields, fixed 2026-11-08T00:00:00.000Z manifest time, no human actor or claimed entitlement. This is machine-interface validation, with no CRM customer, UOA user, provider, payment or model mutation.

1. Incomplete issuer configuration parsed and remained unconfigured.
2. Copied operator profile and a caller-supplied ready flag were rejected.
3. A selected unregistered ruleset remained unsupported.
4. Every foundation operation remained blocked.
5. Available native issue was rejected with an unready issuer.
6. Available invoice read and settlement recording did not enable delivery or payment execution.
7. A synthetic admitted seven-day point amount admitted no other horizon, interval, learned date or risk.
8. An aggregate amount availability claim without an admitted horizon was rejected.
9. Unsupported, unconfigured, denied and unavailable remained distinct; the wrong reason/status pairing was rejected.
10. complete_zero parsed as a data state and was rejected as an operation availability state.
11. Economic issuer/ledger objects were frozen; cross-team authority was rejected; configuration revision alone preserved issuer equality while an issuer change did not.
12. Unrepresentable disclosure returned false without recording a scope; an empty representable basis was rejected; an explicit supported project basis reached addAll.

The two focused schema test files are written and typechecked, but their package test suite was not run. Turbo task wiring belongs to the coordinator after integration, and no build/DB resource reservation was assigned. No CI, API/worker, database, browser, real-provider, legal-ruleset, model-admission or rendered-document result is claimed. No central evaluation case was checked, including SEC-007/008: document-history and durable identity behavior need downstream service/storage evidence.

Self-review confirmed: only the six owned files changed; exports are explicit; no unlanded imports, CRM/UOA profile stores, new roles, keyword intent logic, provider effects or mock-state changes were introduced. Policy/books identifiers reject surrounding whitespace instead of silently normalising economic identity. Code files remain below 500 lines. Configuration, product correction-path readiness and caller policy remain separate. Horizon output and complete-zero claims cannot broaden operation authority. Exact exports and dependent-service requirements are listed above.

Integration handoff: register the focused tests through package/Turbo/focused-gates wiring, then run them under the approved resource and DATABASE_URL discipline. W06/W07 must persist immutable economic issuer/ledger plus W02 debtor anchors and recheck real policy. W11 must keep restricted Finance reads unavailable until their full authority is representable by the existing disclosure system. Jurisdiction/default currency, legal rules and all effect/model gates remain pending.

## Cash book roles

Open Finance settings › Access to assign a role to another active member of the selected team.
Cash book reader grants `finance_cash.view`. Bookkeeper adds Create, Edit and Link. These actions
also govern general-ledger and cash reporting operations that use the cash-book policy.

To delegate assignments, a platform operator grants the administrator Bind on Finance cash in
the selected team through Super users › Access rules. Each assigned action also requires an
unconditional grant to the administrator. Team administration alone grants no financial access.
An organisation-wide Bind, a paired credential, an approval requirement or a current deny cannot
authorize the assignment. The person must currently administer that exact team.

The editor records one ordinary allow rule per assigned action and recipient. It removes only
its own grants, records changes in the audit chain, and refuses stale edits. Independently
authored grants and denials still govern each read and write. No role or delegation is seeded.

### Payroll role delegation

In the selected team's Access rules, a platform administrator may grant **Bind** on Payroll setup to a named user or role. An active team owner or administrator with this grant can assign the payroll roles for which they hold every unconditional team permission. Cash delegation grants no payroll authority. A department-limited approver can delegate only setup, subject to its separate grants.

In Finance settings › Access, the selected team’s sole active owner or administrator can choose **Yourself** and explicitly save Payroll manager, Payroll approver and Payroll setup, individually or together. Other active members may belong to the team. The request verifies both the administrator’s current authority and the complete selected-team roster. Each self-assignment or removal writes the before and after roles to the policy audit log. Self-assignment preserves existing approval department limits and cannot override a denial or conditional permission. Self-granted rules do not qualify the holder to delegate roles. The payroll services still enforce ordinary role checks and each run’s saved approval rule.

The Access form accepts several payroll roles per team member. Manager and setup can be assigned together. An approver with another role keeps their approval departments. Preparation and approval of a version remain subject to the run's recorded independent-approval rule. Existing single-role grants retain their rule identifiers. Independently authored rules remain subject to their own conditions and denials.
