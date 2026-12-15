# Exact Finance money foundation

The W05 money module supplies pure draft-preview, line-correction and allocation arithmetic. It is deliberately machine-only until the later draft/ledger surfaces use it. It has no routes, database, CRM records, identity fields, issuer configuration, provider calls or enabled issue/send/payment action. No central Clients–Finance acceptance case is completed by this foundation alone.

## Interfaces and serialization

Import contracts from @nessie/schemas/finance-money or the explicit exports in @nessie/schemas. Import calculators from api/src/services/finance-money/index.ts. The package subpath keeps pure consumers independent of unrelated schema exports.

All exchanged values are plain JSON. FinanceMoney is { currency: 'GBP', amount: '120.00' }; amounts are decimal strings, never JavaScript numbers or JSON bigint values. Calculated amounts use fixed settlement precision. Accepted input can omit trailing zeroes; no value is coerced from a number or localised text. IDs identify immutable accepted lines and individual tax components, not CRM or human identities.

| Export | Input → output |
| --- | --- |
| calculateFinanceInvoice | FinanceInvoiceCalculationInput → FinanceInvoiceCalculation |
| calculateFinanceLineCredit | FinanceLineCreditInput → FinanceLineCreditCalculation |
| calculateFinanceBalance | FinanceBalanceInput → FinanceMoney outstanding |
| calculateFinanceSourceAvailability | FinanceSourceAvailabilityInput → FinanceMoney reusable source balance |
| calculateFinanceAllocation | FinanceAllocationInput → FinanceAllocationCalculation with sourceRemaining and destinationRemaining |
| sumFinanceMoneyByCurrency | FinanceMoney[] → FinanceMoney[] sorted by currency, without a mixed-currency total |
| normalizeFinanceMoney | FinanceMoney → fixed-scale FinanceMoney |
| validateFinanceMoneyRepresentation | FinanceMoney and explicitly supported precision → fixed-scale FinanceMoney, or refusal |
| financeMoneyToMinorUnits / financeMoneyFromMinorUnits | FinanceMoney ↔ internal bigint minor units; stringify amounts before DB/UI transport |
| getFinanceCurrencyPrecision | Supported currency string → precision; unknown currency refuses |

Schema exports: FinanceCurrencySchema, FinanceAmountSchema, FinanceNonnegativeAmountSchema, FinanceQuantitySchema, FinanceUnitPriceSchema, FinancePercentageSchema, FinanceMoneySchema, FinanceLineTaxSchema, FinanceLineInputSchema, FinanceInvoiceCalculationInputSchema, FinanceTaxComponentAmountSchema, FinanceAcceptedLineSchema, FinanceLineCreditInputSchema, FinanceBalanceInputSchema, FinanceSourceAvailabilityInputSchema and FinanceAllocationInputSchema. Corresponding inferred types and calculation-result types are explicitly exported. All object schemas are strict: unknown fields refuse.

FinanceMoneyError exposes only a structural code: invalid_input, unsupported_currency, unsupported_precision, amount_out_of_range, currency_mismatch, capacity_exceeded, invalid_components or unsupported_correction_basis. Schemas provide their own safeParse validation errors. No error includes supplied commercial values.

## Bounded policy

The v2 arithmetic catalogue adds PLN, HUF, RON, DKK, SEK and historical BGN at two decimal places. GBP, EUR, USD and CZK retain two places, JPY zero and KWD three. The ISO 4217 maintenance agency lists these minor units and moved BGN to its historical list when Bulgaria adopted EUR on 1 January 2026. A BGN source amount keeps its original denomination. Evidence for a changeover includes the original BGN balance and the conversion at EUR 1 = BGN 1.95583. [ISO 4217 currency lists and changeover notice](https://www.six-group.com/en/products-services/financial-information/market-reference-data/data-standards.html) [ECB changeover](https://www.ecb.europa.eu/euro/changeover/bulgaria/html/index.en.html)

Invoice calculations record the first catalogue supporting the currency, so existing v1 calculations reproduce their original evidence. The native GB/CZ issuing policies still admit only their six v1 currencies. Cash books, receipts, reporting rates and general ledgers can record the additional currencies. Provider precision must equal the catalogue precision, including when trailing places are zero.

Settlement amounts allow at most 18 integer digits and the currency's precision. Quantity is positive with at most 12 integer digits and six fractional places; nonnegative unit price has at most 18 integer digits and eight fractional places. Percentage inputs range from zero to 100 with at most six fractional places. Inputs, intermediate products and sums use bigint arithmetic. Outputs exceeding the amount bound refuse rather than overflow. Each document is bounded to 1,000 lines, each line to ten parallel tax components, and each aggregate input list to 10,000 amounts. Consumers must page/reconcile complete input sets before invoking these bounded calculations.

Decimal strings use ASCII digits, optional minus for signed reporting money, and a dot separator. Grouping, commas, exponent notation, whitespace, leading zeroes, negative zero and excessive scale refuse. Localisation belongs at the input/display boundary; it cannot change stored values. Invoice/credit lines and settlement amounts use nonnegative magnitudes; signed money is for reporting and does not itself authorise a negative invoice or credit writer.

## Line rounding and discount order

FINANCE_MONEY_POLICY_VERSION is finance-line-half-up-v1 and is required on invoice/credit inputs. Persist it and the returned currencyCatalogueVersion with the accepted calculation. A future policy needs a separate version rather than silently changing historical results.

1. Multiply exact quantity by exact unitPrice.
2. Apply the explicitly supplied discountPercent to that exact extension. There is one percentage discount, before tax; no header discount or fixed-amount discount.
3. Round the discounted extension half-up once to currency precision.
4. With tax.mode none, this accepted amount is both net and gross and taxComponents is empty. This mode is an arithmetic choice, not evidence of a legal exemption.
5. With exclusive tax, that amount is accepted net. Each parallel component is half-up(net × ratePercent / 100), independently. Gross is accepted net plus those components; tax never compounds.
6. With inclusive tax, that amount is accepted gross. Exactly one component is supported: half-up(gross × ratePercent / (100 + ratePercent)). Net is exact gross minus that tax, including ties. Multiple inclusive taxes/residual distribution refuse.
7. Sum the accepted rounded line net, tax and gross amounts. Never recalculate tax on the document net total.

Inclusive and parallel taxes and the percentage-discount ordering are calculation policy only. They are not jurisdiction admission, sales-tax validation, a legal exemption or permission to issue. Compound/withholding/reverse-charge/special tax bases, multiple inclusive components, document residuals, FX and tax-only corrections are unsupported. An adapter or jurisdiction requiring another basis must refuse this policy. In particular, three GBP 0.03 exclusive lines at the fixture 20% rate give net 0.09, tax 0.03, gross 0.12. No aggregate-tax 0.11 substitution is permitted.

An invoice input has policyVersion, currency and lines. Each line has lineId, quantity, unitPrice, discountPercent and tax. Tax is {mode:'none'}, {mode:'exclusive',components:[{componentId,ratePercent}]} or the one-component inclusive equivalent. The output carries policyVersion, currencyCatalogueVersion, currency, precision, lines, netAmount, taxAmount and grossAmount. Every output line is FinanceAcceptedLine: {lineId,netAmount,taxComponents:[{componentId,amount}],grossAmount}. Duplicate line/component IDs refuse. Downstream drafts retain input intent separately from these accepted amounts; source/imported totals remain separate until any mismatch is resolved.

## Original line correction capacity

FinanceLineCreditInput contains policyVersion, currency, originalLine, creditedNetAmount, creditedTaxComponents and the requested positive netAmount. Original amounts are immutable accepted post-discount economic components; current quantity, rates and CRM data do not recompute them. Include every original tax component in creditedTaxComponents, even when its credited amount is zero. Component order is immaterial on input; output follows the original component order.

For each original component, cumulative credited tax is half-up(original tax × cumulative corrected net / original net). This credit's tax is cumulative tax minus already credited tax. Full correction consumes the exact remaining tax. Supplied prior components must equal the same policy's cumulative result; corruption or a different policy refuses. Original gross must equal accepted net plus original taxes. Each net/tax component is independently bounded; the caller cannot spend unused capacity from another line.

The output contains policyVersion, currency, line (this positive credit's accepted components), cumulativeNetAmount, cumulativeTaxComponents, remainingNetAmount and remainingTaxComponents. A GBP net 0.03/tax 0.01 line corrected in three net 0.01 steps yields tax 0.00/0.01/0.00. Multiple original taxes are independently apportioned. A zero-net proportional basis or a zero-net/tax-only request refuses.

The gross-220 fixture consists of A net 100/tax 20 and B net 100/no tax. Once A is fully credited, another A net 50/tax 10 refuses even though B leaves 100 of document capacity. B can still be corrected on its own accepted components. Issued credit consumption includes unallocated and refunded credits. Allocation, allocation reversal and refund do not replenish correction capacity and are not accepted inputs to this calculator. Native issued-credit reversal remains unavailable.

These functions validate supplied snapshots only. The ledger owner must verify immutable line/document anchors, original accepted policy, currency, complete cumulative issued credits, source coverage and revision under its database transaction/locking and idempotency constraints. It must enforce any document residual/capacity policy too. No locking, authorisation, replay protection, ledger completeness or concurrency guarantee is claimed here.

## Allocation and balance fixtures

FinanceBalanceInput is {issued,allocatedPayments,allocatedCredits}. Supply only complete active allocations; the future ledger resolves reversals and deduplicates economic identities first. Unallocated credits never enter this input. calculateFinanceSourceAvailability accepts {source,allocations,refunds}; refunds consume reusable source value independently of invoice due. calculateFinanceAllocation accepts {sourceAvailable,destinationOutstanding,amount}; it returns the remaining source and destination. Negative settlement, zero allocation, overconsumption and cross-currency allocation refuse rather than clamp or invent FX.

| Fixture | Exact result |
| --- | --- |
| GBP issued 120, payment allocated 50, credit allocated 20 | Due GBP 50.00 |
| Same invoice/payment, credit 20 unallocated | Due GBP 70.00; source credit GBP 20.00 separately |
| Reverse the 50 payment allocation, retain 20 allocated credit | Due GBP 100.00 |
| Receipt 150, allocate 120 | Due GBP 0.00; unapplied GBP 30.00 |
| Full correction credit 120 after payment 50; allocate credit 70 | Original due GBP 0.00; available credit GBP 50.00 |
| Refund that available 50 | Separate source outflow; original due remains zero |
| Allocate available 50 to eligible replacement due 100 | New due GBP 50.00; original payment remains attributed |
| GBP 120 plus GBP -20 plus EUR 100 | Separate GBP 100.00 and EUR 100.00; no combined amount |

Allocation arithmetic does not prove debtor/issuer/authority compatibility. The ledger must enforce those immutable anchors, beneficiary attribution for third-party cash, grants, revision checks and source/destination locking. Current CRM association/remap is not an economic debtor transfer. Receivables/payables remain separate caller populations. Incomplete settlement coverage cannot produce an exact outstanding claim merely because a calculation succeeds.

## Focused verification

Normal package test discovery includes packages/schemas/src/__tests__/finance-money.test.ts and api/test/finance-money*.test.ts. The coordinator will register test:finance-money in the package scripts, Turbo and focused-gates.md after integrating this foundation. Until that wiring exists, do not cite the task as executable. Its intended command is DATABASE_URL=… pnpm exec turbo run test:finance-money --filter=@nessie/schemas --filter=@nessie/api --concurrency=1. Package tests use the standard Turbo dependency path with DATABASE_URL exported; these focused files themselves are pure and require no database.

Coverage fixtures include decimal syntax/scale/range; signed reporting; explicit unsupported bases; exact high-value extension; inclusive/exclusive/parallel/no-tax rounding and discount order; duplicate IDs; cumulative multi-component credits; exhausted taxable-line capacity; corrupt prior components; settlement/refund/reversal arithmetic; mixed currencies without summation and provider precision refusal. The bounded small-cent partition oracle checks every one-cent partial credit for net 1–12 cents and tax 0–6 cents.

No browser, DB, provider or native behavior changes in this module. Those acceptance flows, jurisdiction admission, transaction races and DB/UI serialization integration remain downstream verification. Source-level manual checks must name the revision/host and report separately from unexecuted Turbo tests.

## W05 delivery evidence

On 8 November 2026, the worker exercised source revision ec7921ae4aa9b93c54f91328b44e7a14d896d1ce on Windows Minis, Node v24.17.0, in the dedicated t3/finance-money-foundation worktree. The source base was 802a91497cda6111eaefcaee78974f288d3742fe. Actor/interface: local implementation worker calling the exported pure TypeScript functions with fictional inputs. No application, customer/provider account or database was used.

Observed source-interface results:

- Three GBP exclusive 0.03 lines: net 0.09, tax 0.03, gross 0.12.
- Three net 0.01 credits against accepted net 0.03/tax 0.01: tax 0.00, 0.01, 0.00.
- Gross-220 fixture after full correction of taxable A: another A net 50 refused with capacity_exceeded.
- Issued 120/payment 50/allocated credit 20: 50.00 due; with credit unallocated: 70.00 due and 20.00 separately available.
- Receipt 150 allocated 120: source remaining 30.00 and destination remaining 0.00.
- GBP 120 minus GBP 20 alongside EUR 100: separate GBP 100.00/EUR 100.00 groups.
- Inclusive 120 with 10% discount and fixture 20% tax: 90.00 net, 18.00 tax, 108.00 gross. Parallel 20%/5% on net 100: gross 125.00. Discount 50% on net extension 0.05 before tax: 0.03 net/0.01 tax/0.04 gross.
- Source credit 120 minus allocation 70 and refund 50: 0.00 available. Zero-net correction refused with unsupported_correction_basis.
- Signed reporting -120 normalised to -120.00; KWD 1.001 retained all three places. Two-place representation refused with unsupported_precision. Cross-currency allocation refused with currency_mismatch. Trailing newline, grouping, exponent and negative-zero inputs failed schema validation. Compound and multiple-inclusive taxes failed schema validation.

The bounded source check used Node registerHooks/stripTypeScriptTypes to load only owned TypeScript and the installed Zod 3.25.76 dependency. It did not consume another checkout's application build outputs. The supported packaged/dist export path remains unverified until the integration build. A strict no-emit TypeScript 5.9.3 check covered ten owned source/test files with the repository's strict/no-unused/no-unchecked-index settings: zero diagnostics. ESLint 10.2.0 used this worktree's repository configuration against those ten files and the changed schema barrel: zero warnings/errors. Each isolated check used a 256 MiB heap. git diff --check passed; every changed code file is below 500 lines.

Unexecuted: the 25 committed package tests through Turbo, full package build/typecheck, database/transaction races, browser/UI, provider and native checks. The shared test:finance-money task still needs coordinator wiring. Heavy compilation/services/DB suites were not run without a resource reservation; Maxis access/recovery remains coordinated by the parent. This report establishes source arithmetic only. It checks no central acceptance box and claims no legal admission or financial concurrency guarantee.
