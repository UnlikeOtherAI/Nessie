---
name: finance-personal-tax
description: Handle personal income tax, director extraction, sole-trader regimes, employee payroll/NI equivalents, dividends, capital gains, crypto/DAC8 reporting, and expat regimes across EU27 and the UK. Routes to each country's personal-tax and employment references.
---

# Personal tax, payroll and sole-trader workflow (EU27 + UK)

Use this workflow when modelling or computing personal income tax (PIT) estimates for human review, employee/employer social security (NI / SV / URSSAF / ZUS / ČSSZ), founder salary-vs-dividend extraction, sole-trader lump-sum regimes, capital gains, crypto/DAC8 reporting, or cross-border expat reliefs across EU27 and the UK.

## 1. Establish personal tax residency and entity boundary

1. Confirm the individual's **tax residency** (day-count and centre-of-vital-interests tests — e.g. 183 days, UK SRT, CY 60-day rule, LT 280-day/90-day rule), **domicile / non-dom status** (`CY`, `IE`, `MT`, `GB` FIG regime), and **marital / family filing status**.
2. Keep personal tax accounts in their own **personal entity** (`entityKind: 'personal'` or `'sole_trader'`) separate from any corporate entity the person owns.
3. Load the matching country bundle `finance-accounting-{cc}` and read `personal-tax.md` (and `employment.md` for payroll compliance, hiring/termination notices, and payslip deadlines).

## 2. Core personal tax & payroll checks

- **Progressive PIT, allowances & regional add-ons:** Apply national brackets, basic allowances/credits, municipal or regional surtaxes (`SE`, `FI`, `DK`, `BE`, `IT`, `ES` autonomous communities, `GB` Scotland vs rUK), solidarity surcharges, and church taxes where applicable.
- **Employee & employer social security (NI equivalents):** Respect statutory floors, contribution ceilings (monthly vs annual caps, uncapped health/solidarity tiers such as `FR` CSG/CRDS, `LV` solidarity tax >€105,300, `CY` GeSY €180k), employer allowances (`GB` £10,500 Employment Allowance, `DK` 1st-employee AUB deduction), and proprietary-director classification (`IE` Class S, `NL` DGA customary wage, `BE` €51k SME director pay, `FR` TNS vs assimilé salarié).
- **Sole-trader / freelancer special regimes:** Check flat-expense or lump-sum regimes before defaulting to ordinary books — e.g. `CZ` paušální daň & flat expenses, `IT` forfettario, `PL` ryczałt & linear 19%, `HU` átalányadó & KATA, `RO` PFA norms, `SI` normirani s.p., `HR` paušalni obrt, `FR` micro-entreprise, `EE` ettevõtluskonto, `ES` RETA.
- **Founder extraction (salary vs dividend):** Model the combined corporate + personal tax wedge (CIT + local tax + dividend WHT/PIT + any social/health surcharge on dividends such as `CY` GeSY, `HU` SZOCHO cap, `RO` CASS, `FR` PFU 31.4% / TNS >10% capital, `SE` 3:12 *gränsbelopp*, `BE` VVPRbis / liquidation reserve).
- **Capital gains, crypto & DAC8:** Apply holding-period exemptions (`DE` 1 yr, `CZ` 3 yrs / CZK 40M cap, `HR` 2 yrs, `LU` 6m→12m 2027, `SI` spot untaxed vs derivatives 25%, `PT` 365 days), annual allowances/cliffs (`GB` £3k, `GR` €500 cliff), and **EU DAC8 / CARF** crypto reporting active from 1 January 2026 (first CASP filings in 2027).
- **Expat & wealth regimes:** Check eligibility windows and sunset dates (`NL` 30% ruling, `ES` Beckham, `IT` impatriati & flat-tax, `PT` IFICI, `FR` impatrié, `LU` impatriate, `CY` 8(23A)/8(21A)/8(21B), `MT` Highly Skilled / ITP, `GR` 5A/5B/5C, `GB` 4-year FIG, `DK` forskerordning, `SE` expertskatt) plus any net wealth or real-estate transfer taxes.

## 3. Country skill router (`personal-tax.md` + `employment.md`)

Open the matching `finance-accounting-{cc}` skill:
- **West:** `gb`, `ie`, `fr`, `be`, `nl`, `lu`
- **Central:** `de`, `at`, `cz`, `sk`, `pl`, `hu`
- **North:** `dk`, `se`, `fi`, `ee`, `lv`, `lt`
- **South:** `es`, `pt`, `it`, `gr`, `cy`, `mt`
- **East:** `ro`, `bg`, `hr`, `si`

## 4. Verification before delivery

Run figures through the country tax engine (`/api/v1/finance/tax-engine/calculate` or `/api/v1/finance/entities/:id/tax-calculate`), separate statutory estimates from binding filings, and obtain an independent arithmetic review before presenting take-home pay or tax liabilities.
