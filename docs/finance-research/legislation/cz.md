# Czechia (CZ) — 2026 Commercial & Personal Financial & Tax Legislation Dossier

> **Verification date:** 2026-12-20  
> **Scope:** Authoritative 2026 tax, accounting, payroll, reporting, and e-invoicing legislation for Czechia (`CZ`), plus key **enacted 2027** changes taking effect on 2027-01-01.  
> **Cross-checked against:** [`docs/platform-skills/finance-accounting-cz/SKILL.md`](../../platform-skills/finance-accounting-cz/SKILL.md) and [`docs/platform-skills/finance-accounting-cz/employment.md`](../../platform-skills/finance-accounting-cz/employment.md).

---

## 0. Key 2026 Legislative Updates & Enacted 2027 Changes

Several major amendments materially altered previously published 2026 baselines. Implementers must reflect these enacted statutes:

| Statute (`Sb.`) | Effective | Material Impact |
| --- | --- | --- |
| **Act No. 32/2025 Sb.** | 2025-02-15 | Defines cryptoassets in the Income Tax Act (`ZDP`), introduces **3-year time test** (`§ 4(1)(zk)`) and **CZK 100,000** annual gross exemption (`§ 4(1)(zj)`), excluding e-money tokens / stablecoins. |
| **Act No. 316/2025 Sb.** | 2025 / 2026-01-01 | Amends Accounting Act `563/1991 Sb.` per EU Directive 2023/2775: raised entity size thresholds (`11/22M`, `120/240M`, `600/1,200M CZK`) **apply for 2025**, while **small-entity mandatory statutory audit abolition applies for periods starting ≥ 2026-01-01**. |
| **Act No. 360/2025 Sb.** | 2026-01-01 | Raises **R&D extra allowance (`§ 34`)** to **150% on top of cost (250% total)** up to CZK 50M per *odpočtový celek*, **100% above (200% total)**; old 110% uplift abolished; 5-year flexible carryforward. **Abolishes CZK 40M cap for securities & business shares**, **retaining CZK 40M for cryptoassets**. |
| **Gov. Reg. No. 365/2025 Sb.** | 2026-01-01 | Sets 2026 statutory average wage (`průměrná mzda`) at **CZK 48,967/month**, driving the 23% PIT threshold (`CZK 1,762,812/yr`), 48× social cap (`CZK 2,350,416/yr`), DPP (`CZK 12,000/mo`), and DPČ (`CZK 4,500/mo`). |
| **Act No. 90/2026 Sb.** | 2026-07-01 *(retroactive to 2026-01-01)* | Reverts OSVČ **minimum social security assessment base** from 40% back to **35% of average wage** (`CZK 5,720` → **`CZK 5,005/mo`**; Band 1 *paušální daň* `CZK 9,984` → **`CZK 9,162/mo`**). H1 2026 overpayments are refundable/offsettable (`CZK 4,290` social / `CZK 4,932` flat tax). The *actual* annual assessment base remains **55%** of tax base. |
| **JMHZ (2026 phased rollout)** | 2026-01-01 / 2026-04-01 / 2026-07-01 | Single Monthly Employer Report (*Jednotné měsíční hlášení zaměstnavatele*) consolidates employer reporting across ČSSZ/Finanční správa/MPSV. Q1 2026 transitional reporting window closed 2026-06-30; from July 2026 new employees must be registered **before work starts**. |
| **Act No. 180/2026 Sb.** *(enacted for 2027)* | 2027-01-01 | Re-introduces **EET 2.0** (with optional Band 1 `EET OFF` flat-tax surcharge `+CZK 1,400/mo` up to CZK 1M turnover). Also amends VAT Act `235/2004 Sb.`: shortens **`§ 74b`** clawback **6 → 3 mo**, widens **`§ 46(1)(i)`** small bad-debt relief to **CZK 20k / 3 mo / CZK 100k/debtor/yr** and repeals year-end deferral, repeals **CZK 420k passenger-car VAT cap**, and moves **catering non-alcoholic drinks 21% → 12%**. **2027 DPP:** separate-base `§ 6(4)` rule. |
| **2027 Macro Parameters** *(enacted)* | 2027-01-01 | Average wage **CZK 51,663/mo** (23% PIT threshold `CZK 154,989/mo` / `CZK 1,859,868/yr`; 48× social cap `CZK 2,479,824/yr`; DPP `CZK 12,500/mo`; DPČ `CZK 5,000/mo`). Minimum wage **CZK 24,900/mo** (`CZK 148.30/hr`). Band 1 *paušální daň* **CZK 9,661/mo** (`100` tax + `6,073` social + `3,488` health; or `CZK 11,061/mo` with `EET OFF`). |

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Attribute | Value |
| --- | --- |
| **ISO 3166-1 alpha-2 / alpha-3** | `CZ` / `CZE` |
| **Official Name** | Czech Republic / Czechia (*Česká republika*) |
| **Primary Currency** | `CZK` (Czech koruna, `Kč`, ISO 4217 numeric `203`, 2 decimals — *haléře* — cash/tax rounding rules apply) |
| **Functional Accounting Currency Option** | Since **2024-01-01**, eligible entities may maintain statutory double-entry books and financial statements in **`EUR`, `USD`, or `GBP`** if that currency is the primary economic environment currency (`§ 4(10)` Accounting Act). **Exception:** Czech VAT returns (`DPHDP3`) and Control Statements (`KH1`) must still report Czech VAT amounts in **`CZK`**. |
| **Tax Authority** | **Finanční správa ČR** (`FS ČR`, *Financial Administration of the Czech Republic*) — <https://financnisprava.gov.cz> · Portal: **MOJE daně** (`https://mojedane.gov.cz`) |
| **Social Security Authority** | **Česká správa sociálního zabezpečení** (`ČSSZ`, *Czech Social Security Administration*) — <https://www.cssz.cz> · ePortal: <https://eportal.cssz.cz> |
| **Health Insurance Funds** | Public health insurers (*Zdravotní pojišťovny*), led by **VZP ČR** (code `111`, <https://www.vzp.cz>), plus ZP MV ČR (`211`), ČPZP (`205`), OZP (`207`), VoZP (`201`), ZPŠ (`209`), RBP (`213`). |
| **Business Register** | **Obchodní rejstřík** (`OR`, *Commercial Register*) & **Sbírka listin** (*Collection of Deeds*) — <https://or.justice.cz> (plus **ARES** unified entity API — <https://ares.gov.cz>) |
| **Customs / Intrastat** | **Celní správa ČR** (<https://www.celnisprava.cz>) & **ČSÚ** (<https://csu.gov.cz>) |
| **FX Authority** | **Česká národní banka** (`ČNB`) — daily fixing API (`denni_kurz.txt`) |

### Statutory Identifiers & Validation Regexes

| Identifier | Czech Name | Format / Checksum | Validation Regex |
| --- | --- | --- | --- |
| **VAT / Tax ID** | `DIČ` (*Daňové identifikační číslo*) | Prefix `CZ` + 8 digits (legal entities = IČO), 9 digits (special/legacy), or 10 digits (natural persons = RČ, or 9-digit RČ + checksum). | `^CZ\d{8,10}$` |
| **Company / Business ID** | `IČO` (*Identifikační číslo osoby*) | Exactly 8 digits with weighted modulo-11 check digit (weights `8,7,6,5,4,3,2`; remainder `r = sum % 11`; check digit: `0→1`, `1→0`, else `11−r`). Leading zeros must be preserved. | `^\d{8}$` |
| **Personal ID Number** | `RČ` (*Rodné číslo*) | `YYMMDD/XXXX` (10 digits, born ≥ 1954; divisible by 11, with legacy exception where 10th digit is `0` when `sum % 11 == 10`) or `YYMMDD/XXX` (9 digits, born ≤ 1953). Females add `+50` to month; overflow codes add `+20`/`+70`. | `^\d{6}/?\d{3,4}$` |
| **Data Box ID** | `ID datové schránky` (*ISDS*) | Exactly 7 lowercase alphanumeric characters (excluding ambiguous chars `l, o, q` in practice; canonical spec `a-z0-9`). Mandatory for all legal entities and registered OSVČ/entrepreneurs since 2023. | `^[a-z0-9]{7}$` |
| **Bank Account (Domestic)** | `Číslo účtu / kód banky` | Optional prefix (up to 6 digits) `-` account (up to 10 digits) `/` 4-digit bank code. Both parts satisfy mod-11 weights `6,3,7,9,10,5,8,4,2,1`. IBAN is `CZ` + 2 check digits + 20 digits (`^CZ\d{22}$`). | `^(?:\d{1,6}-)?\d{1,10}/\d{4}$` |

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporate Income Tax (`DPPO` — *Daň z příjmů právnických osob*)

Governed by **Act No. 586/1992 Sb.** (*Zákon o daních z příjmů*, `ZDP`).

| Parameter | 2026 Rule |
| --- | --- |
| **Standard CIT Rate** | **21%** (raised from 19% effective 2024-01-01; unchanged in 2026). |
| **Special Fund Rates** | Basic investment funds: **5%**. Pension funds: **0%**. |
| **Tax Base Rounding** | Rounded **down** to the nearest **CZK 1,000** (`§ 20(11) ZDP`). |
| **Loss Carryforward** | **5 consecutive tax periods** following the period the loss arose (`§ 34(1) ZDP`). Anti-loss-trafficking substantial-change test applies if >25% ownership change occurs (unless ≥80% revenue from same activity). |
| **Loss Carryback** | **2 immediately preceding tax periods**, capped at an **aggregate maximum of CZK 30,000,000** across both carryback periods (`§ 34(1) ZDP`). |
| **R&D Tax Deduction (`§ 34 / § 34b ZDP`)** | **150% extra allowance on top of cost (250% total deduction)** up to **CZK 50,000,000** per *odpočtový celek* (connected-entity unit), **100% above CZK 50M (200% total)**. *(Old 110% incremental uplift abolished; effective 2026-01-01 under **Act No. 360/2025 Sb.**)* Unused allowance carries forward **5 subsequent years** flexibly. Prior-deadline approved project documentation remains mandatory, without contract-type/staff-qualification detail. |
| **Participation Exemption (`§ 19(1)(ze) ZDP`)** | Dividends received and capital gains from share disposals in qualifying EU/EEA/treaty subsidiaries are **100% exempt** if parent holds **≥ 10%** share capital for an uninterrupted **≥ 12 months** (can be met prospectively), plus legal-form and subject-to-tax conditions. |
| **ATAD Interest Limitation (`§ 23e ZDP`)** | Exceeding borrowing costs (net interest & financing costs) deductible up to the **higher of 30% of tax EBITDA or CZK 80,000,000** per taxable period. Disallowed excess carries forward indefinitely. Thin capitalization (`4:1` related-party debt-to-equity, `6:1` banks/insurers) continues to apply independently. |
| **TP (`§ 23(7)`), CFC (`§ 38fa`) & Exit Tax (`§ 23g`)** | **Transfer pricing:** arm's-length rule at **≥ 25%** related-party threshold; **CbCR** at **€750M** consolidated revenue. **CFC:** includes undistributed passive income of low-tax (>50% controlled) foreign entities. **Exit tax:** taxes unrealized gains on cross-border asset/residency transfers (5-yr EU/EEA deferral option). |
| **Pillar Two Top-Up Tax** | Implements EU Directive 2022/2523 via Act No. 416/2023 Sb. (`15%` global minimum tax: IIR, UTPR, and **QDMTT / *přiřazovaná a česká dorovnávací daň***) for MNE/large domestic groups with consolidated revenue **≥ EUR 750M** in at least 2 of 4 preceding years. Key 2026 transition deadlines for calendar-year 2024 period: **2026-06-30** (information return / notifications), **2026-10-31 / 2026-11-02** (top-up tax return & payment). |
| **Advance Payments (`§ 38a ZDP`)** | Based on last known tax liability (rounded **up** to nearest CZK 100):<br>• `≤ CZK 30,000`: **none**.<br>• `CZK 30,001 – 150,000`: **semi-annual** — **40%** each (due **15 Jun**, **15 Dec** for calendar year).<br>• `> CZK 150,000`: **quarterly** — **25%** each (due **15 Mar**, **15 Jun**, **15 Sep**, **15 Dec**). |
| **Filing Deadlines (for 2025 return filed in 2026)** | • **1 April 2026** (3 months post year-end): paper filing (note: entities with a *Datová schránka* must file electronically anyway — paper triggers penalty unless rectified).<br>• **4 May 2026** (4 months post year-end; standard `1 May` shifted because Friday 1 May 2026 was a public holiday followed by Sat/Sun): **electronic filing** via MOJE daně / Data Box.<br>• **1 July 2026** (6 months post year-end): filed by registered **tax advisor / attorney** or subject to **statutory audit**.<br>*Payment due on the same date as the applicable filing deadline.* |
| **Electronic Format** | **MOJE daně / EPO2 XML** (`DPPDP` form — e.g., `DPPO` XML schema). |

---

### 2.2 Value Added Tax (`DPH` — *Daň z přidané hodnoty*)

Governed by **Act No. 235/2004 Sb.** (*Zákon o dani z přidané hodnoty*, `ZDPH`), heavily amended effective 2025-01-01 (EU SME Directive + domestic reform) and again effective 2027-01-01 (Act No. 180/2026 Sb.).

| Parameter | 2026 Rule |
| --- | --- |
| **Standard Rate** | **21%** |
| **Reduced Rate** | **12%** (consolidated from 15%/10% in 2024: food, beverages incl. tap water, pharmaceuticals, passenger transport, accommodation, catering excl. alcohol/most drinks, social housing construction/renovation, medical devices, etc.). **2027 (Act 180/2026):** catering non-alcoholic drinks move **21% → 12%**. |
| **Zero-Rated / Exempt with Credit** | **0%** — **printed & e-books** (special exemption with deduction right since 2024), exports outside EU, intra-EU supplies of goods, international passenger transport. |
| **Passenger-Car Input VAT Cap (2026)** | M1 passenger cars capped at **CZK 420,000** input VAT deduction (CZK 2M net base) through **2026-12-31**; **repealed effective 2027-01-01** (Act 180/2026 Sb.). |
| **Dual Registration Thresholds** *(calendar-year basis since 2025)* | 1. **CZK 2,000,000** calendar-year domestic turnover → becomes VAT payer on **1 January of the following year** *(or voluntarily immediately after crossing the threshold)*.<br>2. **CZK 2,536,500** (`EUR 100,000` equivalent) calendar-year domestic turnover → **immediate registration starting the day after** crossing the threshold.<br>*Registration application due within **10 working days** of crossing.* |
| ***Identifikovaná osoba* & OSS / IOSS** | Non-payer must register as *identifikovaná osoba* within **15 days** if acquiring EU goods **> CZK 326,000/yr** or supplying/receiving cross-border B2B services (`§ 6g–6i`). **OSS** EU B2C distance-sales threshold **€10,000/yr**; **IOSS** low-value import consignment cap **€150**. |
| **EU Cross-Border SME Scheme** | From 2025-01-01, EU-established small enterprises with **total EU annual turnover ≤ EUR 100,000** (and below each Member State's domestic threshold) may apply for cross-border VAT exemption using an `EX`-suffixed identifier, with quarterly SME reporting. |
| **Filing Period (Monthly vs Quarterly)** | • **Monthly** is mandatory default (and always mandatory for newly registered payers for the first 2 calendar years, and for unreliable payers).<br>• **Quarterly** may be elected if prior calendar-year domestic turnover **≤ CZK 15,000,000** (raised from CZK 10M in 2025) plus statutory conditions (`§ 99a ZDPH`).<br>• Return (`DPHDP3`) & payment due **25th day** after the taxable period. |
| **Control Statement (`KH` — *Kontrolní hlášení*)** | Mandatory electronic XML (`DPHKH1`) filed **monthly by all legal entities** (even if VAT return is quarterly) and matching return period for natural persons. Due **25th day** after period. **Corrections:** *opravné* (before deadline) or *následné* (full-period replacement, due within **5 working days** of discovering an error after deadline). |
| **KH Key Sections & CZK 10,000 Boundary** | • **A.1 / B.1**: Domestic reverse charge (`§ 92a` — construction, IT/electronics/metals above threshold).<br>• **A.2**: EU acquisitions / imported services reverse charge.<br>• **A.3**: Investment gold.<br>• **A.4** (sales) / **B.2** (purchases): Domestic B2B taxable supplies where **total invoice value incl. VAT > CZK 10,000** — **line-by-line** with counterparty `DIČ`, exact document number (preserving leading zeros), `DUZP`/`DPPD`, base, VAT.<br>• **A.5** (sales) / **B.3** (purchases): Domestic supplies **≤ CZK 10,000 incl. VAT**, **plus all A.5 sales to non-VAT-payers/consumers regardless of value** — **aggregated totals**. |
| **EU Sales List (`SH` — *Souhrnné hlášení*)** | Monthly (or quarterly if only qualifying services and VAT return is quarterly), due **25th day** after period. Codes: `0` goods, `1` transfer of own goods, `2` triangular, `3` services (`§ 9(1)`). |
| **Intrastat-CZ (2026)** | Reporting threshold: **CZK 15,000,000** cumulative per calendar year, tracked **separately** for arrivals (*přijetí*) and dispatches (*odeslání*). Simplified annual report (`ZH`) available up to **CZK 30,000,000** for non-excluded commodities. Due **12th working day** of following month. |
| **FX Conversion (`§ 4(4)` / `§ 36(3)`)** | Daily **ČNB exchange rate** valid on the date tax obligation arose (`DUZP`/`DPPD`), or fixed customs FX rate (valid 1st of month / monthly fixed rate if opted consistently). |
| **VAT Calculation & Rounding (`§ 37 ZDPH`)** | VAT computed from net base × rate (`21%` / `12%`) OR top-down coefficient (`base` + `VAT`). Tax may be rounded mathematically to **2 decimal places** (*haléře*) OR to **whole CZK** (nearest koruna). Total rounded gross amount determines the `CZK 10,000` KH boundary. |
| **Unpaid Liability Input VAT Clawback (`§ 74b ZDPH`)** | **2026 rule:** For supplies received from 2025-01-01 onward, if a debtor fails to pay a supplier liability within **6 calendar months** after the end of the month in which it fell due, the debtor **must reverse (repay) claimed input VAT** (re-claimable once paid).<br>**Enacted 2027 change (Act No. 180/2026 Sb., eff. 2027-01-01):** Shortened from **6 months → 3 calendar months** after the due month. |
| **Bad-Debt VAT Relief (`§ 46 ZDPH`)** | Creditors may recover output VAT on qualifying bad debts (insolvency, enforcement, small claims). **2026 small-claim rule (`§ 46(1)(i)`):** ≤ **CZK 10,000 incl. VAT**, **6 months** overdue, 2 written demands, **≤ CZK 20,000/debtor/yr cap**, **booked in last period of year (`§ 46(9)`)**.<br>**Enacted 2027 change (Act No. 180/2026 Sb., eff. 2027-01-01):** Expanded to **CZK 20,000 incl. VAT**, **3 months** overdue, **CZK 100,000/debtor/yr** cap, and **repeals the year-end deferral**. |
| **Input VAT Time Limit** | Shortened effective 2025-01-01 from 3 years to **2 calendar years** after the year the deduction entitlement arose (`§ 73(3) ZDPH`). |

---

### 2.3 Withholding Taxes (`Srážková daň`, `§ 36 ZDP`)

| Income Type | Domestic / EU-EEA / Treaty | Non-Treaty / Non-Cooperative Jurisdiction | EU Directive / Relief |
| --- | --- | --- | --- |
| **Dividends** | **15%** (individuals & non-exempt corporate) | **35%** | **0%** under EU Parent-Subsidiary Directive (`≥ 10%` holding, `≥ 12 months`). |
| **Interest** | **15%** (resident individuals / foreign recipients without treaty reduction) | **35%** | **0%** under EU Interest-Royalties Directive (`≥ 25%` direct holding, `≥ 24 months`). |
| **Royalties** | **15%** (or lower DTT rate, e.g., 5%/10%) | **35%** | **0%** under EU Interest-Royalties Directive (`≥ 25%` direct holding, `≥ 24 months`). |
| **Small-scope Employment (DPP without Pink Declaration)** | **15%** final WHT if gross `≤ CZK 11,999/mo` in 2026 | **15%** | N/A |
| **Author's Fees (`≤ CZK 10,000/mo` from one payer)** | **15%** final WHT | **35%** | N/A |

*Note:* The **35%** rate applies to recipients resident in jurisdictions outside EU/EEA that lack both a Double Tax Treaty (`DTT`) and a Tax Information Exchange Agreement (`TIEA`) with Czechia, or are listed as non-cooperative jurisdictions.

---

### 2.4 Local, Business & Transaction Taxes

- **Real Estate Tax (`Daň z nemovitých věcí`, Act No. 338/1992 Sb.):**
  - Rates reflect the 2024 consolidation package (~1.8× increase) plus municipal local coefficients (`1.0`–`5.0`).
  - **2026 filing deadline:** **2 February 2026** *(31 Jan fell on Saturday)* — required only if property acquired/disposed/modified in 2025.
  - **2026 payment deadlines:** **1 June 2026** *(31 May fell on Sunday)* for full amount if `≤ CZK 5,000` (or 1st instalment if `> CZK 5,000`); **30 November 2026** for 2nd instalment (`> CZK 5,000`).
- **Road Tax (`Silniční daň`, Act No. 16/1993 Sb.):**
  - **Heavy trucks/trailers only:** Applies solely to cargo vehicles category **`N2` / `N3`** and trailers **`O3` / `O4`** with non-zero tax applying at **≥ 12 tonnes** maximum permissible weight. Passenger cars, vans `≤ 3.5 t`, and trucks `< 12 t` are **exempt / CZK 0**. No advance payments.
  - **Deadlines:** 2025 return due **2 February 2026**; 2026 return due **1 February 2027**.
- **Real Estate Transfer Tax (`Daň z nabytí nemovitých věcí`):** **None** (abolished retroactively in 2020).
- **Financial Transaction Tax / Net Wealth Tax / Capital Duty:** **None**.

---

### 2.5 Statutory Accounting, Financial Reporting & Audit

- **Governing Law:** **Act No. 563/1991 Sb.** (*Zákon o účetnictví*), as amended by **Act No. 316/2025 Sb.** (revised size bands apply **for 2025**; **small-entity audit abolition applies for periods starting ≥ 2026-01-01**).
- **Status of the Completely New Accounting Act:** As of December 2026, the replacement Accounting Act remains deferred, with planned effective date **1 January 2028** (`2026` and `2027` remain governed by `563/1991 Sb.` as amended by `316/2025 Sb.`).
- **Accounting Standards:** **Czech Accounting Standards (`ČÚS`)** for standard entities; **IFRS** (as adopted by the EU) mandatory for listed/public-interest entities (and optionally permitted for certain consolidation/group entities for statutory accounts, though Czech tax base starts from ČÚS-converted result).

#### 2026 Entity Categories & Statutory Audit Thresholds (Act No. 316/2025 Sb.)

An entity qualifies for a category if it does **not exceed at least 2 of 3 criteria** over two consecutive balance-sheet dates:

| Category | Total Assets (net) | Annual Net Turnover | Avg. Employees (FTE) | Mandatory Statutory Audit (from 2026)? |
| --- | --- | --- | --- | --- |
| **Micro** (*mikro*) | `≤ CZK 11,000,000` | `≤ CZK 22,000,000` | `≤ 10` | **NO** |
| **Small** (*malá*) | `≤ CZK 120,000,000` | `≤ CZK 240,000,000` | `≤ 50` | **NO** *(abolished from 2026-01-01 unless required by special law)* |
| **Medium** (*střední*) | `≤ CZK 600,000,000` | `≤ CZK 1,200,000,000` | `≤ 250` | **YES** |
| **Large** (*velká*) | `> CZK 600,000,000` | `> CZK 1,200,000,000` | `> 250` | **YES** |

*(The same `120M / 240M / 600M / 1.2B CZK` thresholds apply to small/medium/large consolidated groups under `§ 1c`.)*

- **Public Filing (`Sbírka listin`):** Annual financial statements (and annual report / audit report where applicable) must be filed in the Commercial Register's Collection of Deeds within **30 days of approval** by the general meeting, and **no later than 12 months** after the balance-sheet date. (Micro/small entities may submit financial statements to the tax office together with DPPO, requesting automated forwarding to `Sbírka listin`.)
- **Statutory Retention Periods:**

| Record Class | Mandatory Retention | Legal Basis |
| --- | --- | --- |
| Accounting vouchers, journals (`deník`), general ledger (`hlavní kniha`), inventory records | **5 years** from end of accounting period | `§ 31(2)(b)` Accounting Act |
| Financial statements & annual reports | **10 years** from end of accounting period | `§ 31(2)(a)` Accounting Act |
| **VAT tax documents** (invoices, credit notes, customs/transport proof) | **10 years** from end of taxable period of supply | `§ 35(2)` VAT Act (`235/2004 Sb.`) |
| **Payroll records (`mzdové listy`) & pension-insurance data** | **45 calendar years** following the year concerned *(raised from 30 years effective 2023-01-01; **10 years** only for employees already receiving an old-age pension)* | `§ 35a` Act No. `582/1991 Sb.` |

---

### 2.6 E-Invoicing, CTC & Export Formats

- **National E-Invoicing Standard:** **`ISDOC` XML v6.0.2** (`isdoc-invoice-6.0.2.xsd`, managed by **DIA** — *Digitální a informační agentura*; supports `PDF/A-3` hybrid embedding). Mandatory for public-sector buyers accepting structured e-invoices (EN 16931 / ISDOC). No general B2B real-time clearance e-invoicing mandate is active in 2026 (note: EU ViDA arrives progressively through 2030).
- **Tax Portal Submissions (`MOJE daně` / `EPO2` XML):**
  - VAT Return: **`DPHDP3`** XML
  - VAT Control Statement: **`DPHKH1`** XML (`KH1` schema)
  - EU Sales List: **`DPHSHV`** XML
  - Corporate Income Tax: **`DPPDP`** XML
  - Personal Income Tax: **`DPFDP`** XML
- **Accounting ERP Dialects:**
  - **Pohoda (Stormware):** XML DataPack (`http://www.stormware.cz/schema/version_2/data.xsd`) & `ISDOC` 6.0.2.
  - **Money S3 (Seyfor):** Money S3 XML schema & `ISDOC` 6.0.2.
  - **CSV interchange convention:** **Semicolon (`;`) delimiter**, `UTF-8` (with BOM for Excel compatibility), comma `,` or dot `.` decimal handling noted explicitly per profile; dates `DD.MM.YYYY` or `YYYY-MM-DD`.
- **Single Monthly Employer Report (`JMHZ` — 2026):**
  - Replaced legacy separate monthly ČSSZ/tax/MPSV reports across 2026 in phases.
  - **Normal monthly window:** **1st to 20th** of the following month via ČSSZ ePortal / API (`mpsv.cz` validation schema).
  - **New hires from July 2026:** Must be registered **before work starts** (partial or full registration route via `REGZEC` specification).
  - **Transitional Q1 2026 back-reporting window:** Closed **30 June 2026**.

---

## 3. Personal Taxes (Individuals, OSVČ, Directors, Investors, Expats)

### 3.1 Tax Residency (`§ 2 ZDP`)

An individual is a **Czech tax resident** (taxed on worldwide income) if either:
1. They have a **permanent home (*stálý byt*)** available in Czechia with circumstances indicating intention to stay permanently, **or**
2. They are physically present in Czechia for **≥ 183 days** in a calendar year (continuously or intermittently, counting partial days).

Non-residents are taxed solely on Czech-source income (subject to applicable DTTs).

---

### 3.2 Personal Income Tax (`DPFO` — *Daň z příjmů fyzických osob*)

| Parameter | 2026 Rule | 2027 Enacted |
| --- | --- | --- |
| **Statutory Average Wage (`průměrná mzda`)** | **CZK 48,967 / month** (`Gov. Reg. 365/2025 Sb.`) | **CZK 51,663 / month** |
| **Tax Rate Band 1 (`15%`)** | Taxable base up to **36× avg. wage** = **`CZK 1,762,812 / yr`** (`CZK 146,901 / mo`) | Up to **`CZK 1,859,868 / yr`** (`CZK 154,989 / mo`) |
| **Tax Rate Band 2 (`23%`)** | Taxable base **above `CZK 1,762,812 / yr`** (`CZK 146,901 / mo`) | Above **`CZK 1,859,868 / yr`** (`CZK 154,989 / mo`) |
| **Tax Base Rounding** | Rounded **down** to nearest **CZK 100** | Same |
| **Basic Taxpayer Credit (*sleva na poplatníka*)** | **CZK 30,840 / yr** (`CZK 2,570 / mo`) | Unchanged |
| **Spouse Credit (*sleva na manžela/manželku*)** | **CZK 24,840 / yr** (doubled to **CZK 49,680** if ZTP/P) — *only if spouse's own income `≤ CZK 68,000/yr` AND caring for a child **under age 3** in shared household* | Unchanged |
| **Child Tax Credit / Bonus (*daňové zvýhodnění*)** | 1st child: **CZK 15,204/yr** (`1,267/mo`)<br>2nd child: **CZK 22,320/yr** (`1,860/mo`)<br>3rd+ child: **CZK 27,840/yr** (`2,320/mo`)<br>*(Doubled for ZTP/P; refundable bonus requires minimum annual active income ≥ 6× min wage = `CZK 134,400` in 2026)* | Bonus min income tracks 6× min wage (`CZK 149,400`) |
| **Disability & 2027 Returning Credits** | **Disability credits (`§ 35ba`):** **CZK 2,520** (degree 1–2) / **CZK 5,040** (degree 3) / **CZK 16,140** (ZTP/P holder). | **2027 return:** student credit **CZK 4,020**, *školkovné* **CZK 24,900**, and **EET credit CZK 5,000**. |
| **Non-Taxable Deductions (`§ 15 ZDP`)** | **Housing mortgage interest:** **CZK 150,000/yr** (contracts from 2021) or **CZK 300,000/yr** (pre-2021). **Pension / DIP / life insurance:** shared **CZK 48,000/yr** cap. **Exempt-income notice (`§ 38v`):** report exempt receipts **> CZK 5,000,000** by DPFO deadline. | Same |
| **Filing Deadlines (2025 return filed in 2026)** | • **1 April 2026**: Paper<br>• **4 May 2026**: Electronic (`MOJE daně` / Data Box; shifted from Fri 1 May holiday + weekend)<br>• **1 July 2026**: Registered tax advisor / attorney or statutory audit | 1 Apr / 3 May / 1 Jul 2027 |

---

### 3.3 Self-Employed / Sole Traders (`OSVČ`)

#### A. Flat-Rate Expenses (`Výdajové paušály`, `§ 7(7) ZDP`)

Available for any revenue level, **but deductible expenses are capped at CZK 2,000,000 revenue** *(shared **CZK 2M** revenue cap across combined flat-expense rates within `§ 7`)*:

| Activity Type | Percentage | Max Annual Deductible Expense (on CZK 2M cap) |
| --- | --- | --- |
| Crafts (*řemeslné živnosti*) & agriculture | **80%** | **CZK 1,600,000** |
| Standard free, bound & licensed trades (*volné/vázané/koncesované živnosti*) | **60%** | **CZK 1,200,000** |
| Independent professions, liberal arts, copyrights (*svobodná povolání*) | **40%** | **CZK 800,000** |
| Rental income (`§ 9 ZDP`, non-business property) | **30%** | **CZK 600,000** |

#### B. Flat-Rate Tax Regime (`Paušální daň`, `§ 2a ZDP`) — 2026 Final Amounts

Combines **PIT + social security + health insurance** into **one single monthly payment** (due 20th of the month). Eligibility: non-VAT payer (may be *identifikovaná osoba*), annual `§ 7` revenue `≤ CZK 2M`, no standard employment with advance PIT (DPP under WHT allowed), no insolvency/general partnership. **No personal tax credits/deductions** can be claimed inside *paušální daň*.

| Band | Revenue & Activity Conditions | Income Tax | Social Security | Health Insurance | **2026 Monthly Total** | 2027 Enacted |
| --- | --- | --- | --- | --- | --- | --- |
| **Band 1** | Up to **CZK 1M** (any activity); or **≤ CZK 1.5M** (≥75% at 80%/60% flat exp.); or **≤ CZK 2M** (≥75% at 80% flat exp.) | CZK 100 | **CZK 5,756** *(35% base + 15% uplift under Act 90/2026)* | CZK 3,306 | **CZK 9,162** *(reverted from H1 CZK 9,984; CZK 4,932 H1 overpayment)* | **CZK 9,661** *(+CZK 1,400 `EET OFF` option = CZK 11,061)* |
| **Band 2** | **CZK 1M – 1.5M** (any activity); or **≤ CZK 2M** (≥75% at 80%/60% flat exp.) | CZK 4,963 | CZK 8,191 | CZK 3,591 | **CZK 16,745** | CZK 16,745 |
| **Band 3** | **CZK 1.5M – 2M** (any activity) | CZK 9,320 | CZK 12,527 | CZK 5,292 | **CZK 27,139** | CZK 27,139 |

#### C. Standard OSVČ Social & Health Insurance (Outside *Paušální daň*) — 2026

| Contribution | Rate | Actual Annual Base | 2026 Minimum Monthly Base | **2026 Minimum Monthly Advance** | Annual Cap |
| --- | --- | --- | --- | --- | --- |
| **ČSSZ Social Security** *(main activity)* | **29.2%** | **55%** of tax base | **35%** avg. wage (`CZK 17,139`) *(reverted from 40% / CZK 19,587 by **Act No. 90/2026 Sb.**)* | **CZK 5,005 / mo** *(was CZK 5,720 in H1; CZK 4,290 H1 overpayment)* | **CZK 2,350,416** *(48× avg. wage)* |
| **ČSSZ Social Security** *(starting OSVČ, yrs 1–3)* | **29.2%** | **55%** of tax base | **25%** avg. wage (`CZK 12,242`) *(if no main activity in prior 20 yrs)* | **CZK 3,575 / mo** | **CZK 2,350,416** |
| **ČSSZ Social Security** *(secondary activity)* | **29.2%** | **55%** of tax base | Mandatory only if annual profit > **`CZK 117,521`** (*rozhodná částka*; reduced by `CZK 9,794`/inactive mo) | **CZK 1,574 / mo** *(when liable)* | **CZK 2,350,416** |
| **Health Insurance (`VZP` / public fund)** | **13.5%** | **50%** of tax base | **50%** avg. wage (`CZK 24,483.50`) | **CZK 3,306 / mo** | **None (uncapped)** |

---

### 3.4 Employment, Social Security & Health Insurance (2026)

| Item | Employee | Employer | Notes |
| --- | --- | --- | --- |
| **Social Security — Total** | **7.1%** | **24.8%** | Annual cap: **CZK 2,350,416** (`48×` avg. wage). *(2027 cap: `CZK 2,479,824`.)* |
| — Pension insurance | 6.5% | 21.5% | |
| — Sickness insurance | **0.6%** *(re-introduced 2024)* | 2.1% | First 14 calendar days of certified incapacity paid by employer (**60%** *náhrada mzdy*); ČSSZ pays day 15+. Mandatory **Kooperativa statutory employer liability insurance** applies quarterly. |
| — State employment policy | — | 1.2% | |
| **Health Insurance (`VZP`/fund)** | **4.5%** | **9.0%** | **No annual cap.** Minimum total monthly levy = **`CZK 3,024`** (`13.5% × CZK 22,400` min wage; also OBZP rate). |
| **Combined Statutory Total** | **11.6%** | **33.8%** | **Total payroll wedge before PIT = 45.4% of gross salary** (up to social cap). |
| **2026 Minimum Wage** | **CZK 22,400 / mo** | **CZK 134.40 / hr** | Standard 40-hour week (`2027: CZK 24,900/mo · CZK 148.30/hr`). Guaranteed wages abolished in private sector. |
| **DPP (*Dohoda o provedení práce*)** | Insurance from **`≥ CZK 12,000 / mo`** | Same *(25% avg. wage rounded down to 500s)* | `≤ CZK 11,999/mo`: no social/health; 15% WHT if no Pink Declaration. **All DPPs reported monthly to ČSSZ.** *(2027: `CZK 12,500/mo` + separate-base **`§ 6(4)`** rule.)* |
| **DPČ (*Dohoda o pracovní činnosti*)** | Insurance from **`≥ CZK 4,500 / mo`** | Same *(10% avg. wage rounded down to 500s)* | `≤ CZK 4,499/mo`: small-scope employment (*zaměstnání malého rozsahu*). *(2027 limit: `CZK 5,000/mo`.)* |
| ***Jednatel* Remuneration (`§ 6(1)(c)`)** | Social from **`≥ CZK 4,500 / mo`** | Health: **min base CZK 22,400** *(unless another title)* | Statutory executive fees taxed as employment; no Labour Code hours/leave rules. |
| **Exempt Non-Cash Benefits (2026)** | **CZK 24,483.50/yr** *(50% avg wage)* | Health benefits: **CZK 48,967/yr** *(100% avg wage)* | Non-monetary culture/sport/education/health benefits above caps are taxable & insurable. |
| **Annual Leave** | Min **4 weeks / yr** | | Tracked in hours; monthly pay in arrears. |
| **Reporting** | **JMHZ** | Window **1st–20th** of next month | New hires registered **before work starts** (from July 2026). |

---

### 3.5 Investments, Capital Gains, Dividends, Interest, Rental & Crypto

| Asset / Income | 2026 Tax Rule |
| --- | --- |
| **Dividends & Bank Interest** | **15%** final withholding tax (`srážková daň`) on Czech-source payouts (foreign dividends/interest declared in DPFO `§ 8` at **15%** separate tax base with DTT foreign tax credit). |
| **Listed Securities & ETFs (`§ 4(1)(t), (u) ZDP`)** | • **Annual gross proceeds `≤ CZK 100,000`**: **Exempt (`§ 4(1)(t)`)**.<br>• **Holding period `> 3 years` (`§ 4(1)(u)`)**: **100% Exempt — NO CZK 40M cap** *(cap abolished 2026-01-01 by **Act No. 360/2025 Sb.**; *kmenový list* uses **5 yrs**)*.<br>• Otherwise: `§ 10` capital gain at **15% / 23%** (FIFO or weighted average; no loss carryforward). Exempt income **> CZK 5M** requires **`§ 38v`** notification. |
| **Shareholdings in `s.r.o.` / LLC (`§ 4(1)(q) ZDP`)** | • **Holding period `> 5 years`**: **100% Exempt — NO CZK 40M cap** *(cap abolished 2026-01-01 by **Act No. 360/2025 Sb.**; report >CZK 5M under **`§ 38v`**)*. |
| **Cryptoassets (`§ 4(1)(zj), (zk)` & `§ 4(3) ZDP`)** | • **Value test (`§ 4(1)(zj)`)**: Annual **gross proceeds** (sales/swaps/payments, *not* profit) `≤ CZK 100,000` → **Exempt** *(excludes e-money tokens / stablecoins)*.<br>• **Time test (`§ 4(1)(zk)`)**: Holding period **`> 3 years`** (retroactive pre-2025 holding counts; crypto-to-crypto swaps reset the clock) → **Exempt up to CZK 40,000,000/yr combined cap** *(retained for crypto in 2026 under `§ 4(3) ZDP`!)*. Proceeds above CZK 40M taxed proportionately under `§ 10` (`15% / 23%`).<br>• **DAC8 reporting:** Effective **2026-01-01**, EU crypto-asset service providers (`CASPs`) automatically report user transaction histories to tax authorities. |
| **Real Estate Capital Gains (`§ 4(1)(a), (b) ZDP`)** | • **Primary residence**: Exempt after **2 years** of living there immediately before sale.<br>• **Non-residence time test**: **5 years** if acquired **≤ 2020-12-31**; **10 years** if acquired **≥ 2021-01-01**.<br>• **Reinvestment exemption**: Proceeds reinvested into own housing needs by end of following calendar year (mandatory tax-office notification required).<br>• **Direct-line inheritance**: Deceased's ownership period counts toward the test. |
| **Rental Income (`§ 9 ZDP`)** | Taxed at **15% / 23%** with **30% flat-rate expenses** (capped at **CZK 600,000/yr** on CZK 2M revenue) or actual expenses (incl. depreciation). **No social/health insurance** on `§ 9` rental. |

---

### 3.6 Wealth, Property & Inheritance / Gift Tax

- **Net Wealth Tax:** **None**.
- **Inheritance Tax:** **100% Exempt** for all individuals (`§ 4a(a) ZDP`).
- **Gift Tax:** Abolished as a standalone tax; gratuitous transfers taxed under PIT (`15% / 23%`). **Exemptions:** gifts from **spouses, direct-line relatives, siblings, aunts/uncles, nieces/nephews, and cohabiting household members** (`≥ 1 year`); other occasional gifts exempt up to **CZK 50,000 / donor / year** (`§ 10(3)(c) ZDP`).

---

### 3.7 Inbound / Expat Rules

- **No special expat flat tax or "Beckham / 30% ruling" regime** exists in Czechia.
- Tax residency follows the standard **183-day / permanent home** rule (`§ 2 ZDP`).
- Cross-border social security coordination relies on **EU Regulation 883/2004 (`A1` certificate)** or bilateral social security totalization agreements.
- Foreign-source employment or investment income relies on Czechia's network of **90+ Double Tax Treaties** (exemption with progression or ordinary tax credit).

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 Structured Parameter Table for `CzCountryFinanceHandler`

| Key | Value (2026) | Enacted 2027 Value | Notes |
| --- | --- | --- | --- |
| `jurisdictionCode` | `"CZ"` | `"CZ"` | ISO 3166-1 alpha-2 |
| `defaultCurrency` | `"CZK"` | `"CZK"` | Functional books also allow `["EUR", "USD", "GBP"]`; VAT filings strictly `"CZK"` |
| `vatIdRegex` | `^CZ\d{8,10}$` | Same | `DIČ` |
| `businessIdRegex` | `^\d{8}$` | Same | `IČO` (weighted mod-11 check digit) |
| `personalIdRegex` | `^\d{6}/?\d{3,4}$` | Same | `RČ` (mod-11 check for 10-digit born ≥ 1954) |
| `dataBoxIdRegex` | `^[a-z0-9]{7}$` | Same | `ID datové schránky` |
| `ibanRegex` | `^CZ\d{22}$` | Same | Domestic account `^(?:\d{1,6}-)?\d{1,10}/\d{4}$` |
| `vatRates` | `{ standard: 0.21, reduced: 0.12, zeroBooks: 0.0 }` | Same | `§ 47 ZDPH` |
| `vatRegistrationThresholdsCzk` | `{ calendarYear: 2_000_000, immediate: 2_536_500 }` | Same | Next Jan 1 vs next day |
| `vatQuarterlyTurnoverLimitCzk` | `15_000_000` | Same | Legal entities still file KH monthly |
| `khDetailedThresholdGrossCzk` | `10_000` | Same | Strictly `>` CZK 10,000 incl. VAT → `A.4` / `B.2`; `≤` (or B2C) → `A.5` / `B.3` |
| `vatUnpaidClawbackMonths` | `6` | `3` | `§ 74b ZDPH` (Act 180/2026 Sb.) |
| `vatSmallBadDebt` | `{ maxGrossCzk: 10_000, overdueMonths: 6, annualPerDebtorCzk: 20_000, yearEndDeferral: true }` | `{ maxGrossCzk: 20_000, overdueMonths: 3, annualPerDebtorCzk: 100_000, yearEndDeferral: false }` | `§ 46(1)(i)` & `§ 46(9) ZDPH` |
| `vatRounding` | `"WHOLE_CZK_OR_2DP"` | Same | `§ 37 ZDPH` mathematical rounding |
| `fxRateSource` | `"CNB_DAILY"` | Same | ČNB daily rate on `DUZP`/`DPPD` |
| `citRate` | `0.21` | `0.21` | `DPPO` (investment funds `0.05`, pension `0.00`) |
| `citLossCarryforwardYears` | `5` | `5` | Carryback `2` yrs capped at `30_000_000` CZK |
| `citRdDeduction` | `{ enhancedRate: 1.50, groupCapCzk: 50_000_000, excessRate: 1.00, carryforwardYears: 5 }` | Same | Act 360/2025 Sb. |
| `citAdvanceThresholdsCzk` | `{ semiAnnualMin: 30_000, quarterlyMin: 150_000 }` | Same | 40% × 2 or 25% × 4, rounded up to CZK 100 |
| `auditExemptCategories` | `["MICRO", "SMALL"]` | Same | Act 316/2025 Sb. (`medium` begins above `120M/240M/50`) |
| `averageWageCzk` | `48_967` | `51_663` | Gov. Reg. 365/2025 Sb. |
| `minimumWageMonthlyCzk` | `22_400` | `24_900` | Hourly: `134.40` (2026) / `148.30` (2027) |
| `pitBrackets` | `[{ upToCzk: 1_762_812, rate: 0.15 }, { upToCzk: null, rate: 0.23 }]` | `[{ upToCzk: 1_859_868, rate: 0.15 }, ...]` | 36× avg. wage (monthly `146_901` / `154_989`) |
| `pitBasicCreditCzk` | `30_840` | `30_840` | `2,570` / month |
| `whtRates` | `{ standard: 0.15, nonCooperative: 0.35 }` | Same | Dividends, interest, royalties |
| `cryptoExemption` | `{ annualGrossCzk: 100_000, timeTestYears: 3, annualCapCzk: 40_000_000, excludesStablecoins: true }` | Same | Securities/shares cap abolished 2026-01-01 |
| `osvcFlatTaxBandsMonthlyCzk` | `{ band1: 9_162, band2: 16_745, band3: 27_139 }` | `{ band1: 9_661, band1EetOff: 11_061, band2: 16_745, band3: 27_139 }` | Band 1 post Act 90/2026 Sb. |
| `osvcMinMonthlyAdvancesCzk` | `{ socialMain: 5_005, socialStart: 3_575, socialSecondary: 1_574, health: 3_306 }` | Tracks `51_663` | Actual bases: `55%` social / `50%` health |
| `payrollRates` | `{ employeeSocial: 0.071, employeeHealth: 0.045, employeeTotal: 0.116, employerSocial: 0.248, employerHealth: 0.090, employerTotal: 0.338 }` | Same | Social cap `2,350,416` (`48×` avg. wage); health uncapped |
| `dppMonthlyLimitCzk` | `12_000` | `12_500` | Insurance triggers at `>=` limit |
| `dpcMonthlyLimitCzk` | `4_500` | `5_000` | Insurance triggers at `>=` limit |
| `retentionYears` | `{ accounting: 5, financialStatements: 10, vat: 10, payrollPension: 45, payrollOldAgePensioner: 10 }` | Same | `563/1991`, `235/2004`, `582/1991 Sb.` |
| `exportFormats` | `["EPO2_DPHKH1_XML", "EPO2_DPHDP3_XML", "EPO2_DPHSHV_XML", "ISDOC_6_0_2_XML", "POHODA_XML", "CZ_SEMICOLON_CSV"]` | Adds `EET_2_0`, `OSS` exports | Separate VAT/KH filing periods, `§ 76` *krátící koeficient*, *následné KH* within 5 working days, padded 10/6-digit domestic bank mod-11 check, SH codes `0/1/2/3`, CSV `;` delimiter UTF-8 BOM |
| `monthlyPayrollReport` | `"JMHZ"` (window `1..20` next month) | Same | Pre-start registration for new hires |

---

### 4.2 Worked 2026 Demo Scenario — Czech `s.r.o.` vs `OSVČ` Comparison

**Entity:** *Vltava Cloud s.r.o.* (micro/small entity, **exempt from statutory audit** under Act 316/2025 Sb., calendar year 2026, monthly VAT payer, functional currency `CZK`, single Czech-resident individual shareholder, 1 full-time employee).

#### A. Annual P&L and VAT Summary (`CZK`)

| Line Item | Net Amount (`CZK`) | VAT Rate | VAT (`CZK`) | Gross (`CZK`) | KH Section |
| --- | ---: | ---: | ---: | ---: | --- |
| **Domestic B2B Sales Invoices** (all > CZK 10k) | `5,200,000` | 21% | `1,092,000` | `6,292,000` | `A.4` (output) |
| **Software, Cloud & Equipment Purchases** (all > CZK 10k) | `−1,200,000` | 21% | `−252,000` | `−1,452,000` | `B.2` (input) |
| **Office Lease** (VAT-exempt, `§ 56a ZDPH`) | `−215,520` | Exempt | `0` | `−215,520` | — |
| **Employee Total Payroll Cost** (see B below) | `−1,284,480` | N/A | `0` | `−1,284,480` | — |
| **Pre-Tax / Taxable Profit** | **`2,500,000`** | | | | |
| **Net VAT Payable (`DPHDP3` annual sum)** | | | **`840,000`** | | `1,092,000 − 252,000` |

*Exact reconciliation:* `5,200,000 − 1,200,000 − 215,520 − 1,284,480 = 2,500,000` ✓

#### B. Employee Payroll (`CZK 80,000 / month` gross, Pink Declaration signed)

| Component | Rate | Monthly (`CZK`) | Annual (`CZK`) |
| --- | ---: | ---: | ---: |
| **Gross Salary** | | `80,000` | `960,000` |
| Employee Social Security *(6.5% pension + 0.6% sickness)* | `7.1%` | `−5,680` | `−68,160` |
| Employee Health Insurance | `4.5%` | `−3,600` | `−43,200` |
| *Gross PIT (all below `146,901/mo` threshold)* | `15.0%` | `12,000` | `144,000` |
| *Basic Taxpayer Credit (`sleva na poplatníka`)* | | `−2,570` | `−30,840` |
| **Net Monthly PIT Withheld** | | `−9,430` | `−113,160` |
| **Employee Net Take-Home Pay** | | **`61,290`** | **`735,480`** |
| Employer Social Security *(21.5% + 2.1% + 1.2%)* | `24.8%` | `+19,840` | `+238,080` |
| Employer Health Insurance | `9.0%` | `+7,200` | `+86,400` |
| **Total Employer Contributions** | `33.8%` | **`+27,040`** | **`+324,480`** |
| **Total Employer Payroll Cost** | | **`107,040`** | **`1,284,480`** |

*Check:* `61,290 + 5,680 + 3,600 + 9,430 = 80,000` ✓ · `80,000 + 27,040 = 107,040` ✓ · Total wedge = `45,750 / 107,040 = 42.74%`.

#### C. Corporate Tax (`DPPO`) & Full Dividend Extraction

| Step | Formula | Amount (`CZK`) |
| --- | --- | ---: |
| Taxable Profit (rounded down to 1,000s) | | `2,500,000` |
| **DPPO (Corporate Income Tax)** | `2,500,000 × 21%` | `−525,000` |
| **Next-Year Quarterly Advances** *(> CZK 150k)* | `ceil(525,000 × 25% / 100) × 100` | **`131,300` / qtr** |
| **Distributable Net Profit (Gross Dividend)** | `2,500,000 − 525,000` | `1,975,000` |
| **Dividend Withholding Tax (`srážková daň`)** | `1,975,000 × 15%` | `−296,250` |
| **Net Dividend to Individual Shareholder** | `1,975,000 − 296,250` | **`1,678,750`** |
| **Combined Corporate + Dividend Tax** | `525,000 + 296,250` (`32.85%` eff.) | **`821,250`** |

#### D. Equivalent 2026 `OSVČ` Comparison (Same `CZK 2,500,000` Taxable Profit)

Assume an IT consultant (`60%` free trade) with `CZK 3,700,000` gross revenue − `CZK 1,200,000` capped flat-rate expenses = **`CZK 2,500,000` tax base**:

| Item | Calculation | Amount (`CZK`) |
| --- | --- | ---: |
| PIT Band 1 (`15%`) | `1,762,812 × 15%` | `264,421.80` |
| PIT Band 2 (`23%`) | `(2,500,000 − 1,762,812) × 23%` = `737,188 × 23%` | `169,553.24` |
| Gross PIT (rounded) − Basic Credit | `433,975 − 30,840` | **`403,135`** |
| ČSSZ Social Security (`29.2%` on `55%` base) | `1,375,000 × 29.2%` *(below `2,350,416` cap)* | **`401,500`** |
| VZP Health Insurance (`13.5%` on `50%` base) | `1,250,000 × 13.5%` *(uncapped)* | **`168,750`** |
| **Total OSVČ Tax & Levies** | `403,135 + 401,500 + 168,750` (`38.94%` eff.) | **`973,385`** |
| **OSVČ Net Take-Home** | `2,500,000 − 973,385` | **`1,526,615`** |

*Comparison:* On `CZK 2,500,000` profit, **`s.r.o.` + 15% dividend leaves `CZK 152,135` more cash** (`1,678,750` vs `1,526,615`), while **`OSVČ` builds state pension + health coverage** *(the `29.2%` social rate **excludes voluntary sickness cover**)* and avoids corporate accounting overhead. **VAT note:** at **`CZK 3,700,000`** domestic turnover, the `OSVČ` **is a mandatory VAT payer** (exceeds both `CZK 2M` and `CZK 2,536,500`). Dividends alone create no health cover: a shareholder with no other insurance title owes **`OBZP` health premium `CZK 3,024 / mo`** (`13.5% × CZK 22,400`).

---

## 5. Official Sources & Verification Date

- **Verified:** **2026-12-20**
- **Finanční správa ČR (`FS ČR`):** <https://financnisprava.gov.cz>
  - MOJE daně / EPO2 Portal: <https://mojedane.gov.cz>
  - Kontrolní hlášení XML & FAQ: <https://financnisprava.gov.cz/cs/dane/dane/dan-z-pridane-hodnoty/kontrolni-hlaseni-dph/struktura-pro-podani-kontrolniho-hlaseni-xml>
  - Paušální daň 2026 & Act 90/2026 guidance: <https://financnisprava.gov.cz>
  - Functional currency accounting guidance: <https://financnisprava.gov.cz/cs/dane/danove-tiskopisy/upozorneni-k-tiskopisum/dan-z-prijmu-pravnickych-osob/upozorneni-k-tiskopisum-2024>
- **e-Sbírka (Official Czech Collection of Laws):** <https://www.e-sbirka.gov.cz>
  - Act No. `586/1992 Sb.` (Income Tax Act, `ZDP`)
  - Act No. `235/2004 Sb.` (VAT Act, `ZDPH`)
  - Act No. `563/1991 Sb.` (Accounting Act) as amended by **Act No. `316/2025 Sb.`**
  - Act No. `582/1991 Sb.` (Social Security Organization — `§ 35a` 45-year payroll retention)
  - Act No. `32/2025 Sb.` (Cryptoassets 3-year time test & CZK 100k exemption)
  - Act No. `360/2025 Sb.` (R&D 150% deduction & securities CZK 40M cap repeal)
  - Gov. Reg. No. `365/2025 Sb.` (2026 average wage `CZK 48,967`)
  - **Act No. `90/2026 Sb.`** (OSVČ 35% min social base, eff. 2026-07-01, retroactive 2026-01-01)
  - **Act No. `180/2026 Sb.`** (EET 2.0 & 2027 VAT `§ 74b`/`§ 46` amendments, eff. 2027-01-01)
- **ČSSZ (Czech Social Security Administration):** <https://www.cssz.cz> · ePortal / JMHZ: <https://eportal.cssz.cz/web/portal-en/-/services/single-monthly-employer-report> · Rates: <https://www-in.cssz.cz/web/lang/sazby-pojistneho>
- **MPSV (Ministry of Labour & Social Affairs):** <https://www.mpsv.gov.cz> · Minimum wage 2026: <https://ppropo.mpsv.cz/xviii1minimalnimzdaanejnizsiurov> · JMHZ dev docs: <https://developers.mpsv.cz/api-list/jednotne-mesicni-hlaseni-zamestnavatelu/documentation/11cd08e8-5411-4b00-9a55-117b0805b3ff>
- **VZP ČR (Public Health Insurance):** <https://www.vzp.cz>
- **MFČR (Ministry of Finance):** <https://mf.gov.cz> · E-invoicing: <https://mf.gov.cz/cs/dane-a-ucetnictvi/elektronicka-fakturace/pravni-ramce>
- **DIA (`ISDOC` 6.0.2):** <https://dia.gov.cz>
- **ČSÚ (Intrastat-CZ):** <https://csu.gov.cz>
- **ČNB (Daily FX Fixing):** <https://www.cnb.cz>
- **Obchodní rejstřík / ARES:** <https://or.justice.cz> · <https://ares.gov.cz>

---

## Independent Grok 4.7 Review Verification (2026-12-20)

All findings from the independent Grok 4.7 adversarial review were verified and incorporated into this dossier:
- ZDP `§ 4(1)` letters corrected: securities `CZK 100k` = **`§ 4(1)(t)`**, 3-yr test = **`§ 4(1)(u)`** (*kmenový list* 5 yrs), `s.r.o.` shares 5-yr test = **`§ 4(1)(q)`**; added **`§ 38v`** CZK 5M exempt-income notice.
- R&D `§ 34` clarified as **150% extra allowance on top of cost (250% total deduction)** up to CZK 50M per *odpočtový celek*, **100% above (200% total)**; old 110% uplift abolished.
- 2026 small bad-debt relief `§ 46(1)(i)` fixed (`≤ CZK 10k`, 6 mo, 2 demands, **`≤ CZK 20,000/debtor/yr` cap**, booked in last period per `§ 46(9)`); 2027 Act 180/2026 expands to `CZK 20k / 3 mo / CZK 100k` and repeals year-end deferral.
- Act 316/2025 effective dates clarified (size bands apply for **2025**; small-entity audit abolition applies for periods starting **≥ 1 Jan 2026**).
- Demo OSVČ wording corrected (`29.2%` excludes voluntary sickness cover; pension + health only), VAT-payer status clarified on `CZK 3.7M` turnover, and **`OBZP` `CZK 3,024/mo`** uninsured health premium noted.
- Missing regimes and handler specs added: *Identifikovaná osoba* (15 days / CZK 326k) & OSS/IOSS (€10k / €150), 2026 CZK 420k car VAT cap (repealed 2027) & 2027 catering non-alc drinks `21%→12%`, TP `§ 23(7)` / CFC `§ 38fa` / Exit tax `§ 23g`, *Jednatel* `§ 6(1)(c)` (`CZK 4,500` / `CZK 22,400`), disability credits (`2,520`/`5,040`/`16,140`), 2027 returning credits (student `4,020`, *školkovné* `24,900`, EET `5,000`), `§ 15` housing/DIP caps, exempt benefits (`24,483.50`/`48,967`), 14-day sick pay `60%` & Kooperativa liability insurance, 2027 DPP separate-base `§ 6(4)`, shared CZK 2M flat-expense cap, and Nessie export handler fields.
