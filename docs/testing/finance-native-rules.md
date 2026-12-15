# Native GB/CZ rules preflight

This machine-only module supplies executable rules to the native issue and credit
owners. It performs no ledger mutation, number reservation, rendering, delivery,
refund, VAT-return adjustment or permission decision. The existing Finance
invoice detail and its correction action remain the intended home and doorway;
the parent owns their services/UI and integrated verification. No central
acceptance case is completed by this pure module.

## Direct module interfaces

Contracts are owned by
[finance-native-rules.ts](../../packages/schemas/src/finance-native-rules.ts).
Import the API functions from
[finance-native-rules/index.ts](../../api/src/services/finance-native-rules/index.ts).
The parent must register the `@nessie/schemas/finance-native-rules` package subpath
and any explicit barrel exports; this tranche does not edit shared exports,
package tasks, focused-gates or native-scope files.

| Interface | Exact contract |
| --- | --- |
| evaluateFinanceNativeIssueRules | unknown → FinanceNativeIssueRuleResult; strict-parse FinanceNativeIssueRuleInput first |
| evaluateFinanceNativeCorrectionRules | unknown → FinanceNativeCorrectionRuleResult; strict-parse FinanceNativeCorrectionRuleInput first |
| Refused result | status: refused; failures: {path: (string or number)[], code}[]; draftPreserved: true; issueReadiness: unavailable |
| Accepted issue result | status: accepted; evidence: FinanceNativePolicyEvidence |
| Accepted correction result | status: accepted; original issue evidence; current context/inputHash/inputHashVersion; originalDocument; correctionPolicy; reason; correctionDate; issueDate; refundOrOffsetDate; recognition; corrective minimumRetainThrough/legalHold/taxRecognitionPeriodPending; displayDirection: reduction; lines; lineParticulars; cumulativeCredits; netAmount/taxAmount/grossAmount |

Issue input is a strict object containing `contractVersion: 1`, `context`, existing
`FinanceIssuerConfiguration`, existing `FinanceDraftContent`, exact accepted
`FinanceDraftPreview` calculation, `FinanceNativeCommercialFacts` and `numbering`.
Numbering contains seriesId, issuerId and the exact numbering-policy reference.
There is no client-supplied ready flag or actual-service-readiness boolean.

Context contains selected organizationId/teamId, an operationId, and actor
{type: user or agent, id}. These are references supplied by the canonical current
service admission. A UUID is not permission or freshness evidence. Validate the
real receipt, current human/delegated authority and permitted source fields at
the writer's transaction boundary; never accept this context from a browser as a
grant. All issuer, bill-to and CRM field provenance must match the selected team.
No owner country, copied UOA profile, membership or Xero connection is accepted.
A Czech DIČ may be present for a non-VAT company; only explicit dated VAT status
and tax treatment determine VAT admission, never identifier presence.

Commercial facts explicitly identify legal form, issuer/debtor establishment,
place of supply, territory, business/consumer/public recipient, goods/services,
completion/special supply status, ordinary/special regime, earlier payment or
invoice, unconditional/conditional discount treatment, supply and tax-point dates,
VAT treatment/status and validity interval. They also carry business contact,
Czech register entry, recipient tax-identifier allocation status, agreed due-date
basis, electronic recipient agreement/planned availability, accounting/VAT period
ends, retention extension/hold, Czech accounting responsibility reference and
optional typed local-tax FX facts. The schemas retain unsupported classifications
as explicit facts; services refuse them without inferring ordinary treatment.

Accepted policy evidence pins the rules version and effective interval, exact
ruleset/policy references, issuer configuration reference, originating context,
accepted calculation, dates, treatment/rate, local VAT summary, retention floor,
source IDs/access date and bounded rounding interpretation. `inputHash` is SHA-256
of JSON.stringify of the strict parsed input, with `native-rules-input-v1` hash
version. Store the accepted original input/snapshots with this commitment and the
real operation receipt; a hash is not the data, an authorisation or proof of supply.

Every accepted evidence object still says `issueReadiness: unavailable` and
`effectAdmission: requires_current_service_admission`, with blockers
`actual_correction_service_required` and
`ledger_authority_retention_admission_required`. A populated rule catalogue or
configuration readiness cannot replace a reachable actual correction service,
current grants, immutable ledger evidence, real retention or outcome recovery.
The owning service must admit its effect separately after those implementations
exist; do not delete the blockers merely because preflight accepted.

## Versioned supported envelope

Policy `2026-11-08.v1` admits supply/issue dates in calendar 2026. Sources and
remaining interpretation limits are in the
[UK/Czech annex](../plans/2026-11-07-clients-finance/native-invoicing-uk-cz.md).
Manual issuer choice is valid; no owner-country API or automatic suggestion exists.
The separate foundation issuer registry remains unchanged and empty.

| Area | Admitted | Explicitly refused |
| --- | --- | --- |
| Issuer | GB private limited company or CZ s.r.o.; complete legal name, seat/address and explicit commercial contact; CZ IČO/register entry/responsibility reference; scheme-specific VAT number for a registered issuer | Other legal forms, incomplete commercial fields, unsupported registration/status, issuer overrides inconsistent with configuration |
| Transaction | Explicit domestic established B2B, ordinary completed goods/services, no earlier invoice/payment; Great Britain or Czech territory | Consumer/public procurement, NI/other territory, cross-border/unknown place of supply, advance, continuous, instalment, special regime |
| Tax | Nonregistered domestic without tax components; or ordinary exclusive standard VAT, one component named vat at 20% GB / 21% CZ | Numeric zero pretending to be nonregistration, reduced/zero/exempt/reverse-charge/out-of-scope, inclusive or multiple VAT components, conditional discounts |
| Currency | Non-VAT GBP/EUR/USD/CZK/JPY/KWD in either country; VAT GBP in GB and CZK in CZ | Unsupported precision/currency catalogue, foreign VAT without a proved implemented local-tax policy; supplying an FX record does not admit it |
| Dates | Separate completed supply, issue, tax point and explicit agreed due date/terms; UK 14-day tax-point rule and conservative 30-day issue cap; Czech 15-day cap; agreed terms through 60 days | Unknown statutory receipt/acceptance trigger, future rules version, earlier issue/payment, later deadline/exception, extended terms not in this policy |
| Electronic issue | Explicit recipient agreement and planned availability date equal to declared issue date | Treating an internal reservation/commit as completed legal availability; a failed email cannot create another invoice |
| Retention | GB company period end +6 years and VAT period end +6 years where applicable; CZ accounting period end +5 years and VAT period end +10 years; later explicit extension and independent hold | Automatic expiry/deletion approval, missing period evidence or claims that the rule implements storage/hold/export/backup |

Default currency never constrains actual document currency by country. Currency
precision comes from the existing arithmetic catalogue: JPY 0 decimals, KWD 3,
others 2. No conversion or mixed-currency total is invented. VAT FX is represented
but deliberately refused as `vat_fx_policy_unsupported` (with `local_tax_fx_missing`
also reported when absent); ordinary non-VAT foreign currency is supported. This narrowing concerns implemented
tax evidence, not the editable country default.

GB preserves the existing line-half-up calculation. Czech VAT requires an exact
cent-representable discounted base before applying tax; no staged tax-base
rounding. Sum of rounded line VAT must equal rounded tax on the single-rate
category. Half-up is an explicit bounded product interpretation, not a claim that
Czech law prescribes the only lawful tie method. A divergence preserves the draft
and returns a field failure. The existing generic preview/money source is unchanged. Native constants pin
finance-line-half-up-v1 and finance-currencies-v1 so a future generic upgrade
cannot silently change this policy; the integration typecheck must force an
explicit country-policy review.

Retention dates are minimum floors, never deletion eligibility. Holds, unpaid
claims, investigations, foreign storage, accessible original bytes, authenticity,
backup/export and longer statutory circumstances remain current service checks.
Deadline caps are conservative calendar-day admission bounds; no holiday extension
or future regime is asserted.

## Original-linked corrections

Correction input contains current context, the immutable original issue input,
originalDocument {id, revision, number, issueDate}, correctionCase/reason, eventDate,
issueDate, vatStatusUnchanged, refundOrOffsetDate, corrective accountingPeriodEnd/
vatPeriodEnd/retentionExtensionThrough/legalHold, complete priorCredits, requested
lines and numbering. Prior state contains every original line once, with cumulative
issued net/tax magnitudes including unallocated/refunded credits. Each requested
line contains lineId, positive netAmount and explicit quantity equal to the
original supply extent for this agreed-price-reduction policy. Result particulars
retain the original description and this extent. Original document numbers are
preserved exactly, without trimming or normalising the immutable reference. Returned cumulativeCredits are
new calculation evidence, not a database update.

Only agreed post-issue price reductions are supported. Full credits consume exact
remaining original components. Partials use the existing cumulative proportional
calculator only when original-rate tax on the reduction, cumulative corrected
base, and remaining original base agree with its components. Czech remaining
category tax must also reconcile. Any mismatch returns
`correction_rounding_unsupported`; a small unsupported partial can still be
changed into a supported full credit without losing the original request/draft.
Tax-only/zero-net, increases, wrong-tax, void, bad-debt and changed registrations
refuse. Credit/allocation reversal and refunds never replenish correction capacity.

GBP/CZK net 0.03/tax 0.01 refuses net 0.01 partial but accepts full gross 0.04.
CZK net 1.03/tax 0.22 accepts net 1.00/tax 0.21 then final net 0.03/tax 0.01.
Ordinary net 100 supports net 20 then net 80 full remainder; partial/remaining tax
is GB 4/16 or CZ 4.20/16.80. Non-VAT KWD partials retain all three decimal places.

UK recognition remains tied to actual refund/offset; the rule admits a note before
that event and uses a conservative 14-day period including the refund day when it
has occurred. Czech recognition requires actual reasonable efforts at recipient
availability, with a conservative 15-day event cap. The seven-calendar-year
post-supply limit is checked, but dates beyond the policy's 2026 version remain
unsupported until their own source refresh. The correction retention floor uses its own accounting/VAT periods and the
original minimum floor. An unknown UK refund/offset leaves the VAT-period clock
unset with taxRecognitionPeriodPending: true; it is not invented from the note
date. No VAT return or tax recognition is performed by preflight.

The correction result keeps the original issue evidence/context intact and records
the current correcting actor/receipt and a separate input commitment at the result
root. Do not overwrite original actor attribution. Both original and cumulative
credit state must be loaded from the immutable ledger and revalidated with revision,
complete coverage and component locks inside the idempotent credit transaction.
No snapshot input can prove capacity under concurrency by itself.

## Focused checks and execution record

The 25 authored test declarations (19 API, six schema) contain the supported and
refused boundary matrices. They were not run as package suites on Minis.

Owned cases:

- packages/schemas/src/__tests__/finance-native-rules.test.ts
- api/test/finance-native-rules.test.ts

The parent owns task/package/barrel registration. After registration, run these
through the scoped Turbo path on Maxis with DATABASE_URL exported, TZ=UTC and
bounded concurrency. Until that wiring exists, no new task name is claimed as
executable. Fixtures are pure and synthetic; no provider, customer, human identity
or legal registration is represented as live evidence.

Authored cases cover both countries and VAT statuses, six-currency non-VAT
admission, refused foreign VAT with/without FX, every excluded tax/supply/regime,
commercial/registration/provenance failures, tax-point/issue deadlines, agreed and
unknown due dates, electronic availability, retention/holds, Czech tax-base/group
rounding, exact accepted-calculation mismatch, strict schema/privacy boundaries,
full/partial credit capacity and final residuals, corrupt/missing prior components,
unsupported correction cases, current versus originating receipts and commitments, corrective retention periods
and pending UK VAT recognition.

Execution environment: Windows Minis, Node 24.17.0. Initial worktree/branch/HEAD
were clean and matched the assigned integration base. No ChatterBox tools were
available. The shell exec tool was denied; Node filesystem/execFile provided the
bounded source checks. Read-only TypeScript 5.9.3, Zod 3.25.76 and ESLint 10.2.0
came from the existing installation, with no dependency install or application
dist reuse. Source compilation/loader output stayed in memory.

Executed: owned-file ESLint (256 MiB heap), isolated strict/no-emit source typecheck
(512 MiB heap), direct exported issue/correction source-interface smoke and Git
whitespace/scope checks. The first 256 MiB typecheck exhausted its heap; the same
bounded check at 512 MiB completed with zero diagnostics. Final lint has zero
errors/warnings. Direct smoke observed accepted GB/CZ ordinary cases, six non-VAT
currencies, preserved unavailable issue state, refused foreign VAT/tiny partials,
exact full-credit recovery, Czech final tax residual and cross-team/tax refusals.
Every changed code file is below 500 raw lines.

Unexecuted: package/Turbo suites, workspace builds/typechecks, database/transaction
races, actual authority/current permission, rendering, storage/recovery, UI/browser,
provider and native jobs. The parent owns integrated Maxis verification and live
service/UI admission. No heavy Minis job, live issuance, payment, customer message,
production deploy, PR, merge or cleanup was performed. Central build progress,
release audit, evaluations, shared gates/barrels/native scope and other owners'
source remain untouched.

## Parent integration references

The direct country subpath and barrel are registered with the focused Turbo gate. The date validator is named FinanceNativeRuleDateSchema to avoid colliding with the independently owned ledger date contract. Rule context now carries operationId: the trusted writer’s prospective/committed native operation reference. It is not a grant or a serialized human-authority receipt. Canonical human admission receipts are opaque process-local objects and cannot truthfully be represented as a fabricated UUID. The writer must consume the original authority under its transaction and persist its actual effect/actor reference alongside this evidence.

## Country review corrections before publication

GB standard VAT requires explicit facts.ukTaxPointBasis commercial evidence: method invoice_within_14_days, dated validFrom/validThrough covering supply through issue, and a stable product evidenceReference. Null means unestablished. The elected_basic method is represented but explicitly refused by this bounded version with tax_point_basis_unsupported; the actual entered tax point is never changed. CZ and non-VAT facts carry null. A UUID proves no policy, human authority or delivery by itself; the native service must load and retain the accepted issuer policy evidence.

Czech correction vatPeriodEnd remains the corrective taxable-event period used for a conservative retention floor. It never proves the period of reasonable recipient-availability efforts. Every CZ VAT correction preflight keeps taxRecognitionPeriodPending true until a separately supported recorded-evidence continuation establishes the actual trigger and extends retention as needed. A planned date, issuer download, arbitrary extra field or event date cannot settle it. UK actual refund/offset behavior remains separate. The rule performs no tax return or recognition effect.

These fixes address independent review R01/R03 in an unpublished candidate. Focused schema/API tests must be rerun on Maxis; issuer-policy resolution, original legal evidence, responsibility records, typed rendering and actual customer-availability integration still block native issuance.
