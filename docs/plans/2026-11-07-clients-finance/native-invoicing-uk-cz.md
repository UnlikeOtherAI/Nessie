# First native-invoicing contract: UK and Czech Republic

Research date and source access date: **8 November 2026**. Nessie source base:
`608640bd52d970a72eee26ec3f23987dd696b4c2`. This annex informs W05, W07b and
W07e. It supplies source evidence and the bounded executable rules described below.
It does not establish a taxpayer's liability or certify universal invoice
compliance. The foundation effect registry remains empty; the separate native
rules catalogue never enables issuance.

## Decisions and first admission envelope

The user chose the UK and Czech Republic first and asked for an editable initial
suggestion from the organisation owner's country. Use ISO country codes **GB**
and **CZ** in configuration. A person's country is a convenience suggestion,
not evidence of the issuer's establishment, VAT registration, place of supply or
governing invoice rules. Require explicit commercial issuer configuration before
issue. Later owner, membership, profile or billing changes must never rewrite
that configuration or issued evidence.

GBP for GB and CZK for CZ are proposed editable defaults. **No GBP/CZK-only invoice
currency restriction was authorised.** Keep invoice currency independent of issuer
country, recipient country, VAT display currency and accounting/reporting currency.
The existing arithmetic catalogue includes GBP, EUR, USD, CZK, JPY and KWD. The
implementation must establish representability, rounding and local VAT evidence
for each claimed country/currency pair; this annex does not activate those pairs
merely because their arithmetic schemas exist.

Recommended first native writer scope, distinct from the broader legal research
below:

- One explicitly configured legal creditor in the selected team and one native
  writer ledger. Start with ordinary UK private limited companies and Czech
  s.r.o. businesses; sole traders and other legal forms need their own admitted
  configuration/retention variants. The legal-form narrowing is this annex's
  implementation recommendation, not an additional user decision.
- Domestic business-to-business supplies by an issuer established in the same
  country as the business recipient, with the domestic place of supply established
  explicitly. A same-country address alone cannot establish VAT treatment.
- Ordinary completed goods/services, no earlier payment, advance invoice,
  continuous/periodic supply, instalment tax document or special tax point.
  Each invoice has one supported supply/tax-point basis. Issuing on completion is
  the simplest first path; later issue dates require the actual date rules below.
- Either an explicitly non-VAT-registered issuer making ordinary domestic supplies,
  or an ordinary VAT-registered issuer charging standard-rate VAT: UK 20%, CZ 21%.
  Preserve the rate's effective date and accepted classification. Reduced,
  zero-rated, exempt and reverse-charge cases are researched but stay unavailable
  until their own rules and evidence are implemented.
- Full-detail invoice output; no simplified-invoice shortcut, even below a legal
  threshold. Use bank-transfer terms without execution of a payment. Keep issue,
  rendering, making the document available, actual delivery, payment and allocation
  separate.
- A reachable, country-valid corrective-document path must ship before native
  issue is enabled. Credit-only reductions are the planned Nessie lifecycle.
  Full and partial reductions need country-specific tax proofs; a generic credit
  total or a refund alone does not prove legal correction. Increases, tax errors
  and unsupported correction circumstances must be classified explicitly rather
  than disguised as negative credits or edits to an issued invoice.

Consumer invoices, public procurement, cross-border supplies (including UK
territorial/NI goods complications), non-established suppliers, VAT groups,
self-billing, margin/flat-rate/cash-accounting and other special regimes,
construction reverse charge, vouchers, bad-debt relief, insolvency and tax-return
filing are outside the first envelope. Currency is not a cross-border test.
Unsupported cases retain their draft/evidence and explain which prerequisite is
missing; they must not silently become standard-rate domestic sales.

The existing Finance document detail is the owning surface, reached from Finance
and the client's Finance section. It must expose the accepted issuer, tax basis,
dates, preview, issue receipt and correction doorway through the same components.
Issuer setup belongs to the selected team's Finance configuration and is reached
in context when issue is blocked. These are planned doorways, not claims that
their live implementation exists.

## Evidence status and how to read the rules

“Requirement” below means the cited statute or official guidance states it.
“Product decision” means a proposed Nessie policy within the initial envelope.
“Gap” means a source, interpretation, configuration or implementation proof remains
open. Completing fields is not proof that an actual supply occurred or that the
chosen tax treatment is correct.

Read alongside the [architecture](architecture.md),
[implementation sequence](implementation.md), MONEY-007–010/012/013/015–017 in
[evaluations](evaluations.md), and the
[issuer/capability standard](../../standards/finance-capabilities.md).
The existing receipt exporters described in the country inventory establish
accounting-export formats only. They do not establish outgoing issuance rules,
legal party identity, tax classification or native writer readiness.

### Official sources

All URLs below were accessed on **2026-11-08**. Section references identify the
part used. Statutes take precedence over introductory guidance. Recheck effective
versions before a writer release; do not treat this access date as indefinite
legal freshness.

| ID | Official source and relevant scope |
| --- | --- |
| UK-1 | [GOV.UK: invoice contents](https://www.gov.uk/invoicing-and-taking-payment-from-customers/invoices-what-they-must-include): ordinary, sole-trader and limited-company invoices |
| UK-2 | [VAT Regulations 1995, regulation 14](https://www.legislation.gov.uk/uksi/1995/2518/regulation/14): full VAT invoice particulars, separated tax categories and special wording; [official XML](https://www.legislation.gov.uk/uksi/1995/2518/regulation/14/data.xml) read successfully when the web reader rejected XHTML |
| UK-3 | [HMRC VAT Notice 700](https://www.gov.uk/guidance/vat-guide-notice-700), updated 25 June 2026: §§16.2–16.5, 17.5 and 18.2 |
| UK-4 | [HMRC VATTOS5235](https://www.gov.uk/hmrc-internal-manuals/vat-time-of-supply/vattos5235): distinction between the 14-day tax-point rule and 30-day invoicing obligation |
| UK-5 | [HMRC foreign-currency VAT guidance](https://www.gov.uk/guidance/foreign-currency-transactions-vat-and-tour-operators): sterling summaries, accepted FX methods and advance invoices |
| UK-6 | [HMRC VATREC12010](https://www.gov.uk/hmrc-internal-manuals/vat-trader-records/vatrec12010) and [VATREC12030](https://www.gov.uk/hmrc-internal-manuals/vat-trader-records/vatrec12030): invoice-trader concession and nearest-penny tie rule |
| UK-7 | [VAT Regulations, regulation 15C](https://www.legislation.gov.uk/uksi/1995/2518/regulation/15C), including its [official XML](https://www.legislation.gov.uk/uksi/1995/2518/regulation/15C/data.xml); [Revenue and Customs Brief 6 (2019)](https://www.gov.uk/government/publications/revenue-and-customs-brief-6-2019-changes-in-accounting-for-vat-after-prices-are-altered/revenue-and-customs-brief-6-2019-changes-in-accounting-for-vat-after-prices-are-altered): price changes, notes and timing |
| UK-8 | [HMRC VAT Notice 700/21](https://www.gov.uk/guidance/record-keeping-for-vat-notice-70021), §§2.4, 3.1 and 4: records, invoice duty and retention |
| UK-9 | [HMRC VAT Notice 700/63](https://www.gov.uk/guidance/electronic-invoicing-notice-70063), §§3–6: electronic issue, recipient agreement, integrity, storage and access |
| UK-10 | [GOV.UK: late commercial payments](https://www.gov.uk/late-commercial-payments-interest-debt-recovery): agreed terms and default late-payment trigger |
| UK-11 | [GOV.UK: VAT rates](https://www.gov.uk/vat-rates) and [charging VAT](https://www.gov.uk/charge-reclaim-record-vat/charging-vat): rate categories and calculation |
| UK-12 | [GOV.UK: limited-company stationery](https://www.gov.uk/running-a-limited-company/signs-stationery-and-promotional-material): distinction between invoice and business-letter requirements |
| UK-13 | [GOV.UK: company/accounting records](https://www.gov.uk/running-a-limited-company/company-and-accounting-records) and [self-employed retention](https://www.gov.uk/self-employed-records/how-long-to-keep-your-records): different retention clocks and extensions |
| UK-14 | [HMRC/DBT e-invoicing roadmap](https://www.gov.uk/government/publications/e-invoicing-implementation-roadmap/roadmap-for-e-invoicing-implementation), published 28 October 2026; [e-invoicing requirements policy paper](https://www.gov.uk/government/publications/vat-electronic-invoicing/e-invoicing-requirements): announced 2029 regime and enabling legislation |
| CZ-1 | [Act 235/2004 Sb., VAT, consolidation effective 1 January 2026](https://e-sbirka.gov.cz/sb/2004/235/2026-01-01): §§4(8), 21, 26–29, 34–37, 42, 45, 47 |
| CZ-2 | [Civil Code 89/2012 Sb., consolidation effective 1 January 2026](https://e-sbirka.gov.cz/sb/2012/89/2026-01-01): §435 business documents; §§1963–1964 B2B payment terms |
| CZ-3 | [Accounting Act 563/1991 Sb., consolidation effective 1 January 2026](https://e-sbirka.gov.cz/sb/1991/563/2026-01-01): §§11, 31–33a accounting evidence, retention and responsibility records |
| CZ-4 | [Financial Administration: VAT calculation and rounding from 1 October 2019](https://financnisprava.gov.cz/cs/financni-sprava/novinky/novinky-2019/vypocet-dph-a-zaokrouhlovani-od-1-10-2019): calculation and nearest-crown payment rounding; its historical 15%/10% rates are superseded |
| CZ-5 | [Financial Administration: 2025 VAT amendment information](https://financnisprava.gov.cz/assets/cs/prilohy/d-seznam-dani/82973_Souhrnna-informace-k-novele-DPH-2025.pdf): correction changes, transitional context and post-registration example |
| CZ-7 | [Tax Procedure Code 280/2009 Sb., §146(3)](https://e-sbirka.gov.cz/sb/2009/280/2026-01-01#par_146-odst_3): rate calculations and currency conversion use two decimal places without successive rounding; consolidation effective 1 January 2026 |
| CZ-6 | [Financial Administration: VAT information, 2026](https://financnisprava.gov.cz/assets/cs/prilohy/fs-financni-sprava-cr/EtR_Dan_z_pridane_hodnoty_2026.pdf): 21%/12% rates and ten-year VAT records |
| EU-1 | [European Commission: eInvoicing in Czech Republic](https://ec.europa.eu/digital-building-blocks/sites/spaces/DIGITAL/pages/467108881/eInvoicing+in+Czech+Republic), updated 19 October 2026: current mandate status and public-sector acceptance |
| EU-2 | [Commission ViDA implementation programme announcement](https://taxation-customs.ec.europa.eu/news/vat-digital-age-2026-work-programme-available-2026-05-22_en), 22 May 2026; [ViDA legal-act links and timeline](https://taxation-customs.ec.europa.eu/taxation/vat/vat-digital-age-vida_en): adopted EU transition |

The ordinary e-Sbírka pages returned an application shell to the web reader.
The clauses above were then read from its public, read-only JSON source, not
inferred from a third-party checklist. Reproducible endpoint:
`https://e-sbirka.gov.cz/sbr-externi/dokumenty-sbirky/{encoded-stale-url}`,
with a leading slash inside the URL-encoded identifier, for example
[VAT metadata](https://e-sbirka.gov.cz/sbr-externi/dokumenty-sbirky/%2Fsb%2F2004%2F235).
Append `/fragmenty?cisloStranky=0` (zero-based pages) for XHTML text fragments
and their stable paragraph URLs. VAT pages 0–2, accounting page 0 and civil-code
pages 1/6 supplied the scoped clauses. Metadata identified these as current
consolidations; the VAT and civil-code versions end on 31 December 2026.
No tax filing, authenticated taxpayer service or live Nessie/UOA API was used.

## UK domestic business invoices

| Topic | Established requirement and first product treatment |
| --- | --- |
| Parties, ordinary invoice | UK-1 requires a unique identifier, issuer name/address/contact information, customer company name/address, identifiable supply, supply date, invoice date, charges, applicable VAT and total owed. Store accepted commercial parties, not the owner/operator's UOA profile. |
| Legal form | A Ltd invoice uses the full incorporated company name. Sole traders also identify their own name and any business name, with a legal-service address where a business name is used (UK-1). UK-12 specifically distinguishes invoices from business letters/order forms/websites: do not label Companies House number, registered office and registration jurisdiction universally mandatory invoice fields on that basis. Product configuration may retain and render genuine company-registration particulars. |
| VAT registration | Only a VAT-registered business issues a VAT invoice (UK-8 §3.1). A nonregistered issuer does not charge VAT or present its supplies as “0% VAT”. A registered issuer's full invoice additionally identifies its VAT-registered name/address and VAT number, with customer name/address, quantity or service extent, unit price, net amounts and applicable VAT information (UK-2). Customer VAT number is not a universal ordinary domestic full-invoice requirement; do not require it merely because it is needed in other regimes. |
| Numbering | VAT documents require a unique sequential number in one or more series (UK-2). Ordinary invoices require a unique number (UK-1). Product decision: immutable issuer/series namespace, atomic allocation, explained gaps, no reuse after issue/render/delivery failures, separate uniquely identified corrections. No law-derived requirement for a particular prefix or annual reset was established. |
| Dates | Preserve supply/completion date, issue date and actual tax point separately. A VAT invoice normally issues within 30 days of the tax point (UK-8). The 14-day rule can move the tax point to the invoice date when a VAT invoice issues within 14 days after the basic tax point; it is not the invoice deadline (UK-4). Earlier payment/invoice and continuous supplies require other rules and are outside the first envelope. |
| Due date | Due date/payment terms are commercial data, separate from the VAT particulars. UK-10 describes the ordinary default late-payment trigger as 30 days after receipt of invoice or later supply, and business terms usually up to 60 days; longer agreements must be fair. Do not manufacture an “invoice date + 30” legal due date when receipt/supply/terms are unknown. Store explicit agreed terms or an unresolved statutory-trigger basis. |
| Tax categories | Current standard/reduced/zero rates are 20%/5%/0%; exempt is a different category (UK-11). UK-2(4) distinguishes exempt, zero-rated and other supplies with separate values. Reverse-charge invoices require the “reverse charge” reference (UK-2(1)(o)) and the applicable regime's further rules. First admission covers standard-rate sales only; selecting a bare numeric zero cannot admit exemption or reverse charge. |
| Currency/FX | Invoice amounts may be in any currency. Where UK VAT is due, UK-5 requires sterling net value and VAT at each rate; individual lines need not each be converted. Preserve invoice-currency totals plus GBP tax summaries. Accepted standard FX methods include UK market selling rate at supply time or HMRC period rates; other methods need HMRC approval and forward rates are excluded. Freeze method, effective date, rate/unit direction, source and exact values. Advance invoices have a distinct sterling basis and are excluded initially. |
| Rounding | UK-3 §17.5 permits consistent line VAT rounded down to 0.1p or to nearest 1p/0.5p; its invoice-total rounding-down concession is conditional. UK-6 explains the distinction and nearest-penny ties: less than 0.5p down, 0.5p or above up. Product candidate: nearest-penny half-up per line for supported ordinary GBP invoice traders, with no further total-down step. Do not call this the only lawful method or apply it automatically to foreign-currency tax/GBP conversions. |

For electronic VAT invoices, the issue date is the transmission date or the date
the document is made available to the customer (UK-9 §3.2). A reserved number or
committed internal record before that event is not evidence of completed legal
electronic issuance. Keep the actual availability/transmission event in recovery
receipts; a later failed email must not cause another invoice to issue.

The full-detail VAT render must show the issue-time legal issuer, customer,
document number, issue and tax-point dates, line descriptions, extent/quantity,
unit price, net amount, rate, discount information where applicable, net total,
VAT total in sterling and gross amount due. Include per-rate summaries when
multiple categories are later admitted. A billing contact, payer and service
location remain separate from the legal debtor. [UK-1, UK-2, UK-5]

### UK corrections and evidence

For ordinary B2B price changes, regulation 15C requires a separately identified,
dated credit/debit note with supplier name/address/VAT number, customer
name/address, original invoice number/date, supply description, net change,
rate and sterling VAT change. The regulation has exceptions; the initial
full-invoice B2B envelope must not import consumer exceptions. [UK-7]

The ordinary price-increase clock starts at agreement; issue a debit note within
14 days. For a decrease, the clock starts on refund, including an offset against
an existing liability; a credit note may precede that event but must be provided
within 14 days after it. Therefore issuing a credit is not automatically the
event authorising a VAT-account decrease. Preserve the commercial reason,
agreement/refund/offset dates and the tax-accounting event independently.
Corrections to a wrong original tax treatment are not automatically the same
case as a later price change. [UK-7]

Product consequences:

- Freeze the original invoice and original rate/GBP VAT evidence. A later rate,
  issuer configuration or FX feed change must not recalculate its history.
- Link each correction to affected lines and tax components, retain cumulative
  limits, and keep credit issuance, allocation and refund independent.
- Never claim the current generic proportional-credit policy implements UK
  correction tax law. Establish a country calculation/rounding oracle and
  treatment of full residuals before enabling partial VAT credits.
- A debit obligation cannot be satisfied by silently deleting/reissuing an invoice.
  An unsupported increase or tax-error correction needs an explicit supported
  route/accountant handoff with preserved evidence and deadline information;
  it must not be reported as completed by Nessie.

VAT records generally remain for at least six years (UK-8). A Ltd's company-tax
records have a different explicit clock: six years after the end of the last
company financial year concerned, with specified longer-retention circumstances.
Self-employed records generally run five years after the relevant 31 January
filing deadline (UK-13). Product retention must compute the latest applicable
date, with dispute/investigation/legal holds; it must not erase all documents
six years after invoice creation.

Electronic invoices currently need recipient agreement, the same required
particulars, and reliable origin, integrity and legibility. A reliable
invoice-to-supply audit trail is an accepted route; a qualified signature is
not a universal requirement. Retain the actual issued bytes, structured
calculation, versions, origin/control evidence, retrieval/backup capability
and secure transmission records, rather than regenerating the historic PDF
from mutable profiles. Preserve an accessible human-readable view and tax
authority access. MTD record/return obligations are separate; PDF generation
does not establish an MTD accounting integration. [UK-8, UK-9]

## Czech domestic business invoices

| Topic | Established requirement and first product treatment |
| --- | --- |
| All business documents | Civil Code §435 requires business name/name and seat, the applicable register/evidence entry (commercial-register section and file where relevant), and an assigned identifier such as IČO. This applies independently of VAT registration (CZ-2). Keep IČO, register reference and DIČ separately typed. A DIČ alone is not proof of VAT-payer status. |
| Nonregistered issuer | Use an ordinary commercial invoice without charging VAT or representing the supply as zero-rated VAT. Product copy may state “Neplátce DPH”; §435 does not itself prescribe that sentence. Where the issuer is an accounting entity, the accounting-document requirements below also apply. An “identifikovaná osoba”, VAT group or changed registration status needs its own admitted treatment; a boolean VAT flag is insufficient. |
| Full VAT invoice | VAT Act §29 requires supplier and recipient commercial identification (business name/name, relevant addition and seat), allocated DIČs, document reference, extent/subject, issue date, differing supply/payment tax date, unit price before tax and separately applicable discount, tax base, rate and VAT in Czech currency. Missing recipient DIČ is permitted where none was allocated; do not invent it or infer a consumer from its absence (CZ-1). |
| Accounting document | Accounting Act §11 requires document identification, transaction content/participants, amount or price/quantity, preparation time, distinct transaction time and responsibility/signature records. These may be linked records with an unambiguous identifier; a handwritten signature printed on every invoice is not the sole supported evidence mechanism. This layer concerns accounting entities and is not a universal VAT-invoice stamp requirement (CZ-3). |
| Numbering | §29 requires an evidenční číslo. Do not present a particular prefix, annual reset or the UK's exact series wording as a Czech statutory rule. Product decision: use the same atomic, unique issuer-series mechanism with explained gaps and immutable references; preserve the displayed reference exactly in corrections and exports. |
| Issue/tax dates | Ordinary domestic VAT invoices issue within 15 days after the duty to declare tax/supply arises, with reasonable efforts to place them at the recipient's disposal within the deadline (§28(8),(11)). Goods generally use delivery; ordinary services use the earlier service provision or VAT-invoice issue (§21). Earlier payments and special supplies change the rule. Separate date of issue, DUZP, payment-tax event and due date. A draft must never accidentally create a tax invoice. |
| Due date | §29 does not make splatnost a VAT-invoice particular. Civil Code §1963 provides ordinary 30-day triggers based on invoice receipt, supply or contractual acceptance/verification, and conditions for express terms over 60 days; §1964 addresses grossly disadvantageous terms (CZ-2). Keep the agreed date/basis. Unknown receipt or acceptance dates must not become an invented legal due date. |
| Tax categories | Current rates are 21% and 12% (§47; CZ-6). Exempt supplies require a statutory/EU reference or another clear exemption indication. Reverse-charge treatment uses “daň odvede zákazník”; rate/VAT may be omitted where the customer owes the tax. Self-billing has “vystaveno zákazníkem” (§29). These are separate typed cases, not a choice of numeric 0. First admission excludes them pending case-specific support. |
| Currency/FX | The invoice may carry foreign-currency commercial amounts, but VAT is stated in CZK (§29(1)(l)). §4(8) uses the eligible CNB/ECB rate applicable to the person at the duty-to-declare date, with an additional CNB other-currency route where the principal rates are not published; ECB non-euro conversions use the currencies' euro legs. An accounting-policy fixed-rate choice needs explicit applicability proof. Retain date, method, rate denomination/units, source and CZK VAT result; an arbitrary card/forecast FX rate is insufficient. |
| Calculation/rounding | §37 gives tax-exclusive base × rate or tax-inclusive amount minus amount ÷ 1.21/1.12. CZ-4 explains nearest-whole-crown payment rounding, including its treatment for noncash payments, without changing the VAT base for that qualifying rounding difference; larger rounding is not the same concession. Do not round every tax amount to whole crowns or use historical rounded VAT coefficients. The cited law does not itself establish Nessie's per-line half-up/discount order as a universally valid Czech rule. |

### Implemented Czech rounding envelope

The executable policy is `2026-11-08.v1`, effective for the admitted supply and
issue dates **2026-01-01 through 2026-12-31**. The official e-Sbírka metadata
re-read on 8 November identifies the VAT consolidation with that exact validity
interval. The Tax Procedure Code consolidation is also effective 1 January 2026.
The source catalogue in `finance-native-rules.ts` pins URLs, relevant sections,
source versions and access date; accepted evidence records that policy and its
source IDs. Refresh the rules before admitting later dates.

VAT Act §37(a) supplies the tax-exclusive base-times-rate calculation; §45(1)(h–j)
requires differences between corrected and original base, tax and consideration.
Tax Procedure Code §146(3) supplies two-decimal calculation and forbids successive
rounding. It does not mandate Nessie's per-line rounding, percentage-discount
order, or the generic proportional-credit algorithm. The Financial
Administration's 14 October 2019 explanation supports noncash fractional CZK and
distinguishes nearest-crown payment adjustment from tax. These sources resolve
the relevant boundaries, rather than proving every generic preview lawful.
[CZ-1, CZ-4, CZ-7]

The implemented, deliberately bounded intersection is:

1. Ordinary tax-exclusive CZK, one 21% VAT component per line, no header/payment
   residual, tax-inclusive division or FX. Exact quantity × unit price × agreed
   unconditional percentage discount must already produce a cent-representable
   net base. Otherwise preflight refuses `tax_base_rounding_unsupported`, retaining
   the entered draft. It does not round a preliminary tax base and tax it again.
2. Apply the versioned nearest-cent half-up product policy once to tax on each
   accepted base. Sum accepted lines and require agreement with tax on the whole
   single-rate base. A disagreement refuses `tax_group_rounding_unsupported`;
   no residual is hidden or reassigned. Half-up is the declared bounded product
   interpretation, not a claimed statutory exclusive tie rule. CZK 0.50 × 21%
   accepts tax 0.11; three separate 0.03 lines have preview tax 0.03 but grouped
   tax 0.02, so that draft remains unissuable under this policy.
3. Preserve the existing generic preview calculation unchanged. This tranche
   adds admission checks; it does not replace preview arithmetic or silently
   convert a rejected calculation into a different invoice.

Foreign VAT/local-display FX, inclusive prices, multi-category VAT, staged base
rounding and nonconcordant lines remain unsupported. Non-VAT foreign-currency
invoices are a distinct admitted case, across GBP/EUR/USD/CZK/JPY/KWD at their
catalogue precision; currency never establishes place of supply.

### Implemented partial-credit proof boundary

The initial operations contract's cumulative proportional calculation remains
unchanged. Native VAT credits admit only its intersection with original-rate
calculation of the reduction and the tax on the remaining original base. Each
prior cumulative state must satisfy its original component policy and the same
country concordance checks. A new partial must agree in all three views:
proportional cumulative tax, tax on this reduction, and original tax minus tax on
the remaining base. Czech corrections additionally reconcile the remaining
single-rate document category. Those checks implement the original rate and
base/tax differences without asserting that conservation alone proves legality.
[CZ-1 §§37,42(7),45; UK-3 §§17.5,18.2.5; UK-7]

A full reduction consumes the exact remaining accepted components after checking
prior state; it never recalculates history using current configuration, rate or
FX. For CZK net 1.03/tax 0.22, a net 1.00 credit accepts tax 0.21; the final net
0.03 credit accepts the remaining tax 0.01. A net 0.03/tax 0.01 original in either
country refuses a net 0.01 partial: generic tax conservation is insufficient to
justify that residual sequence. The full net 0.03/tax 0.01 credit remains
supported. Non-VAT partials need no VAT apportionment and retain exact currency
precision. These are explicit supported/refused branches, not a research-only
placeholder or a claim that every lawful partial-credit variant is implemented.

Each credit carries its own numbering-policy reference, original document number
and issue date, original line references, supply description, explicit original
quantity/extent, reason, event date and exact positive reduction magnitudes. The
renderer must display a reduction. Increases, void/replacement, wrong-tax,
bad-debt, legacy/transitional supplies and registration changes refuse. Credit
issuance, allocation, refund and VAT recognition remain separate; none consumes
or replenishes capacity through a side effect of these pure rules.

### Czech corrections, retention and electronic evidence

An opravný daňový doklad under §45 identifies both parties and their relevant
DIČs, original and corrective document references, correction reason, differences
in base, VAT and total consideration, and the correction tax date under §42(3).
A reduction is rendered as a reduction even if Nessie stores a positive credit
magnitude. It is never an ordinary negative invoice with no original reference.
For ordinary post-supply changes §42 requires issue and reasonable efforts to
place the correction at the recipient's disposal within 15 days of the relevant
event. The tax-reporting period for a decrease depends on those efforts; merely
saving the correction is insufficient. [CZ-1 §§42,45]

Use the original tax rate and, for the first single-original correction case,
original applicable FX. The multi-original annual-rate alternative is outside
the first envelope. Current §42 includes a seven-calendar-year ordinary
post-supply correction window, with exceptions and different rules for advances.
CZ-5 explains the 2025 changes; legacy supplies require transitional analysis.
Do not hardcode the older general three-year limit or imply all corrections have
seven years. Wrong-tax corrections, increases, bad debts and registration changes
need their own rules, not a generic credit allocation. [CZ-1 §42, CZ-5]

VAT documents remain ten years from the end of the tax period in which the
supply occurred. Origin, integrity and readability must last throughout.
Electronic storage also retains the supporting authenticity/integrity data and
must support prompt authority access/download/use. Storage abroad brings
notification and continuous-remote-access conditions; existing hosting geography
does not discharge the issuer's notification duty. Czech translations may be
required on request. [CZ-1 §§34–35a]

Accounting documents generally remain five years from the end of the relevant
accounting period, with ten years for financial statements/annual reports.
Unpaid claims, unfulfilled liabilities, warranty/complaint proceedings and other
legal uses can extend retention. Retain until the latest applicable date;
non-VAT does not mean “no retention”. A sole trader's tax-evidence regime needs a
separate admitted retention policy and remains outside this first legal-form
scope. [CZ-3 §§31–32]

Electronic tax documents need recipient agreement under §26. §34 permits reliable
business controls linking invoice and supply; qualified signatures/seals or EDI
are possible mechanisms, not a universal invoice-signing requirement.
Accounting responsibility evidence remains a separate layer. Keep the original
render, accepted structured data, source and actor references, history, document
availability/delivery evidence and controls through export, backup, team archive
and legal hold. Document hash alone does not establish the underlying supply.
[CZ-1, CZ-3]

## Current electronic invoicing and announced transitions

| Jurisdiction | Position established on 2026-11-08 | Consequence |
| --- | --- | --- |
| UK | Current electronic VAT invoices can use PDF or structured data with recipient agreement and required controls (UK-9). The 28 October 2026 roadmap announces mandatory VAT e-invoicing from **1 April 2029**, with Peppol as core interoperability framework. Detailed standards, exemptions and obligations are still to be published; the policy paper describes Finance Bill enabling provisions (UK-14). | Do not call a PDF a future structured e-invoice or say final 2029 technical compliance is already known. Version the renderer/transport contract; schedule a release-time source recheck, not an automatic legal assertion. Digital reporting is a separate consultation. |
| Czech Republic | The Commission country sheet updated 19 October 2026 reports no current general B2B/B2C issuing mandate. Public authorities' EN 16931 acceptance is distinct from a universal supplier issuing duty (EU-1). | Ordinary domestic PDF support is not EN 16931/ISDOC/Peppol certification. Public procurement stays outside the first writer envelope. |
| EU/ViDA | Adopted in March 2025; the 2026 programme identifies cross-border B2B digital reporting based on mandatory e-invoicing from **1 July 2030**, and alignment of existing domestic real-time reporting systems by **1 January 2035**. Member states can introduce domestic mandates under specified conditions (EU-2). | Do not turn the EU cross-border date into an already-enacted Czech domestic B2B commencement date. Monitor Czech implementing law and effective EU changes before adding those cases. |

No separate universal Czech domestic B2B commencement date was established by
this bounded official-source research. This is not proof that no future national
proposal can exist. Recheck the official Czech and EU position before release.

## Owner-country source contract: what UOA actually exposes

Connected read-only inspection used
[UnlikeOtherAuthenticator at 2694c8088a18525f68589d5516074020856d1db9](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/tree/2694c8088a18525f68589d5516074020856d1db9).
This is source evidence only; no live account, deployment, permission or response
was exercised.

| Inspected source | Finding |
| --- | --- |
| [Prisma models](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/blob/2694c8088a18525f68589d5516074020856d1db9/API/prisma/schema.prisma) | `Organisation.ownerId` is the canonical owner reference and is nullable in storage. `User` has no typed country/residence/nationality field. `UserSetting` is generic namespace/key/JSON storage, not a canonical country schema. |
| [Organisation record projection](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/blob/2694c8088a18525f68589d5516074020856d1db9/API/src/services/organisation.service.base.ts) and [ownership transfer](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/blob/2694c8088a18525f68589d5516074020856d1db9/API/src/services/organisation.service.ownership.ts) | The record contains `ownerId`; transfer rechecks that pointer and active owner standing. Source defines a single canonical owner, not a rule for choosing the first row with an owner-like role. |
| [Organisation roster](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/blob/2694c8088a18525f68589d5516074020856d1db9/API/src/services/organisation.service.roster.ts) | It returns current subject/role/status and permitted identity fields, with pagination. It does not return country. Roster access or email permission does not imply a right to read a private owner country. |
| [GET /org/me](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/blob/2694c8088a18525f68589d5516074020856d1db9/API/src/routes/org/me.ts) and [context projection](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/blob/2694c8088a18525f68589d5516074020856d1db9/API/src/services/org-context.service.ts) | `self_identity` contains subject, display name, email and avatar; org context contains scope/roles/teams. Neither defines owner country. The signed-in actor's self identity is not automatically the owner. |
| [Settings contract](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/blob/2694c8088a18525f68589d5516074020856d1db9/Docs/Auth/user-settings.md) and [route schema](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/blob/2694c8088a18525f68589d5516074020856d1db9/API/src/routes/root/schema.settings.ts) | `/settings/me` is scoped to the token subject and accepts uninterpreted JSON. No canonical owner-country key or permitted cross-user country lookup was established. Do not invent `global.country`, read another owner's settings using the current actor, or borrow that owner's credential. |
| [Billing invoice profile](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/blob/2694c8088a18525f68589d5516074020856d1db9/API/src/services/billing-invoice-profile.service.ts) and [billing-region suggestion](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/blob/2694c8088a18525f68589d5516074020856d1db9/API/src/services/billing-organisation-region.service.ts) | An organisation billing address has `country`; region suggestion derives from it and may default to US when absent. This is an organisation's UOA billing-recipient profile, not the human owner's country or Nessie's sales issuer jurisdiction. Its once-only region/currency contract must not be reused as editable Finance setup. |

At the Nessie base, [self-profile reader](../../../packages/runtime/src/uoa-self-profile.ts),
[org/me reader](../../../packages/runtime/src/uoa-org-me.ts),
[organisation member reader](../../../packages/team-admin/src/uoa-org-members.ts)
and [roster schema](../../../packages/schemas/src/uoa-roster.ts) likewise establish
no owner-country field. Their existing live actor/scope boundaries must be
preserved.

**Decision:** automatic owner-country suggestion has an upstream source-contract
gap. A nullable canonical country meaning, collection/normalisation rules,
permitted disclosure to the current actor and an owner-resolution projection
must first be established by UOA. The preferred future read returns only the
permitted country suggestion and a completeness/status verdict for the exact
organisation; it does not export a directory to Nessie. No endpoint name or
deployed support is claimed here. Explicit manual issuer configuration can
proceed without this optional suggestion.

### Suggestion and permission behavior to implement

1. Read only for an authorised issuer-configuration actor in the selected team,
   using existing current membership and Finance/team administration policy.
   Nessie owner/admin management parity still applies; being an organisation
   owner does not grant another team's financial data or override a UOA privacy
   refusal. Country-read permission and issuer-write permission are independent.
2. When UOA can authoritatively resolve one eligible owner and disclose a valid
   GB/CZ country, show it as an editable, uncommitted suggestion. The person may
   change it before saving. Unsupported country, missing owner/country,
   incomplete pagination, denied disclosure, source outage or malformed data
   leaves no automatic selection and offers explicit manual choice.
3. UOA currently has a singular canonical owner pointer. If a future supported
   contract permits several owners, accept a suggestion only when the source
   proves a complete eligible owner set and all disclosed required countries
   agree. Conflicts, a missing/unreadable country or ambiguous canonical owner
   require manual choice, even when the first returned owner has GB/CZ.
   Do not choose the earliest owner, current actor, majority, IP/locale,
   telephone prefix, billing country or a cached membership copy.
4. Save only the accepted product-specific issuer country/currency and versioned
   commercial configuration. Audit the acting stable subject and configuration
   revision; do not persist owners' country values, profile snapshots or a
   membership/hierarchy replica to justify the suggestion.
5. Once configured, do not reapply suggestions at startup or on ownership/profile
   changes. An authorised explicit edit creates a new configuration version and
   rechecks ruleset compatibility. Existing issued documents retain their
   original issuer/economic authority and evidence. A changed legal creditor
   needs a deliberate new issuer/continuity decision.
6. In unbound local mode, no UOA owner suggestion exists. Require manual country
   choice under existing local permissions; do not invent a local UOA directory.

Suggested typed boundary, to be designed into existing contracts rather than
claimed as implemented:

- An ephemeral country-suggestion discriminated union: `suggested` with GB/CZ,
  or `missing | unsupported | conflicting | denied | unavailable`, exact
  organisation/team context and observation time. Do not return private
  owner counts/identities or a stored “permission granted” flag.
- Versioned, server-trusted rulesets keyed by country, legal form, VAT status,
  supported transaction case and currency/calculation policy. Schema readiness
  remains separate from current effect permission and legal classification.
- Typed registration schemes, VAT status/effective periods, seat/registration
  particulars, commercial contact details and required-field validators.
  Free-text `scheme/value` entries alone do not prove required registration.

## Configuration and calculation implications

[finance-issuer.ts](../../../packages/schemas/src/finance-issuer.ts) currently
permits draft omissions, structural country/currency codes, generic registration
arrays and versioned policy references. Its readiness check largely establishes
presence and registry equality. It does not validate a country's legal form,
active tax registration, required address components, tax-point basis or
transaction treatment. The country implementations must add those validations
without making human identity or the UOA organisation hierarchy a Finance model.

[finance-money.ts](../../../packages/schemas/src/finance-money.ts) explicitly
describes arithmetic support only. Its `none | exclusive | inclusive` tax shape
does not distinguish nonregistration, exemption, zero rate, reverse charge or
out-of-scope supply. A rate component without legal classification/effective-date
evidence cannot admit an invoice.

Required typed additions in the owning future W05/W07 contracts:

| Boundary | Concrete data/invariant |
| --- | --- |
| Issuer commercial configuration | Selected organisation/team/issuer and configuration revision; legal form, explicit legal name and commercial seat/address, scheme-specific registrations/register text, VAT status/registration periods, supported ruleset and retention policy. Commercial contact is explicit business data, never a copied operator profile. |
| Draft and accepted party evidence | Legal debtor name/address and relevant IČO/DIČ/VAT identifiers with field provenance; independent contact/payer/location roles; issuer configuration version and current actor's permitted sources. |
| Dates/terms | Separate calendar supply, issue, tax-point and corrective-tax dates with a discriminated basis; due-date basis (agreed date/terms or contingent legal trigger), issuer calendar/timezone, receipt/acceptance facts where needed and an exact event timestamp. No issue-date substitution for an unknown tax point. |
| Tax evidence | Treatment, legal basis where applicable, effective rate/ruleset, tax-exclusive/inclusive input basis, discount order, accepted line/category bases, taxes and totals, original correction references and signed display direction. Distinct arithmetic `none` never decides legal treatment. |
| FX/local tax | Invoice money plus GBP/CZK per-category VAT summaries as required; local tax base where required/chosen, exact rate and source date/version, source/target units and method, intermediate precision and declared rounding. Do not overwrite invoice currency or settlement amounts with local-VAT display. |
| Numbering/issue | Issuer+series unique namespace, durable idempotency/operation receipt, atomic number/evidence commit, explained nonreusable gaps, actual render version/hash and availability/delivery state. A render retry never issues again. |
| Corrections | Own number, reason/legal case and event dates, original invoice/line/tax references, original rate/FX, exact base/tax/gross differences and remaining component capacities. VAT-accounting recognition differs from credit allocation/refund. |
| Retention/evidence | Applicable retention clocks and computed minimum expiry, legal hold/extension reasons, original bytes+structured evidence, immutable attribution/source references, availability/delivery controls, authorised export/authority access, backup/restore and archive survival. |

The money catalogue's two-decimal GBP/CZK, zero-decimal JPY and three-decimal KWD
precision does not specify the local tax-currency rounding sequence. For example,
a JPY invoice may require a fractional GBP/CZK tax display at a different scale.
Require independently typed money for each currency rather than a tax amount
implicitly sharing the invoice currency.

MONEY-007's three GBP 0.03 lines at 20% yield net 0.09, line tax 0.03 and gross
0.12 under the declared per-line candidate. Grouped tax would yield 0.02 and
gross 0.11. Preserve that fixture's exact policy; do not treat its passing result
as evidence for every country/currency. MONEY-017's cumulative proportional
credit allocation similarly proves conservation under that policy, not that a
tax authority accepts it as the calculation for each corrective document.

## Testable implementation prerequisites

Every box remains open. These are annex-specific implementation checks, not
completion of the central 117-case register or permission to enable a writer.

- [ ] Establish UOA's canonical country meaning/field and permitted suggestion
  projection, or explicitly ship manual configuration while marking automatic
  suggestion unavailable. Prove source revision and actual supported response.
- [ ] Exercise current owner/admin, ordinary member, revoked actor, denied source,
  missing/unsupported country, ambiguous/multiple owners, disagreement and
  incomplete-source cases. An admin must not impersonate the owner.
- [ ] Override GB→CZ and CZ→GB suggestions and currency defaults; reopen after
  owner handover/profile change and verify saved issuer and prior documents
  remain byte-for-byte unchanged. Refuse cross-team configuration writes.
- [ ] Validate UK Ltd and CZ s.r.o. legal names, full commercial addresses,
  scheme-specific registration requirements and effective VAT status.
  Missing DIČ must be distinguished from no VAT registration. Never fill a
  required commercial field from hidden CRM data or a UOA operator profile.
- [ ] Reject unsupported consumer/cross-border/special-regime/advance cases before
  number allocation; reject a reduced/exempt/reverse-charge case represented as
  standard rate or `tax:none`. Keep nonregistration distinct from 0% VAT.
- [ ] Verify issue/supply/tax-point dates at UK 14/30-day and CZ 15-day boundaries,
  including issue on completion, late issue, earlier payment and month/year
  changes. Refusal does not rewrite the historical facts.
- [ ] Preserve explicit payment terms; unknown invoice receipt or contractual
  acceptance leaves statutory-trigger due date unresolved. Do not invent
  arrears or a schedule contribution.
- [ ] Pin a lawful Czech line/group/discount rounding policy and country-specific
  credit calculation proof. Test ties, tiny bases, multiple admitted categories,
  inclusive division when enabled and last-credit residuals against a declared
  external oracle. An unresolved policy keeps native issue unavailable.
- [ ] For each claimed GB/CZ pair with GBP/EUR/USD/CZK/JPY/KWD, verify exact invoice
  precision, local VAT summaries, FX date/units/method, independent local rounding
  and reproducible originals/corrections. A non-default currency must not be
  refused solely because the proposed default is GBP/CZK.
- [ ] Race issue requests and lose the response: recover one document/number and
  immutable evidence. Render/delivery failures preserve number and truthfully
  report the unfinished step, including CZ efforts-to-make-available duties.
- [ ] Reach the corrective-document action from the invoice; test full/partial
  reductions, original-rate/FX preservation, statutory note deadlines, component
  limits, allocation/refund independence and UK refund/offset versus VAT timing.
  Unsupported debit/tax-error cases cannot return success.
- [ ] Reopen/export historic evidence after CRM rename/denial, owner change,
  issuer version change and team archive under proper Finance access. Original
  document evidence does not populate current CRM/UOA profile surfaces.
- [ ] Compute retention from VAT/accounting/tax period ends and applicable holds;
  verify backup/restore, legibility, recipient agreement, foreign-storage
  conditions and authorised evidence export. Do not erase uncertain effects
  or legally retained evidence to recover a stuck operation.
- [ ] Verify the real Finance/client entry points, configuration, preview, issue,
  recovery and correction flows on desktop/phone and structured agent interfaces
  with current actor policy. Add their durable focused checks in the owning
  implementation tranche; this research runs no UI or accounting test.
- [ ] Refresh official 2026/current rules and UK 2029/Czech/EU transition sources
  before release. Record exact policy versions and prohibit a future format
  claim based on the mere presence of a PDF/XML export.

## Dependency sequence and remaining proof gaps

1. **W05 country and source contract:** accept the first legal-form/transaction
   envelope; define VAT status, registration/address validators, dated tax/terms,
   local-VAT/FX and retention schemas. The bounded executable rounding/partial-credit
   intersection above is implemented; other variants remain unsupported. UOA owns any country-source extension;
   manual issuer configuration need not wait for an optional suggestion.
2. **W06 durable commercial drafts:** keep unsupported cases editable without
   legal issuance claims; record permitted field provenance and accepted issuer
   configuration revisions. Current draft presence checks are not jurisdiction
   validation.
3. **W07b and W07e behind a disabled writer:** implement atomic numbering,
   immutable evidence/receipts, exact rendering and a reachable legal correction
   path together. Establish note deadlines and legal event/delivery evidence.
   Do not enable issue ahead of correction and retention support.
4. **Focused verification by the owning implementation tranche:** exact-decimal
   oracles, country/currency and permission matrices, concurrency/retry recovery,
   retained evidence, real UI/agent journeys and original-versus-correction
   renders. Parent owns shared gates, active resources and final acceptance.
5. **Ruleset admission and later expansion:** register only exact verified policy
   versions/cases, with per-operation current service admission. Reduced/zero/
   exempt/reverse charge, sole traders, other forms, special tax points,
   public-sector formats and cross-border supply enter through separate proven
   variants. Monitor announced e-invoicing law without guessing future formats.

Deadline calendaring also needs an explicit source-backed rule for counting days,
weekends/public holidays and exceptional extensions. The ordinary 14/15/30-day
periods above do not by themselves prove that implementation detail.

Source inspection established no canonical owner-country field/API, runtime
availability, deployed grants or legal/accountant verification. The executable intersection above now handles the admitted rounding/correction
cases and refuses the remaining variants. Actual writer, correction doorway,
current authority, retention storage and integrated runtime evidence still block
issuance. Other implementation prerequisites above remain unchecked; rules
preflight is not completion of those product flows.

## Original research verification record

The work was confined to the T3-assigned
`C:/Users/ondre/.t3/worktrees/Nessie/t3-01a9cc54`,
branch `t3/uk-cz-invoicing-contract`, proven clean at the exact Nessie base above
before edits. It read the discovery README, W05/W07b and correction dependencies,
architecture and relevant MONEY cases, country inventory, issuer/money schemas,
capability and organisation-administration standards, applicable agent
instructions and the internal Unslop skill. UOA reads were revision-pinned
connected repository reads; official legal reads were unauthenticated source
requests.

Executed checks are limited to document diff/whitespace, relative-link target
existence, source URL inspection and scoped Git status/history/push readback.
No application code or migration changed. No build, install, automated product
test, DB, browser/server, live provider/UOA mutation, declaration or central
acceptance/progress update was run or claimed.

## Executable rules handoff — 8 November 2026

Source starts from clean integration base
`256bba323ffa2c94d6d797c0cce097d0b6ab335a` in the tool-prepared
`C:/Users/ondre/.t3/worktrees/Nessie/t3-81b499e5`, branch
`t3/native-issuer-rules`. Contracts live in
[finance-native-rules.ts](../../../packages/schemas/src/finance-native-rules.ts);
[the service](../../../api/src/services/finance-native-rules/index.ts) exports
pure issue/correction preflight. [Focused checks and integration contracts](../../testing/finance-native-rules.md)
state the exact envelope, refusals and remaining service obligations.

Manual issuer selection is supported without an owner-country projection. No UOA
profile/membership store, Xero prerequisite, persistence model, live issuance,
customer message or payment is added. Country/default currency remain separate
from actual invoice currency. The native catalogue describes executable rules;
the default foundation registry is deliberately unchanged. The parent owns
package/barrel/gate registration and integrated Maxis verification. This work
checks no central acceptance case and enables no effect.
