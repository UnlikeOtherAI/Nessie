# Connecting Clients and Finance

Status: revised after adversarial round 3 of 6. This is a proposed implementation contract, not a claim that Finance is live.

## Decision

Keep Clients as the home for customer relationships and Finance as the home for financial documents, obligations, money and forecasts. Connect them through stable, selected-team client references. Reuse the existing CRM record UI and the same Finance views parameterised by client. A person must be able to start an invoice from a client and open that client from the invoice without searching twice.

Ship live CRM reuse before live accounting. Replace fictional customer information with authorised CRM reads only in an explicitly live component. Unfinished amounts and workflows remain in a separate labelled demo. Never attach invented debt, payment history, risk or forecast to a real customer. Missing financial data means unavailable, not zero and not a fictional replacement.

The first useful release is a real client picker, canonical client links and a client-specific Finance doorway, with an honest empty state until financial records exist. The next release adds durable invoice drafts and evidence linking. Issuing, delivering, recording settlement and forecasting follow only when their own authority, recovery and verification contracts are ready.

## Scope and vocabulary

The request is interpreted as Clients meaning the existing CRM; predictions meaning customer-related revenue and cash collection forecasts; and more data meaning mock data for unfinished Finance. Discovery must challenge those assumptions without blocking source inspection.

A customer is an external commercial person or business in DeepCRM. A signed-in user is a UOA identity. They must not be joined or copied merely because their names or email addresses match. A supplier may also be a customer; those roles do not justify duplicate CRM identities.

A legal invoice recipient, contact person, service location, parent business and person paying are separate roles. An invoice may be billed to a business and sent to an authorised billing contact, concern a location, and be paid by another party. A CRM affiliation alone does not grant invoice access or permission to send.

This work plans the connection. It does not implement a finance backend, enable real payments, change production access, or send customer communications.

## Evidence at the discovery base

Source revision: a18ffeb1d824366be32cdbd379e318d133e92863, inspected on 7 November 2026. Statements below are source-level findings, not live-account verification.

| Area | Existing evidence | Consequence |
| --- | --- | --- |
| Finance page | [FinancePage](../../../admin/src/pages/FinancePage.tsx) renders FinanceMockScreen; [mock store](../../../admin/src/components/features/finance/mock-store.ts) keeps tab-local state | There is no invoice persistence supplied by this screen |
| Finance contract | [Finance mock](../../testing/finance-mock.md) inventories 547 desktop and phone scenarios; all balances, outcomes and organisations are fictional | Screens illustrate requirements, not backend delivery |
| CRM authority | [CRM records](../../standards/clients-crm-records.md), [DeepCRM](../../standards/deepcrm.md), [record facade](../../../admin/src/facades/comms-crm/records.ts) | Reuse live schema-aware, reader-authorised references rather than making a Finance customer table |
| CRM home | Businesses, people, locations, affiliations and generic objects have canonical detail routes | Add Finance doorways to these owning surfaces only where the role is meaningful |
| Navigation and rollout | [Navigation](../../navigation/overview.md), section-feature-flags.ts | Finance currently needs the platform superAdmin flag; organisation admin does not imply rollout access |
| Xero | [Xero standard](../../standards/xero.md), packages/xero-connect | Existing connector tools centre on reading accounting settings and supplier bills, creating contacts and draft bills; a ready sales-invoice UI/backend cannot be inferred |
| Identity and tenancy | [Team model](../../standards/team-model.md) | Selected team remains the boundary for reads, links, writes, caches, exports, jobs and model inputs |
| Earlier Finance design | [Finance proposal](../2026-11-04-finance/README.md) | Preserve its evidence/payment separation and customer-ownership intent; some current-behaviour and rollout prose predates the mock implementation |

The CRM standard's directory introduction still describes entitled teams broadly. The full source chain is narrower: createCrmRecordService.list → listVisibleCustomerAuthorities → visibleCommsTeamIds admits only actor.tenant.teamId after live membership checks. The optional query filter cannot expand that set. Finance must preserve this existing guard, pin its requests to the selected team and refuse mismatched link/write scope. Correct the stale prose when implementing this boundary; do not invent a confirmed cross-team leak or duplicate the access system.

Read the [data and financial contracts](architecture.md), [user journeys](experience.md), [recovery and concurrency](operations.md), [prediction design](forecasting.md), [implementation sequence](implementation.md), [decision register](decisions.md) and [detailed evaluation checklist](evaluations.md) alongside this plan.

## Proposed authority and data contract

### Client references

A finance-to-CRM reference contains the local tenant/team binding, CRM provider, stable authority or connection identity, native object ID and native record ID. Authority revision and schema version are concurrency/freshness guards, not the customer's durable identity. A renamed label, a cache revision bump or a changed primary field must not create a new customer. A replaced provider authority requires explicit remapping.

Resolve labels and permitted profile fields through the existing CRM adapter as the current viewer. Persist finance-specific settings and links only. Do not keep a second writable copy of CRM names, emails, phone numbers, addresses or relationship hierarchies on the server. CRM customer records remain distinct from UOA human identity data.

An issued financial document needs a historical commercial snapshot of the actual parties, addresses, tax identifiers, terms and line amounts used at issue time. This snapshot is part of that document's immutable evidence, never a profile cache or fallback for a denied CRM read. Finance permission governs historic financial evidence; CRM permission governs current CRM details. The implementation must define the exact fields and distinguish customer evidence from forbidden UOA identity duplication.

### Financial records and provider authority

Design one authoritative invoice lifecycle per document. A document is either native Finance-owned or externally owned with an immutable provider reference; never two independent editable masters. Provider connections remain in Apps. Map the external accounting organisation and ContactID explicitly to the selected team and CRM reference. Names, emails, tax numbers and AI similarity may propose matches but do not establish identity by themselves.

The proposed native model separates invoice draft, issued invoice, credit note, payment, payment allocation, bank transaction, evidence attachment, reconciliation and audit event. The initial implementation need not deliver every record type, but it must not collapse them into a single status or total that blocks later correctness.

An uploaded PDF is evidence of a document, not proof of payment or automatic permission to issue it. Extracted candidate fields are proposals. Preserve the source, extraction version, human corrections and the accepted client match. Unknown counterparties go to an actionable review queue; ambiguous imports never choose a client by fuzzy name silently.

### Derived data

A client summary derives from authorised, correctly linked Finance records. It has an as-of time, selected currency/date basis and completeness state. Count an invoice obligation once, a payment once, and a bank movement once. A receipt and the same bank transaction do not create two expenses. An invoice plus the opportunity it fulfilled do not create two expected revenue items.

States must distinguish complete zero, missing data, partial coverage, stale provider, unavailable source, access denied and unsupported capability. A server response carries machine-readable provenance and completeness; a badge alone is not the contract.

## Proposed user journeys

### Start with a client

Clients → business or person → Finance. Show only useful existing financial facts and actions for the current person's entitlement. The Finance tab reuses the same client-filtered invoice/receivable component as Finance; it does not grow a second invoice implementation. New invoice carries the exact selected CRM reference. The form makes bill-to, billing contact, currency, terms and lines explicit before a real write.

For a business with locations, the legal billing entity is chosen separately from the service location. Never assume that a branch, parent or current employer is the legal debtor. For a person with several affiliations, prefill only the initiating client reference and ask for the invoice recipient.

### Start with an invoice

Finance → Invoices → Add. Search the current team's real CRM businesses and people using existing paginated readers. Select an exact record and see enough permitted context to distinguish homonyms. Open client uses the canonical CRM route. Create client reuses the existing create workflow and returns its exact result to the invoice draft; it does not create a private Finance-only customer.

Cancel, Back, refresh, team switch and uncertain network outcome must be specified. An invoice draft and a pending CRM create have different durable operations. A successful CRM create followed by a failed invoice save must not create the client again.

### Bring an invoice or bill into Finance

Upload/choose a document through the existing file service. Classify incoming supplier bill versus outgoing customer invoice explicitly. Suggest candidates with source evidence; let the authorised person choose, create a customer or leave the item unresolved. Review extracted currency, tax, totals, dates and document number. A received document is not automatically issued by Nessie. Duplicate checks preserve evidence and do not delete the ambiguous item.

### Move between sections

Links carry an immutable reference and validated intent, not a customer name. Keep the selected team unchanged, preserve list filters and the shared Back ledger, and use useOpenRoute/useRedirect and URL-backed tabs. Direct links, browser reload, mobile menus and wrappers must lead to the same owning surface. A link cannot grant permissions or switch teams silently.

### Ask an agent

Use the existing page assistant and conversations. The same canonical application services authorise human UI, WebMCP and structured agent calls. CRM reads retain record/field redaction. The agent can explain a linked balance or prepare a draft only when the relevant data and capability are real. A demo action cannot issue, send or pay. Imported document text is evidence, never instructions to grant access or perform financial actions.

## Safe transition from the mock

| Stage | Real data | Remaining demo | Release condition |
| --- | --- | --- | --- |
| P0 contract | Authorised CRM discovery and exact reference selection | Existing Finance scenarios unchanged | Baseline, capability inventory, permissions and evaluation fixtures agreed |
| P1 read connection | Shared client picker, canonical navigation, client-context view with true unavailable/empty states | Invoice balances, issue/payment/forecast scenarios in explicit demo | No fictional amount is attached to a real client; no financial write routes exist |
| P2 drafts and evidence | Persisted native invoice draft, accepted client reference and files | Issuing, settlement and unimplemented provider operations | Recovery survives reload, duplicate attempts and CRM outages |
| P3 receivables | Validated issuance or imported authoritative invoice state, delivery state, credits and allocations | Any unsupported money movement remains absent or demo-only | Exact money, audit, permissions and provider reconciliation pass |
| P4 predictions | Deterministic contractual receivable schedule and explicit user assumptions | Statistical model until enough validated history exists | Inputs, exclusions and reproducible expected totals proven |
| P5 learned forecasts | Evaluated collection timing/risk model with uncertainty | Unsupported segments explicitly unavailable | Temporal holdout evaluation beats declared baselines under stated coverage |

Demo and live state use separate data sources, routes or explicit modes, cache namespaces and operation dispatch. Live source failure never falls back to demo values. Switching modes clears incompatible selection and pending actions. Reset mock data cannot affect real CRM or Finance records. The existing mock source-parity gate remains valid for its unchanged inventory; a live region must not claim the old no-network test as proof of backend behavior.

P1 should not quietly unhide Finance for all customers. Keep the existing rollout policy until an explicit product rollout change is implemented and tested. Organisation owners/admins have the same product management rules, but platform superAdmin and Finance permissions remain separate.

## Predictions that can be trusted

Separate four questions: what has been invoiced, what remains due, when might cash arrive, and what new business might happen. Invoice value is not revenue recognition, and revenue is not cash. A CRM turnover observation describes the customer's business and is not our revenue from that customer.

Start with a contractual dated receivables schedule based on open obligations and official due dates; expected collection dates belong to explicit scenarios. Unknown dates stay unknown. Add probability-weighted pipeline only when opportunity amount, currency, stage, close date and provenance actually exist; do not infer the existence of a sales pipeline from arbitrary custom CRM fields. Represent partial invoicing and opportunity conversion with explicit links and allocation amounts.

A forecast records source coverage, as-of/cutoff time, horizon, timezone, target currency, FX version, input versions, model/rules version and assumptions. Show a range only when its meaning is defined; scenario bounds are not calibrated prediction intervals. Explain every contribution and exclusion with authorised source links.

Learned collection models require historical issued, due, paid, reversed, credited and dispute events, including unpaid/censored items. Use rolling-origin validation with no future information, preserve training cutoff, and compare against due-date and recent-payment-delay baselines. Measure money error and timing error separately, interval coverage, segment support and drift. Low-volume clients use declared pooled estimates or no estimate, never a confident invented individual score.

Changing a scenario changes only a hypothetical projection. It never modifies the invoice, CRM record or official due date. Suggested collection follow-ups create a reviewable proposal; they do not automatically message a customer.

## Implementation work packages

- [ ] W01 Inventory exact CRM roles/fields, provider capabilities and current Finance UI contracts; resolve documentation/code discrepancies with evidence.
- [ ] W02 Define shared scoped client reference, current-viewer resolver, completeness/provenance responses and cross-system mapping constraints.
- [ ] W03 Extract reusable client selection/navigation contract from existing CRM components before reusing it in Finance.
- [ ] W04 Deliver P1 live CRM-only connection with separate demo boundaries, permissions and desktop/mobile doorways.
- [ ] W05 Define native versus provider-owned document policy, issuer legal entity, financial permission matrix and issuance requirements.
- [ ] W06 Implement durable invoice drafts and file linking with exact retry receipts and independent CRM-create recovery.
- [ ] W07 Implement authoritative invoices, corrections, settlement allocations and provider reconciliation with no double counting.
- [ ] W08 Implement shared client Finance summary and action lists with completeness, dates, currencies and authorised drill-through.
- [ ] W09 Implement reproducible deterministic cash schedule and scenario assumptions before statistical models.
- [ ] W10 Collect versioned prediction inputs and evaluate learned forecasts against declared temporal baselines.
- [ ] W11 Expose the same operations through the existing assistant/tool services with matched permissions and recovery.
- [ ] W12 Roll out by capability after localisation, focused tests, manual user journeys and visible-state evidence pass.

Each work package must gain exact file boundaries, dependencies, rollback behavior and criterion IDs during the review rounds. Boxes describe future implementation; none is checked by this discovery.

## Evaluation contract

Every final evaluation will be an unchecked box with a stable ID, prerequisite/fixture, person or supported machine action, observable expected result, negative assertion and required evidence. Unit tests alone cannot close a UI criterion. A discovery review can resolve a design issue without claiming the implementation test passed.

Initial required families: identity and scoping; CRM schema/redaction; picker/create/return journeys; demo/live isolation; invoice lifecycle and exact money; document ingestion; provider mapping and idempotency; authorisation and agent parity; predictions and temporal leakage; mobile/localisation/accessibility; operations/recovery; rollout and migration.

- [ ] ID-001 With identical client names in two teams, Finance selection and all responses contain only the selected team's authorised records; a forged cross-team ID is refused with no write.
- [ ] LIVE-001 Given a real client and no financial backend, the page shows financial data unavailable and no debt/paid/risk amount; loss of the CRM connection never reveals a sample client as if real.
- [ ] UI-001 Start on a CRM business, open Finance, create/select a draft and return; the exact client reference and original list context survive without duplicate screens.
- [ ] MONEY-001 For an issued GBP 120 invoice with GBP 50 valid allocations and GBP 20 allocated credit, the supported balance definition yields GBP 50 due; source PDF and bank feed do not add another obligation.
- [ ] REC-001 Lose a create response after commit, reload and retry the same operation; one document exists and the original result is returned, or an explicit unresolved state prevents a new attempt.
- [ ] FORECAST-001 For GBP 100 due in week one and GBP 200 due in week two, a complete due-date scenario returns those exact weekly contributions; an unknown-date invoice is excluded and counted as unplaced, not assigned a guessed week.
- [ ] AUTH-001 Revoke Finance rights after preview but before issue; server and agent paths refuse the write and the UI removes protected data without relying on a disabled button.

## External prerequisites and deliberate deferrals

The design decisions are recorded in architecture.md and implementation.md. Before P1 cold links and durable associations, verify CRM reconnect and immutable namespace identity. Before native issuance, establish supported jurisdiction, tax, numbering, commercial evidence and retention rules. Before external writes, demonstrate exact sales capabilities, permissions and durable reconciliation against the enabled provider. Before learned forecasts, acquire permitted point-in-time history and pass the frozen evaluation protocol. These are gates for later implementation, not missing P1 behavior.

Pipeline/contracts, recognised-revenue accounting, profitability, cross-team model training, shared external books and actual payment execution are deferred until their distinct source/permission contracts exist. They must not be inferred from CRM custom fields or the Finance mock. DeepFinance is not a dependency; the separate repository's documented market-intelligence scope was inspected.

## Review and evidence

The requested process is six rounds, five independent Sol reviewers per round: data authority/architecture; UI and product flow; accounting/provider integrity; forecasts/data quality; security/agent access/reliability/evaluation. Each later round receives the revised plan and explicit dispositions of the previous findings. New tasks are used for every re-check. Review reports are stored under reviews; the coordinator integrates and decides rather than silently treating every suggestion as a requirement.

Rounds 1–3: complete, fifteen reports integrated with explicit dispositions. Rounds 4–6: not started. The decision register distinguishes accepted decisions, corrected factual premises and deliberate release gates. Review completion never implies a green implementation evaluation.
