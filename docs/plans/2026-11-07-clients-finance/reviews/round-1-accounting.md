# Round 1 accounting review

The first CRM connection can ship without accounting writes. Sales invoicing cannot be presented as an extension already supplied by Xero: the inspected connector creates draft supplier bills. The strongest missing decisions concern durable write recovery, issuer authority, provider organisation boundaries and the meaning of a settled balance.

Evidence was inspected on 7 November 2026 in the assigned worktree C:/Users/ondre/.t3/worktrees/Nessie/t3-f0feb880, branch t3/accounting-finance-discovery, from the committed discovery base. This report changes documentation only. AGENTS.md, the discovery README, Xero and financial-guidance standards, the earlier Finance proposal and connector source were read directly. Unslop was read through the GitHub connector. No build, server, live accounting account or product flow was exercised. Findings below distinguish source facts from proposed contracts; none establishes legal compliance.

## R1-ACCOUNTING-01 — high: supplier tooling is not a sales capability

Verified: packages/xero-connect/src/xero-bill-body.ts draftBillRecord fixes Type to ACCPAY and Status to DRAFT. xero-read-tools.ts billsList filters ACCPAY; billGet explicitly refuses a sales invoice. xero-write-tools.ts has contactCreate, billDraftCreate and billDraftUpdate. The discovery correctly warns about this, but W07 still groups authoritative invoices, corrections, allocations and reconciliation into one package without a capability inventory or separate release dependencies.

Failure: a developer reuses the bill builder for New invoice and records an outgoing sale as a payable. Alternatively a successful draft response is shown as issued or delivered. Neither outcome follows from these tools.

Decision proposal: keep P1 CRM-only. Split W07 into sales reads, sales draft preparation, authorisation/issuance, delivery, credit allocation, payment recording and reconciliation. Each provider capability needs a schema, grant, permission, response projection, recovery policy and UI doorway. A common HTTP sender accepting an endpoint is not a supported user capability. Acceptance must assert direction, provider type and persisted status, and separately assert that no mail or cash movement occurred.

## R1-ACCOUNTING-02 — blocker for external writes: retry safety expires and changes with batch membership

Verified: billIdempotencyKey hashes tenantId and sorted sourceKeys, not an immutable payload version. billDraftCreate sends one batch with itemised responses. contactCreate sends no idempotency key. The Xero standard acknowledges a six-minute window, then recommends checking supplier/reference/date. Official [idempotency guidance](https://developer.xero.com/documentation/guides/idempotent-requests/idempotency/) confirms that cache expiry permits a new execution and changing a request under an existing key conflicts.

Failure: batch A,B commits; the response is lost. Retrying A alone produces a different key and can create A twice. Correcting B while reusing A,B changes the payload under the same key. Waiting beyond the provider window defeats the original key. Two genuine purchases may share supplier, date and reference, so matching those fields cannot prove an uncertain write did or did not commit.

Proposed contract: durable operation records bind selected team, provider tenant, operation ID, canonical payload hash, payload revision and per-item receipt. Record intent before dispatch. Preserve partial success and never resend confirmed items. Distinguish rejected, confirmed, unknown and reconciliation-required. An unknown result must survive reload and worker restart. Reconcile through authoritative provider IDs or a proven correlation mechanism; ambiguous searches require review and block automatic replay. A changed draft is a new version after resolving the prior attempt. Provider idempotency complements this ledger; it does not replace it. Specify contact creation recovery too, independently of invoice saving.

## R1-ACCOUNTING-03 — blocker for accounting reads: a team is not an external ledger partition

Verified: docs/standards/xero.md stores one external tenant on a connection and sends xero-tenant-id on Accounting calls. billsList filters by supplier and date but has no Nessie team discriminator. The discovery leaves shared external organisations as an open decision.

Failure: teams A and B connect the same accounting organisation; an account-wide invoice sync leaks B's counterparties into A, even though A's CRM picker is correctly scoped. Contact IDs must also be interpreted inside the external organisation, not as global customer identities.

Recommendation: initially refuse shared-ledger ingestion unless an explicit, enforceable record-level partition exists. A connection being accessible in a team is insufficient evidence that every external invoice belongs to it. Map selected team, connection authority, external organisation, object type and external record ID, plus an explicit DeepCRM reference. Do not infer links from email, tax number or name. Reconnect to a different organisation must suspend old mappings and pending operations rather than rewrite them. Imports, exports, caches, jobs and assistant context require the same boundary.

## R1-ACCOUNTING-04 — high: balance needs typed allocation events

Verified: the proposed model separates credits and allocations, but MONEY-001 says GBP 20 credit without specifying whether it is allocated. Xero's [Payments API](https://developer.xero.com/documentation/api/accounting/payments) distinguishes invoice payments, credit-note refunds and prepayment/overpayment refunds. [Xero credit notes](https://central.xero.com/0/article/Credit-notes) describes credit allocations and refund transactions separately. A credit may exist without reducing this invoice.

Worked oracle: issued GBP 120; valid cash allocation GBP 50; allocated credit GBP 20 gives GBP 50 due. An unallocated GBP 20 credit leaves invoice due GBP 70 and customer credit available GBP 20. Reversing the GBP 50 payment restores due to GBP 100 if the credit remains allocated. Refunding that credit is not another reduction of the original invoice. A GBP 150 receipt allocated GBP 120 leaves zero due and GBP 30 unapplied; do not show minus GBP 30 debt or discard it.

Recommendation: identify allocation source, destination, currency, amount, effective date, reversal and provider identity. Prevent over-allocation transactionally. Preserve credit issuance, credit allocation, cash settlement, bank movement and reconciliation as separate facts. A payer may differ from the debtor. Never net receivables and payables merely because one CRM party has both roles. Amend MONEY-001 with allocated-credit wording and additional negative oracles.

## R1-ACCOUNTING-05 — high: exact monetary rules cannot reuse the current numeric schema unchanged

Verified: xero-inputs.ts MoneySchema uses JavaScript numbers and a four-decimal tolerance for quantity and unit amount; CurrencySchema accepts any three uppercase letters. xero-write-tools.ts requests unitdp=4, while billGet does not. taxRatesList projects expense applicability, not sales applicability. These are supplier-tool contracts, not a universal Finance money model.

Official [rounding guidance](https://developer.xero.com/documentation/guides/how-to-guides/rounding-in-xero) distinguishes four-place unit prices from two-place summary values and describes line-level tax rounding. Currency-specific native precision and Xero representability therefore need an explicit compatibility boundary.

Proposal: store decimal strings or exact decimal values, currency and scale; define quantity precision separately. Select supported currencies from an authoritative versioned catalogue and provider capability. Store tax type, inclusive/exclusive/no-tax basis, account, applicable rule version and accepted totals. Preserve provider-calculated results and explain discrepancies before issue. Never silently round unsupported KWD 1.001 into 1.00. Three GBP 0.03 exclusive lines at 20%, each rounding 0.006 tax to 0.01 under the chosen policy, total GBP 0.12; taxing the aggregate gives GBP 0.11. This must be an explicit fixture rather than an incidental floating-point result. A GBP report cannot add EUR 100 to GBP 100 as 200: show separate currencies or a dated, sourced conversion with missing-rate exclusions.

## R1-ACCOUNTING-06 — high: issuer and lifecycle transitions need a release contract

Verified: organisationGet returns legalName, country, taxNumber and base currency. It does not establish the complete legal issuer configuration or a supported jurisdictional ruleset. The earlier proposal uses draft/issued/partial/paid/overdue/cancelled as a workflow, while the new plan rightly separates authority but does not enumerate valid transitions.

Failure: switching selected team changes an issued PDF's issuer; a CRM rename changes the historic recipient; a Cancel action deletes an issued obligation; email timeout causes a second legal invoice. Overdue is a date-derived condition, not a replacement for partial settlement or disputed status.

Proposal: bind each draft to an explicit issuer and accounting authority. At issue, preserve document number, commercial party evidence, currency, tax and totals, issue date, due-date basis and versioned rendered evidence. Reserve numbering atomically with defined gaps/recovery. Freeze issued economic facts; amendments use the supported correction or credit process. Delivery has separate attempts and outcomes. A delivery retry reuses the same issued document. Confirm applicable jurisdiction, tax handling, numbering and retention with qualified external guidance before enabling issuance; no compliance assertion follows from connector metadata.

## R1-ACCOUNTING-07 — medium: duplicate evidence and duplicate obligations require different decisions

Verified: xero-attach-tool.ts treats matching filename and byte length as an already-attached file. Equal length does not establish equal bytes. The discovery distinguishes evidence from obligations but needs import identities across channels.

Failure: a scanned PDF and provider invoice create two obligations; two different PDFs of equal size and filename are reported as the same evidence. Conversely a reissued PDF for the same provider invoice is incorrectly treated as another debt.

Recommendation: retain content hashes and original bytes for evidence, external organisation/object/ID for provider records, and explicit review decisions for semantic duplicates. A hash identifies bytes, not commercial identity. Preserve alternative sources and corrections without counting them again. Detect changed provider records as versions, not new obligations. Externally changed dates, voids, allocations and reversals must invalidate summaries and forecasts through repeatable reconciliation.

## Unchecked evaluation cases

- [ ] AC-01 Given real CRM client and current supplier-only connector, open New sales invoice. Expected: capability unavailable or native draft-only contract; negative: no ACCPAY write, issue claim or sample balance. Evidence: UI capture and recorded outbound calls.
- [ ] AC-02 Given A,B partially accepted and response lost, restart then retry subset and edited payload. Expected: confirmed A retained once, B resolved per receipt/version, ambiguity visible; negative: no blind recreate after expiry. Evidence: durable operation rows, dispatch log and provider count/IDs.
- [ ] AC-03 Given two teams sharing an external tenant and homonymous contacts, ingest and forge another team's mapping. Expected: explicit refusal or proven partition; negative: no foreign labels, totals, files or model inputs. Evidence: API responses and scoped job logs.
- [ ] AC-04 Given the GBP 120 scenarios above, allocate, reverse and refund through the supported interface. Expected: exact invoice/customer balances for each event; negative: unallocated credit does not reduce invoice due and bank evidence adds no obligation. Evidence: allocation ledger and reconciled readback.
- [ ] AC-05 Given three small taxable lines, inclusive equivalents, unsupported currency precision and missing FX, save/preview/export. Expected: policy-specific exact totals and exclusions agree; negative: locale change alters no stored amount. Evidence: decimal fixtures, provider readback and exported totals.
- [ ] AC-06 Given issued invoice and later CRM/issuer rename, reopen and retry failed delivery. Expected: original issue evidence and number retained with separate delivery attempt; negative: no new invoice, rewritten recipient or deletion. Evidence: artifact hashes and audit events.
- [ ] AC-07 Given equal-name/equal-size different bytes plus the same invoice from PDF and provider, import twice. Expected: distinct evidence, one reviewed obligation; negative: no false byte-equivalence assertion or doubled balance. Evidence: hashes, links and duplicate decision history.

## Decisions required from the coordinator

Keep P1 independent of accounting writes. Choose native versus provider ownership per document; refuse or formally partition shared external ledgers. Require durable uncertain-write reconciliation before P3, including contacts and partial batches. Define allocated-credit, reversal and unapplied-money semantics. Choose decimal/tax/FX policies and provider precision exclusions. Name the issuer and jurisdiction prerequisites before issuance. These are design gates; live permissions, provider account features, jurisdictional advice and actual accounting recovery remain unverified external prerequisites. This report covers Round 1 only.
