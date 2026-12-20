# Lithuania (LT) — 2026 Commercial & Personal Financial & Tax Legislation Dossier

> **Verification Date:** 2026-12-20
> **Tax Year Covered:** 2026 (reflecting the major June 2025 Tax Reform enacted by Seimas, effective **1 January 2026**, and related 2025 reforms)
> **Scope:** Nessie CFO & Finance statutory reference and implementation specification
> **Companion Country Skills:** [SKILL.md](../../platform-skills/finance-accounting-lt/SKILL.md) · [employment.md](../../platform-skills/finance-accounting-lt/employment.md)

---

## Key 2025/2026 Tax Reform Changes at a Glance

In **June 2025**, the Lithuanian Parliament (*Seimas*) enacted a sweeping tax reform package (primarily Laws No. **XV-283, XV-284, XV-285, XV-286, XV-343, XV-344**, effective **1 January 2026**) to expand the **State Defence Fund** (*Valstybės gynybos fondas*) and restructure income, corporate, VAT, property, and excise taxation:

| Measure | Prior Rule (≤ 2024 / 2025) | **2026 Rule (Effective 1 Jan 2026)** | Statutory Reference |
| --- | --- | --- | --- |
| **Standard CIT (*Pelno mokestis*)** | 15% (≤ 2024) → 16% (2025) | **17.0%** | Law No. XV-285 |
| **Reduced SME CIT (≤ €300k revenue)** | 5% (≤ 2024) → 6% (2025) | **7.0%** (10-employee cap abolished) | Law No. XV-285 |
| **Startup 0% CIT Relief** | 1st tax period only (≤ 10 staff) | **First 2 tax periods** (≤ €300k rev., no staff cap) | Law No. XV-285 |
| **Instant Asset Depreciation** | Not available | **100% immediate write-off** (qualifying assets, 3-yr hold) | Law No. XV-285 |
| **CIT Dividend WHT (non-exempt)** | 15% (≤ 2024) → 16% (2025) | **17.0%** (tracks standard CIT; 0% EU PSD / 10%-12m) | Law No. XV-285 |
| **VAT (*PVM*) Reduced Rates** | 9% (broad) / 5% (pharma) | **9% abolished** → **12%** (hotels, transport, culture); **5%** (books & non-periodicals, pharma); **21%** (district heating, hot water, firewood) | Law No. XV-287 *(verify final e-TAR consolidated text)* |
| **VAT Small Business Scheme (SVS)** | Rolling 12-month €45k | **Calendar-year €45k LT / €100k EU-wide** (`PVM101`, eff. 1 May 2025) | VAT Law (PVMĮ) |
| **PIT (*GPM*) Progressive Brackets** | 20% ≤ 60 VDU / 32% > 60 VDU | **Unified annual base: 20% ≤ 36 VDU (€83,237.40) / 25% 36–60 VDU (€83,237.40–€138,729.00) / 32% > 60 VDU** | Law No. XV-343 |
| **Dividend GPM (Individuals)** | 15% flat | **15% flat** (excluded from progressive aggregation) | Law No. XV-343 |
| **Employer Health Insurance Cap** | Unlimited tax-free | **€350/year** tax-free cap per employee | Law No. XV-343 |
| **Real Estate Tax (*NTM*)** | €150k residential exemption | **Main residence: €450k exempt** (0.1%–1% above); **Secondary: 0%–1%** (> €50k); **Commercial: 0.5%–3% + 0.2% defence surcharge** | Law No. XV-344 |
| **Security Contribution (*Saugumo įnašas*)** | None | **NEW 10%** on non-life insurance premiums (strict natural-person MTPL carve-out; return `KIT725`) | Law No. XV-283 |
| **Sugar / Sweetened Drink Excise** | None | **€7.40/hl** (`> 2.5 g and < 8 g`/100 ml or sweeteners) · **€21.00/hl** (≥ 8 g/100 ml) | Law No. XV-286 |
| **Minimum Monthly Wage (*MMA*)** | €1,038/mo (2025) | **€1,153.00/mo** (€7.05/hr) | Gov. Resolution |
| **Annual Average Wage (*VDU*)** | €2,108.88/mo (2025) | **€2,312.15/mo** (Sodra VSD ceiling 60 VDU = **€138,729.00/yr**) | Sodra / VMI |
| **Pillar II Pension Accumulation** | Auto-enrolment (3% employee) | **Voluntary model + opt-out window (1 Jan 2026 – 31 Dec 2027)** | Pension Accumulation Law |
| **Annual Accounts Filing Deadline** | 4 mo AGM + 30 days filing | **5 months from FY end** (FYs ending ≥ 1 Jul 2026; 31 May for calendar FY) | Law No. XV-386 |

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Attribute | Value / Detail |
| --- | --- |
| **Country Name** | Republic of Lithuania (*Lietuvos Respublika*) |
| **ISO 3166-1 Codes** | Alpha-2: `LT` · Alpha-3: `LTU` · Numeric: `440` |
| **Currency** | Euro (`EUR`, `€`, ISO 4217 numeric `978`) |
| **Tax / Fiscal Year** | Individuals: calendar year (`1 Jan – 31 Dec`). Legal entities: normally calendar year (`1 Jan – 31 Dec`), or an approved 12-month financial year (max 18 months on formation/transition). |
| **Tax Authority** | State Tax Inspectorate under the Ministry of Finance — **VMI** (*Valstybinė mokesčių inspekcija prie LR finansų ministerijos*, [vmi.lt](https://www.vmi.lt/evmi/en/)) |
| **Primary Tax Portals** | **Mano VMI** (account, registrations, requests, tax payments) · **EDS** (*Elektroninio deklaravimo sistema*, return filing: FR0600, PLN204, GPM311, GPM313) · **i.MAS** (*Išmanioji mokesčių administravimo sistema*: `i.SAF`, `i.VAZ`, `i.SAF-T`, `i.EKA`) |
| **Social Insurance Agency** | State Social Insurance Fund Board — **Sodra** (*Valstybinio socialinio draudimo fondo valdyba*, [sodra.lt](https://www.sodra.lt/en/)) · Employer portal: **EDAS** |
| **Company Register & Filings** | State Enterprise Centre of Registers — **Registrų centras** ([registrucentras.lt](https://www.registrucentras.lt/en/)), Legal Entities Register (*Juridinių asmenų registras*, JAR) |
| **Statistics / Intrastat** | State Data Agency (*Valstybės duomenų agentūra*, [stat.gov.lt](https://stat.gov.lt/en/) / [osp.stat.gov.lt](https://osp.stat.gov.lt/)) |
| **Customs Authority** | Lithuanian Customs (*Lietuvos Respublikos muitinė*, [lrmuitine.lt](https://www.lrmuitine.lt/)) |
| **Official Legal Register** | Register of Legal Acts — **e-TAR** ([e-tar.lt](https://www.e-tar.lt/)) · Parliament Portal — **e-Seimas** ([e-seimas.lrs.lt](https://e-seimas.lrs.lt/)) |
| **B2G E-Invoicing Portal** | **SABIS** (replaced legacy *E.sąskaita*; Peppol BIS Billing 3.0 / EN 16931) |

### Statutory Identifiers & Validation Regexes

| Identifier | Lithuanian Name | Format & Exact Regex | Checksum / Validation Algorithm |
| --- | --- | --- | --- |
| **VAT Number** | *PVM mokėtojo kodas* | `LT` + 9 or 12 digits <br> `^LT(\d{9}\|\d{12})$` | **9 digits** (legal entities): `d9` is a weighted **Mod 11** check digit with pass-1 weights `[1,2,3,4,5,6,7,8]` (if rem=10, pass-2 weights `[3,4,5,6,7,8,9,1]`; if rem=10 → `0`). Also `d8` must equal `1`. <br> **12 digits** (temporarily registered taxpayers): `d12` is **Mod 11** check digit with pass-1 weights `[1,2,3,4,5,6,7,8,9,1,2]` (if rem=10, pass-2 weights `[3,4,5,6,7,8,9,1,2,3,4]`; if rem=10 → `0`). Also `d11` must equal `1`. |
| **Legal Entity Code** | *Juridinio asmens kodas* (JAR) | 9 digits <br> `^\d{9}$` | **Two-pass Mod 11** on digits `d1..d8` → check digit `d9`: <br>• Pass 1 weights: **`[1, 2, 3, 4, 5, 6, 7, 8]`**. If `S₁ mod 11 < 10`, `d9 = S₁ mod 11`. <br>• If `S₁ mod 11 === 10`, Pass 2 weights: **`[3, 4, 5, 6, 7, 8, 9, 1]`**. If `S₂ mod 11 < 10`, `d9 = S₂ mod 11`; else `d9 = 0`. *(Note: legacy pre-2004 codes may start with different lengths when converted to 9-digit JAR codes.)* |
| **Personal Code** | *Asmens kodas* | 11 digits (`GYYMMDDSSSC`) <br> `^[1-69]\d{10}$` | **Two-pass Mod 11** on digits `d1..d10` → check digit `d11`: <br>• `G` = gender/century (`1/2`=1800s M/F, `3/4`=1900s M/F, `5/6`=2000s M/F; `9` used in rare unknown-date edge cases). Validate `YYMMDD` calendar date (skip date validation when `G=9`). <br>• Pass 1 weights: **`[1, 2, 3, 4, 5, 6, 7, 8, 9, 1]`**. If `S₁ mod 11 < 10`, `d11 = S₁ mod 11`. <br>• If `S₁ mod 11 === 10`, Pass 2 weights: **`[3, 4, 5, 6, 7, 8, 9, 1, 2, 3]`**. If `S₂ mod 11 < 10`, `d11 = S₂ mod 11`; else `d11 = 0`. |
| **EU SME VAT ID (SVS)** | *Smulkiojo verslo schemos kodas* | `LT` + digits + `-EX` (EU SME cross-border scheme suffix) | Issued under the EU Small Enterprise VAT Scheme (effective 1 May 2025) for cross-border exemptions up to €100k EU-wide turnover. |

### Special Fiscal / Economic Regimes
- **Standard EU VAT & Customs Territory:** Mainland Lithuania is wholly inside the EU VAT and Customs Union (no territorial carve-outs).
- **Free Economic Zones (FEZ / *LEZ*):** Lithuania operates 7 Free Economic Zones (Kaunas, Klaipėda, Šiauliai, Panevėžys, Kėdainiai, Marijampolė, Akmenė). Qualifying capital investments (typically ≥ €1M, or ≥ €100k for certain service activities) benefit from **0% CIT for the first 10 tax periods**, **50% CIT reduction for the next 6 tax periods**, **0% dividend WHT** for foreign investors (non-blacklisted jurisdictions), and **0% real estate tax** within the zone.

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporate Income Tax (*Pelno mokestis*, PMĮ)

Enacted under **Law No. XV-285** (17 June 2025), effective **1 January 2026**:

| Rate / Regime | 2024 | 2025 | **2026 Rate** | Eligibility / Notes |
| --- | --- | --- | --- | --- |
| **Standard CIT Rate** | 15.0% | 16.0% | **17.0%** | Default rate for UAB, AB, MB, branches, PEs, and distributed profits/dividends at corporate level. |
| **Reduced SME Rate** | 5.0% | 6.0% | **7.0%** | Annual taxable income/revenue **≤ €300,000** (anti-splitting / connected-group test applies). Prior **10-employee headcount cap was abolished**. |
| **Small Startup 0% Relief** | 0% (yr 1) | 0% (yr 1) | **0% (first 2 tax periods)** | Newly established small entities with revenue **≤ €300,000**, natural-person shareholders only, no liquidation/reorganisation/same-activity restart for 3 years. **No 10-employee limit.** |
| **Credit Institutions Surtax** | +5% (>€2M) | +5% (>€2M) | **22.0%** (17% + 5%) | Taxable profits of banks & credit institutions exceeding €2,000,000. |
| **Commercialisation of R&D (IP Box)** | 5.0% | 6.0% | **7.0%** | Qualifying IP profits (nexus-based modified ratio) taxed at the reduced CIT rate. |
| **Agricultural Entities** | 5.0% | 6.0% | **7.0%** | > 50% income from agricultural activities (cooperatives/entities meeting criteria). |

#### Key Deductions, Incentives & Loss Rules (2026)
- **R&D 300% Super-Deduction (*Mokslinių tyrimų ir eksperimentinės plėtros lengvata*):** Eligible R&D expenses (excluding depreciation of buildings) are deducted **3× (300%)** from taxable income in the period incurred.
- **NEW 2026 Instant Depreciation (100% One-Off Write-Off):** Effective 1 January 2026, entities may immediately deduct **100%** of the acquisition cost of qualifying new/eligible fixed assets (machinery, equipment, computer hardware, software, trucks) in the year placed into service, provided the asset remains in use for **at least 3 years**. Cannot be stacked simultaneously with Investment Project Relief on the exact same asset.
- **Investment Project Relief (*Investicinio projekto lengvata*, Art. 46¹ PMĮ):** Up to **100%** reduction of taxable profits for qualifying technological renewal/investment assets (excess carried forward up to 4 subsequent tax periods).
- **Tax Loss Carryforward & Group Transfer (70% Cap):**
  - Ordinary operating tax losses carry forward **indefinitely**, but utilization is **capped at 70%** of current-year taxable profit (30% remains taxable). **Small entities paying the 7% reduced CIT rate are exempt from the 70% cap.**
  - Securities/financial-instrument losses carry forward **5 years** (offset only against securities gains).
  - **Intra-group loss transfers** (2026 tightening): capped at **70%** of the recipient's taxable profit, requiring ≥ **2/3 (66.67%)** direct/indirect holding continuity for **at least 2 years** tested on the **last day of the tax period**.
  - **No loss carryback.**
- **Pillar Two (Global Minimum Tax, 15%):** Transposed via Lithuania's Law on Ensuring a Minimum Level of Taxation of Groups of Entities. Lithuania elected the **EU Directive (EU) 2022/2523 Article 50 deferral** (available to Member States with ≤ 12 UPEs), deferring mandatory **IIR** and **UTPR** application through fiscal years beginning on or before **31 December 2029** (taking full charging effect from **2030**). Notification/information-reporting duties remain applicable for in-scope groups (≥ €750M consolidated revenue).

#### CIT Returns & Deadlines
- **Annual CIT Return (`PLN204` / `PLN204A` for non-profit):** Submitted electronically via **EDS** by **15 June** of the following year (for calendar FY 2026: **15 June 2027**). For non-calendar FYs: by the 15th day of the 6th month after FY end.
- **Advance CIT Return (`PLN203`):** Required if taxable income in the preceding tax period exceeded **€300,000**. Paid quarterly on the **15th day of the last month of each quarter** (15 Mar, 15 Jun, 15 Sep, 15 Dec). Calculations for 2026 must reflect **17%** (or 7% where applicable).
- **Final Tax Payment:** Due on the same date as `PLN204` (**15 June**).

---

### 2.2 Value Added Tax (*Pridėtinės vertės mokestis*, PVM)

#### 2026 VAT Rates (9% Tier Abolished Effective 1 Jan 2026)

| Rate | 2025 | **2026** | Qualifying Supplies |
| --- | --- | --- | --- |
| **Standard Rate** | 21% | **21%** | Most goods & services. **Newly moved from 9% → 21% eff. 1 Jan 2026:** district heating, hot water supply, and firewood/wood fuel (accompanied by targeted social heating compensations). |
| **Reduced Rate** | 9% | **12%** | **Raised from 9% → 12% eff. 1 Jan 2026 (Law No. XV-287):** hotel & tourist accommodation, regular passenger transport (bus/rail) and baggage transport, admissions to artistic & cultural institutions/events (museums, theatres, concerts). |
| **Super-Reduced Rate** | 5% | **5%** | **Cut from 9% → 5% eff. 1 Jan 2026:** printed and electronic **books and non-periodical publications**. Continues for: reimbursable pharmaceuticals/medical devices, technical aids for persons with disabilities, printed/electronic newspapers & periodicals (verify specific CN codes). |
| **Zero Rate** | 0% | **0%** | Exports outside the EU, intra-EU B2B supplies of goods, international freight/transport and directly related services (input VAT deductible). |
| **Exempt (no credit)** | — | **Exempt** | Financial & insurance services, healthcare, education, residential property rental (option to tax commercial rent), sale of used buildings > 24 months (option to tax). |

#### Registration Thresholds & Small Business Scheme (SVS)
- **Domestic Standard Registration Threshold:** **€45,000** net taxable turnover in Lithuania. Effective **1 May 2025**, tested on a **calendar-year** basis (previous OR current calendar year separately — *not* rolling 12 months).
- **EU Small Enterprise Scheme (SVS — effective 1 May 2025):**
  - Domestic Lithuanian SMEs may stay exempt in other EU Member States if **EU-wide annual turnover ≤ €100,000** and turnover in each host Member State stays below that state's national threshold (identifier carries `-EX` suffix).
  - **Special VAT Registration Triggers** (even below €45k domestic turnover): purchasing B2B reverse-charge services from abroad (e.g., Google/Meta ads, SaaS), supplying B2B services taxable in another EU Member State, or **intra-EU acquisitions of goods > €14,000/calendar year**.
  - SVS participants file event-based **`PVM101`** (due **25th** of the following month) instead of `FR0600`, **cannot deduct input VAT**, and are **exempt from `i.SAF`**.
- **Non-Established Businesses:** **€0 threshold** for domestic taxable supplies (unless reverse-charge applies).
- **EU Distance Sales / Digital B2C (OSS):** **€10,000** EU-wide threshold.

#### VAT Returns, Registers, Intrastat & FX Rules

| Obligation | Form / Portal | Period | Statutory Deadline |
| --- | --- | --- | --- |
| **Periodic VAT Return** | **`FR0600`** via **EDS** | Monthly (legal persons default); quarterly allowed on VMI approval if prior-year rev. **< €300,000** and no disqualifying EU acquisitions; half-yearly for natural persons unless assigned monthly | **25th** of the following month (filing & payment) |
| **SVS Return** | **`PVM101`** via **EDS / Mano VMI** | Event-based month (SVS participants only) | **25th** of the following month |
| **Issued & Received Invoice Registers** | **`i.SAF` XML** (`iSAF1.2`) via **i.MAS** | Monthly (independent of `FR0600` period; check empty-register obligation) | **20th** of the following month |
| **EU Recapitulative Statement** | **`FR0564`** via **EDS** | Monthly (qualifying intra-EU goods, services, triangulation) | **25th** of the following month |
| **Intrastat — Dispatches** | **`UPS-01`** via `stat.gov.lt` | Monthly above threshold: **€400,000** (statistical value > **€10,000,000**) | **10th working day** of following month |
| **Intrastat — Arrivals** | **`UPS-02`** via `stat.gov.lt` | Monthly above threshold: **€600,000** *(2027: **€3M**)* (statistical value > **€7,000,000**) | **10th working day** of following month |

- **FX Conversion:** Foreign-currency invoice amounts must be converted to `EUR` using the **official ECB daily reference rate** (or Bank of Lithuania rate) for the tax point / invoice date (previous business day's rate allowed where permitted). Retain original currency, EUR equivalent, rate source, and rate date for both `FR0600` and `i.SAF`.

---

### 2.3 Withholding Taxes (WHT)

| Payment Type | Standard Domestic WHT (2026) | EU / Treaty Exemption or Reduction |
| --- | --- | --- |
| **Dividends (Outbound to foreign entities)** | **17.0%** *(due 15th of following month; tracks standard CIT)* | **0%** if recipient holds **≥ 10%** voting shares for an uninterrupted **≥ 12 months** (non-blacklisted jurisdiction; anti-abuse rules apply). DTTs often reduce to **5%–15%**. |
| **Dividends (Inbound from LT/EEA companies)** | **0% (generally exempt)** | Dividends received by a Lithuanian entity from LT or qualifying EEA companies are generally exempt **without** a 10% / 12-month holding test (non-blacklisted / taxed-profit conditions apply). |
| **Dividends** (resident/non-resident individuals) | **15.0% flat GPM** | Withheld by the distributing Lithuanian entity (separate from progressive 20%/25%/32% GPM base). |
| **Interest** (to non-resident entities) | **10.0%** | **0%** for recipients established in the **EEA** or a **DTT country** (generally exempt domestically when certificate of residence is held), qualifying government/corporate bonds, and bank deposits. |
| **Royalties** (to non-resident entities) | **10.0%** | **0%** under the **EU Interest & Royalties Directive** (≥ 25% direct holding for ≥ 2 years between associated EU companies) or reduced under DTTs (commonly 5%–10%). |
| **Sale / Rent of Lithuanian Real Estate** (non-resident entity) | **17.0%** | Taxed at standard CIT rate on Lithuanian-situs immovable property. |
| **Supervisory Board / Management Fees** | **17.0%** (entity) / GPM (individual) | Subject to applicable DTT terms. |

---

### 2.4 Local, Property, Insurance & Excise Taxes (2026 Reforms)

1. **Real Estate Tax (*Nekilnojamojo turto mokestis*, NTM — Law No. XV-344, eff. 1 Jan 2026):**
   - **0.2% State Defence Add-On:** Applies to **all** taxable immovable property **except** Art. 6(5) primary (main) residence and Art. 6(6) individual non-commercial progressive-scale property — so it stacks on both commercial/entity property (**0.5%–3.0% + 0.2%**) and neglected property (**1.0%–5.0% + 0.2%**).
   - **Commercial & Legal-Entity-Owned Property:** Municipal rate between **0.5% and 3.0%** of cadastral/taxable value **+ 0.2%**.
   - **Neglected / Abandoned / Poorly Maintained Property:** Municipal penalty rate between **1.0% and 5.0%** **+ 0.2%**.
   - **Individuals — Primary (Main) Residence:** Exempt up to **€450,000** (higher threshold may be set by municipalities; additional reliefs for large families). Excess taxed at municipal rate **0.1% – 1.0%** (default 0.1%).
   - **Individuals — Secondary / Other Residential & Non-Commercial Property** (second homes, garages, summer houses, aggregated): **progressive marginal bands**:
     - `€0 – €50,000`: **0.0%**
     - `€50,000 – €200,000`: **0.2%**
     - `€200,000 – €400,000`: **0.4%**
     - `€400,000 – €600,000`: **0.6%**
     - `€600,000 – €1,000,000`: **0.8%**
     - `> €1,000,000`: **1.0%**
   - **Return & Payment:** Legal entities file **`KIT711`** by **15 February** of the following year (advance instalments if tax > €500).
2. **NEW Non-Life Insurance Security Contribution (*Saugumo įnašas* — Law No. XV-283, eff. 1 Jan 2026):**
   - **10.0%** contribution levied on gross written premiums for newly concluded, extended, or amended **non-life insurance contracts** where the risk is situated in Lithuania (property, KASKO, business risk, travel, etc.).
   - Proceeds fund the **State Defence Fund**.
   - **Exemptions:** mandatory motor third-party liability (**MTPL / TPVCA**) insurance **only for natural persons whose vehicle is not used in economic activity and not made available to a legal person**; life insurance; and crop/livestock insurance.
   - Administered by **VMI**; insurers declare quarterly via **`KIT725`** and remit by the **15th of the following month**.
3. **NEW Sugar / Sweetened Beverages Excise Duty (Law No. XV-286, eff. 1 Jan 2026):**
   - **€7.40 per 100 litres (€0.074/L):** beverages with **`> 2.5 g and < 8 g`** added sugar per 100 ml, OR containing **any amount of sweeteners** (even if added sugar ≤ 2.5 g/100 ml).
   - **€21.00 per 100 litres (€0.21/L):** beverages with **≥ 8.0 g** added sugar per 100 ml.
   - **Concentrates:** **€105.00 per 100 L** (liquid concentrates) · **€4.30 per kg** (dry/solid concentrates).
   - Naturally occurring sugars (milk, fresh fruit), polyols, infant formula, medical foods, and medications are exempt.
4. **Land Tax (*Žemės mokestis*):** Municipal rate **0.01% – 4.0%** of taxable land value (assessed by VMI; payable by 15 November).
5. **Road / Environmental / Traditional Excises:** Fuel, alcohol, tobacco, electricity, and natural gas excises updated periodically; CO₂/pollution taxes apply to stationary/mobile sources.

---

### 2.5 Statutory Accounting, Size Classes & Audit

- **Accounting Standards:** Lithuanian **Business Accounting Standards (VAS / *Verslo apskaitos standartai*)** for most private companies; **IFRS** mandatory for listed entities, banks, insurers, and public-interest entities (optional for others).
- **Entity Size Classes (Law on Reporting by Undertakings and Groups of Undertakings — *Įmonių ir įmonių grupių atskaitomybės įstatymas*, ĮĮGAĮ, transposing Delegated Directive (EU) 2023/2775, eff. FYs from 1 Jan 2024):**

| Category | Balance Sheet Total | Net Turnover | Avg. Employees |
| --- | --- | --- | --- |
| **Micro (*Labai mažos*)** | ≤ €450,000 | ≤ €900,000 | ≤ 10 |
| **Small (*Mažos*)** | ≤ €5,000,000 | ≤ €10,000,000 | ≤ 50 |
| **Medium (*Vidutinės*)** | ≤ €25,000,000 | ≤ €50,000,000 | ≤ 250 |
| **Large (*Didelės*)** | > €25,000,000 | > €50,000,000 | > 250 |

*(Classified when at least 2 of 3 thresholds are met/exceeded on two consecutive balance sheet dates.)*

- **Mandatory Statutory Audit Thresholds (UAB/AB):** Required when **at least 2 of 3** exceed: **Net Turnover > €3,500,000**, **Total Assets > €1,800,000**, **Average Employees > 50** (evaluated under national audit provisions — verify exact transitional alignment with revised Law on Audit of Financial Statements for FY 2026), OR always mandatory for **Public Interest Entities (PIEs)**, listed companies, state/municipal enterprises, banks, and insurers.
- **Registrų centras Filing Deadline (Law No. XV-386):** Extended to **5 months after the end of the financial year** for FYs ending **≥ 1 July 2026**, covering both AGM approval and filing with **Registrų centras** (calendar FY 2026 → **31 May 2027**).
- **Document Retention (Financial Accounting Act IX-574 & Official Retention Schedule):** **10 years** for issued and received VAT invoices (from issue date) and general accounting registers; payroll/personnel records carry separate long-term statutory retention periods (up to 50 years for certain employee records).

---

### 2.6 E-Invoicing, `i.MAS` Digital Ecosystem & `SAF-T`

| Subsystem | Scope & Mandate | Format / Schema | Timing / Trigger |
| --- | --- | --- | --- |
| **`i.SAF`** | Mandatory issued & received **VAT invoice registers** for all ordinary VAT-registered taxpayers (SVS exempt) | XML **`iSAF1.2`** via **i.MAS** | **Monthly, due 20th** of the following month |
| **`i.SAF-T` (LT)** | Standard Audit File for Tax — full general ledger, AP/AR, inventory, fixed assets, master data | XML **`i.SAF-T` v2.01 / v2.0** (Lithuanian localisation) | **On-demand upon VMI audit/request** (mandatory readiness for medium/large enterprises and qualifying revenue cohorts) |
| **`i.VAZ`** | Electronic **waybills / consignment notes** for domestic road freight movement within Lithuania | XML / portal via **i.MAS** | Prior to dispatch of goods |
| **`i.EKA`** | Smart **cash registers & fiscalisation** transmitting POS/receipt data directly to VMI | Encrypted API / fiscal module | Real-time / automated periodic push |
| **B2G E-Invoicing (`SABIS`)** | Mandatory for **all public procurement contracts** (including oral contracts; replaced legacy *E.sąskaita*) | **EN 16931** (**Peppol BIS Billing 3.0** XML / UN/CEFACT CII) | Upon invoicing public sector body |
| **B2B / B2C E-Invoicing** | Voluntary in 2026 (awaiting EU **ViDA** timeline) | Structured XML/PDF agreed between parties | — |

---

## 3. Personal Taxes

### 3.1 Tax Residency Rules
An individual is a Lithuanian **permanent tax resident** (*nuolatinis Lietuvos gyventojas*) for a calendar year if **any** of the following apply:
1. **Permanent place of residence** in Lithuania during the tax year.
2. **Centre of personal, social, or economic interests** is in Lithuania rather than abroad.
3. **183-Day Rule:** Present in Lithuania for **≥ 183 days** in that calendar year.
4. **280-Day Rule (GPMĮ Art. 4):** Present in Lithuania for **≥ 280 days** across two consecutive tax periods, with **≥ 90 days** in at least **one** of those periods (not ≥ 50 days in each year).
5. **State-Employed Citizen Abroad:** Lithuanian citizen receiving remuneration under an employment-type contract whose living costs abroad are covered by the state or municipal budget.
- Residents are taxed on **worldwide income**; non-residents are taxed only on **Lithuanian-source income**.

---

### 3.2 Personal Income Tax (*Gyventojų pajamų mokestis*, GPM — 2026 Unified Reform)

Enacted under **Law No. XV-343** (effective **1 January 2026**), Lithuania replaced its legacy dual-rate system with a **unified three-tier progressive GPM structure** anchored to the 2026 **VDU** (**€2,312.15/month**):

| Annual Combined Taxable Base | VDU Multiple | **2026 GPM Rate** |
| --- | --- | --- |
| **€0 – €83,237.40** | ≤ **36 × VDU** | **20.0%** |
| **€83,237.40 – €138,729.00** | **36 × – 60 × VDU** | **25.0%** |
| **Over €138,729.00** | **> 60 × VDU** | **32.0%** |

- **Income Aggregated into the Unified Progressive Base:** employment income (including benefits-in-kind and employer health insurance **above €350/yr**, subject to the **25% of employment income combined cap** with life/pension contributions), *individuali veikla* taxable profit (above credit zone), royalties, rental income, non-exempt capital gains (short-term securities/property disposals, crypto gains exceeding exemptions — note **15% carve-out up to 12 VDU / €27,745.80** for qualifying non-employment income streams; verify per income code in `GPM311`).
- **Additional Deduction:** **STEM scholarship deduction** up to **€2,500/year** (qualifying studies/conditions).
- **Income EXCLUDED from Aggregation (Taxed Separately at 15.0% Flat):**
  - **Dividends & distributed profits** (**15.0%**)
  - **Investment Account (*Investicinė sąskaita*) withdrawals** exceeding total contributed capital (**15.0%**)
  - **Long-term share sales** (acquired outside an investment account and held **≥ 5 years**) (**15.0%**)
  - **Stock-option shares** held **≥ 3 years** (**15.0%**)
  - Qualifying pension/life-insurance payouts meeting statutory criteria.

#### 2026 Monthly Non-Taxable Income Amount (*NPD* Formula)
Applied exclusively to employment income (annualised in `GPM311` if income varies across months):

| Monthly Gross Employment Income (`G`) | **2026 Monthly NPD Formula** |
| --- | --- |
| `G ≤ €1,153.00` (≤ MMA) | **`NPD = €747.00`** |
| `€1,153.00 < G < €2,677.49` | **`NPD = 747 − 0.49 × (G − 1,153)`** |
| `G ≥ €2,677.49` | **`NPD = €0.00`** |

*(Reduced-capacity workers qualify for fixed higher NPD tiers: €1,057 or €1,127/mo depending on participation/working capacity level.)*

#### Annual Return (`GPM311`)
- Filed via **EDS** by **1 May** of the following year (for tax year 2026: 1 May 2027 falls on a Saturday → extended to next business day **3 May 2027**).
- Payment of any balance due shares the same deadline.

---

### 3.3 Self-Employed (*Individuali veikla* & *Verslo liudijimas*)

#### *Individuali veikla pagal pažymą* (Individual Activity Certificate)
- **Expense Deduction Choice:**
  - **Flat 30% deemed expenses** (no receipts required; taxable profit = **70%** of gross revenue; **unavailable on income from an employer**), **OR**
  - **Actual documented expenses** (ledger + supporting invoices; mandatory **VSD/PSD are deductible** here, **not** voluntary 3% Pillar II).
- **2026 GPM with Tax Credit (*Pajamų mokesčio kreditas*):** Base rate is **20%**, lowered via credit for annual taxable profit ≤ €42,500:
  - **Profit ≤ €20,000/yr:** effective GPM = **5.0%** (credit = `15% × profit`).
  - **Profit €20,000 – €42,500/yr:** credit tapers linearly using the VMI formula:
    $$\text{Credit} = P \times \left(0.15 - \frac{0.15}{22{,}500} \times (P - 20{,}000)\right), \quad \text{GPM} = 0.20P - \text{Credit}$$
    *(Effective GPM rises smoothly from **5.0%** at €20,000 to **20.0%** at €42,500.)*
  - **Profit > €42,500/yr:** credit is **€0**; profit joins the unified **20% / 25% / 32%** progressive GPM base.
- **Sodra Contributions (Base = 90% of taxable profit):**
  - **VSD (Social Insurance):** **12.52%** (1st-year beginners may claim a 1-year VSD exemption under statutory conditions).
  - **PSD (Health Insurance):** **6.98%**. Mandatory monthly advance minimum = `6.98% × €1,153 = €80.48/mo` (unless already state-insured, e.g., as an employee or student). Final balance reconciled annually after `GPM311`.
  - Annual contribution ceiling: **43 VDU = €99,422.45** caps **both VSD and PSD** for self-employed individuals (90% profit base; distinct from 60 VDU employment ceiling).
  - Optional **Pillar II** (+3.0%) if enrolled (not deductible as an actual business expense).
  - **Small Partnership (*MB*) Members:** Withdrawals taxed on a **90% base**; from **1 July 2026**, combined rate **20.81%**.

#### *Verslo liudijimas* (Business Licence)
- Fixed upfront municipal fee for permitted small-scale crafts/local services.
- Revenue cap: **€50,000/year** (excess reclassified to *individuali veikla*). Fixed monthly Sodra contributions apply independently of turnover.

---

### 3.4 Employment, Minimum Wage & Social Security (*Sodra*, 2026)

#### 2026 Minimum Wage & Labour Rules
- **Minimum Monthly Wage (*MMA*):** **€1,153.00/mo** gross (up +11.1% from €1,038 in 2025).
- **Minimum Hourly Rate (*MVA*):** **€7.05/hr** gross.
- **Skilled Work Floor:** MMA applies strictly to *unskilled* work; skilled roles must be paid **above MMA**.
- **Standard Workweek:** 40 hours. Statutory annual leave starts at **20 working days** (5-day week) or **24 working days** (6-day week).
- **Pay Frequency:** At least twice monthly unless the employee requests monthly payment.
- **Employer Sick Pay:** First **2 calendar days** overlapping the employee's schedule paid by the employer; Sodra covers subsequent eligible days.
- **Employee Benefits-in-Kind:** Effective 1 Jan 2026, employer-paid supplementary health insurance is tax-free only up to **€350/year** and shares a **combined 25% of employment income cap** with employer-paid life/pension contributions (excess taxed as employment income).

#### 2026 Sodra Contribution Rates

| Component | Employee Rate | Employer Rate (Open-Ended, Gr. I) | Notes |
| --- | --- | --- | --- |
| **VSD (Pension, Sickness, Maternity)** | **12.52%** | — | Capped at **60 VDU (€138,729.00/yr)** — applies to **both employee and employer VSD** |
| **PSD (Compulsory Health Insurance)** | **6.98%** | — | **Uncapped** for employees; minimum floor **€80.48/mo** (6.98% × €1,153) |
| **Total Standard Employee Sodra** | **19.50%** | — | — |
| **Optional Pillar II Pension** | **+3.00%** | — | Voluntary; **opt-out window 1 Jan 2026 – 31 Dec 2027** (own contributions + return on all contributions paid out **tax-free**; state & pre-2019 share converted to **Sodra accounting units**). Employers keep deducting 3% until Sodra/EDAS confirms termination. |
| **Unemployment Insurance** | — | **1.31%** | **2.03%** for fixed-term contracts (part of VSD; capped at 60 VDU) |
| **Work Accident & Occ. Disease** | — | **0.14%** | Group I **0.14%**, **Group II 0.49%**, Group III **0.70%**, Group IV **1.40%** |
| **Guarantee Fund (*Garantinis fondas*)** | — | **0.16%** | **Separate from VSD** (insolvency protection; exempt: budgetary bodies) |
| **Long-Term Employment Benefit Fund** | — | **0.16%** | **Separate from VSD** (severance subsidy pool; exempt: budgetary bodies) |
| **Total Employer Sodra** | — | **1.77%** | **2.49%** fixed-term (Gr. I); open-ended **2.12%** (Gr. II), **2.33%** (Gr. III), **3.03%** (Gr. IV); fixed-term Gr. IV **3.75%** |

#### Payroll & Employment Filings
- **`1-SD` (Hiring Notice):** Submitted to Sodra **at least 1 working day before** work starts.
- **`SAM` (Monthly Social Insurance Report):** Accrued wages, VSD, PSD, and Pillar II — due **15th of the following month** (payment by 15th).
- **`GPM313` (Monthly Income Tax Declaration):** Withheld GPM (payment-date cash basis) — due **15th of the following month**.
- **`2-SD` (Termination Notice):** Due **by the next working day** after employment ends.
- **`PT`:** Insured-person data correction procedure.

---

### 3.5 Investments, Capital Gains, Crypto & DAC8 (2026)

| Asset / Income Type | Annual Exemption | **2026 Tax Rate & Regime** |
| --- | --- | --- |
| **Dividends** | None | **15.0% flat GPM** (excluded from progressive 20%/25%/32% pool). |
| **Investment Account (*Investicinė sąskaita*)** | Unlimited tax deferral while reinvested | **15.0% flat GPM** triggered *only* when cumulative withdrawals exceed cumulative deposits. Covers regulated securities, ETFs, bonds, funds (generally excludes direct/self-custodied crypto). |
| **Shares / Securities (outside IA)** | **€500/yr** net gain exemption (verify per security class) | **15.0% flat** if held **≥ 5 years** (or stock-option shares held **≥ 3 years**). Shorter holding periods: non-employment 15% up to 12 VDU (**€27,745.80**) / unified progressive **20%/25%/32%** brackets. |
| **Interest** (loans, P2P, bonds, deposits) | **€500/yr** combined annual allowance (on `GPM311`) | Excess enters non-employment / progressive GPM rules (15% carve-out up to 12 VDU where qualifying; else 20%/25%/32%). |
| **Cryptocurrency (property disposal)** | **€2,500/yr** net realised gain (other property basket, **FIFO**) | Crypto-to-fiat, **crypto-to-crypto swaps**, and spending crypto are all taxable disposals. Excess net profit above €2,500 taxed at **15%** (non-employment / progressive interaction applies for very high volumes or systematic activity). |
| **Real Estate Disposal** | Exempt if held **≥ 5 years** *(transition governed by **year of receipt** of proceeds)*, or primary residence held **≥ 2 years** (or reinvested within 1 yr) | Taxable gain included in non-employment / progressive GPM base (**15% up to 12 VDU / €27,745.80**, then progressive). |
| **DAC8 / CARF (Crypto Reporting)** | — | **Effective 1 Jan 2026:** EU **DAC8** directive mandates Crypto-Asset Service Providers (CASPs) to collect and report user balances and transactions automatically to VMI. |

---

### 3.6 Wealth, Property & Inheritance Tax

- **Wealth Tax:** Lithuania has **no general net wealth tax** (only progressive **NTM** Real Estate Tax — see §2.4).
- **Inheritance Tax (*Paveldimo turto mokestis*):**
  - **0% (Fully Exempt):** Spouses, children/adopted children, parents/adoptive parents, grandparents, grandchildren, siblings, and guardians/wards — **no value cap**.
  - **Non-Exempt Heirs** (distant relatives, unmarried partners, unrelated persons):
    - Taxable value **≤ €3,000:** **0% (exempt)**
    - Taxable value **≤ €150,000:** **5.0%**
    - Taxable value **> €150,000:** **10.0%**
  - Residents taxed on worldwide estate; non-residents only on Lithuanian immovable property and registrable movable property (e.g., vehicles).

---

### 3.7 Expat & Relocation Rules
- **No Special Flat Expat Tax Regime:** Lithuania does not offer a blanket percentage-based expat tax regime (like NL 30% or IT impatriate). Tax incentives instead run through **Startup Visa / EU Blue Card**, **0% CIT startup relief (2 years)**, and **FEZ incentives**.
- **Stock Option Relief:** Shares acquired under approved employee stock option plans and held **≥ 3 years** are exempt from employment GPM/Sodra at exercise and taxed only at **15% flat** on capital gain upon sale.
- **Double Tax Relief:** Lithuania has **55+ Double Tax Treaties**; foreign tax credits and exemption-with-progression methods apply via `GPM311`.

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 Parameter Table for `LtCountryFinanceHandler`

| Config Key | Type / Format | 2026 Value | Notes |
| --- | --- | --- | --- |
| `countryCode` | `string` | `"LT"` | ISO 3166-1 alpha-2 |
| `currency` | `string` | `"EUR"` | ECB reference FX source |
| `fiscalYearDefault` | `string` | `"01-01..12-31"` | Annual accounts due within **5 months** (`05-31`) |
| `vatIdRegex` | `RegExp` | `/^LT(\d{9}\|\d{12})$/` | + Mod 11 two-pass checksum; `d8=1` (9-digit) or `d11=1` (12-digit) |
| `companyIdRegex` | `RegExp` | `/^\d{9}$/` | JAR *Juridinio asmens kodas*, Mod 11 weights `[1..8]` / `[3..9,1]` |
| `personalIdRegex` | `RegExp` | `/^[1-69]\d{10}$/` | *Asmens kodas*, calendar check (skip when `G=9`) + Mod 11 weights `[1..9,1]` / `[3..9,1,2,3]` |
| `pvmRates` | `number[]` | `[21, 12, 5, 0]` | **9% deprecated from `2026-01-01`** (preserve `9` only for historical pre-2026 credits/invoices!) |
| `pvmThresholdDomestic` | `number` | `45000` | Calendar-year basis (not rolling 12m) |
| `pvmThresholdEuSme` | `number` | `100000` | SVS scheme (`-EX` suffix, `PVM101` return, no `i.SAF`) |
| `pvmThresholdEuAcq` | `number` | `14000` | Intra-EU goods acquisition trigger |
| `pvmQuarterlyRevLimit` | `number` | `300000` | Prior-year revenue cap for optional quarterly `FR0600` |
| `citStandardRate` | `number` | `0.17` | Raised `0.15 → 0.16 (2025) → 0.17 (2026)` |
| `citSmeRate` | `number` | `0.07` | Raised `0.05 → 0.06 (2025) → 0.07 (2026)`, revenue ≤ `300000` |
| `citStartupYears` | `number` | `2` | 0% CIT for first 2 tax periods (revenue ≤ `300000`) |
| `citLossCapRatio` | `number` | `0.70` | Exempt for 7% SME entities |
| `citRAndDMultiplier` | `number` | `3.0` | 300% super-deduction |
| `whtDividendStandard` | `number` | `0.17` | 0% EU PSD / ≥10% for ≥12 months |
| `whtInterestStandard` | `number` | `0.10` | 0% EEA / DTT |
| `whtRoyaltyStandard` | `number` | `0.10` | 0% EU IRD / DTT |
| `vduMonthly` | `number` | `2312.15` | 2026 annual average wage benchmark |
| `mmaMonthly` | `number` | `1153.00` | Hourly MVA: `7.05` |
| `npdFormula` | `fn(gross)` | `g <= 1153 ? 747 : Math.max(0, 747 - 0.49 * (g - 1153))` | Phases out at `2677.49` |
| `gpmBrackets` | `Array` | `[{ upTo: 83237.40, rate: 0.20 }, { upTo: 138729.00, rate: 0.25 }, { upTo: null, rate: 0.32 }]` | `36 × VDU` / `60 × VDU` |
| `gpmDividendFlat` | `number` | `0.15` | Excluded from progressive aggregation |
| `gpmHealthInsTaxFreeCap` | `number` | `350.00` | Annual employer-paid cap (+ 25% of employment income combined cap w/ life/pension) |
| `sodraEmployeeVsd` | `number` | `0.1252` | Capped at `60 × VDU = 138729.00` (both employee & employer VSD) |
| `sodraEmployeePsd` | `number` | `0.0698` | **Uncapped** for employees; min monthly PSD `80.48`; self-employed capped at `43 × VDU = 99422.45` |
| `sodraEmployeePillar2` | `number` | `0.03` | Optional; opt-out window `2026-01-01..2027-12-31`; stop only on EDAS confirmation |
| `sodraEmployerOpenGr1` | `number` | `0.0177` | `0.0131 + 0.0014 + 0.0016 + 0.0016` (`0.0249` fixed-term; Gr. II `0.0049`, III `0.0070`, IV `0.0140`) |
| `insuranceSecurityLevy` | `number` | `0.10` | Law No. XV-283 non-life insurance premiums (strict natural-person MTPL exempt; `KIT725` quarterly) |
| `intrastatThresholds` | `object` | `{ dispatch: 400000, arrival: 600000, arrival2027: 3000000, statDispatch: 10000000, statArrival: 7000000 }` | `UPS-01` / `UPS-02`, 10th working day |
| `exportDialects` | `object` | `{ isaf: "iSAF1.2 XML", saft: "i.SAF-T LT v2.01 XML", b2g: "Peppol BIS 3.0 / EN 16931 (SABIS)" }` | `i.SAF` monthly due 20th; `FR0600`/`FR0564` due 25th; `SAM`/`GPM313` due 15th |

#### Key `i.SAF XML` & `i.SAF-T XML` Export Dialect Notes
- **`i.SAF` (`iSAF1.2` XML):** Must split into `<SalesInvoices>` and `<PurchaseInvoices>` with `<Header>` (`FileDescription`, `RegistrationNumber` = 9-digit JAR code, `SelectionCriteria`, `PartNumber`/`TotalParts`). Every invoice line group carries a VMI **PVM tax code** per the **16 Dec 2025 VMI classifier (eff. 1 Jan 2026)**: `PVM1` = 21% standard, `PVM2` = 9% *(historical, through 31 Dec 2025 only)*, `PVM3` = 5%, **12% = `PVM58` (domestic services), `PVM59` (private use), `PVM60` (foreign supplier RC)** *(NOT `PVM4`)*; **`PVM5` = exempt** (Arts. 20–33 / 112, *not* 0% export); **export of goods = `PVM12`**; intra-EU goods = `PVM13`; domestic 21% RC = `PVM25`. Cross-check totals against `FR0600` (explain excluded items like customs imports).
- **`i.SAF-T` (LT `v2.01`):** Full OECD SAF-T localised schema: `Header`, `MasterFiles` (`GeneralLedgerAccounts`, `Customers`, `Suppliers`, `TaxTable`, `Products`, `Assets`), `GeneralLedgerEntries`, `SourceDocuments` (`SalesInvoices`, `PurchaseInvoices`, `Payments`, `MovementOfGoods`). Validate against VMI XSD prior to delivery.
- **Historical Tax-Point Guardrail:** Credit notes issued in 2026 referencing a **2025 invoice** charged at 9% PVM **must preserve the original 9% rate and historical tax code** — never blindly remap to 12% or 21%.

---

### 4.2 Complete 2026 Worked Demo Scenario

**Entity:** UAB „Baltijos Sprendimai“ (calendar FY 2026, > 2 years old, ordinary VAT-registered, open-ended employee contract, Group I accident risk, legal reserve already fully funded).

#### A. Revenue, Operating Costs & VAT (`FR0600` Annual Aggregate)
- **Net domestic B2B service revenue (ex-PVM):** **€200,000.00** (qualifies for SME 7% CIT in Case 1 because ≤ €300,000)
  - Output PVM (21%): **€42,000.00** → Total invoiced: **€242,000.00**
- **Operating expenses (ex-PVM):**
  - Gross employee salary (12 × €3,500.00): **€42,000.00** (no PVM)
  - Employer Sodra (1.77% × €42,000.00): **€743.40** (no PVM)
  - Other taxable business costs (SaaS, rent, accounting, 21% PVM): **€57,256.60**
    - Input PVM (21% × €57,256.60): **€12,023.89**
- **Net PVM Payable to VMI (`FR0600` sum):** `€42,000.00 − €12,023.89 = ` **`€29,976.11`**
- **Pre-Tax Accounting / Taxable Profit:** `€200,000.00 − (€42,000.00 + €743.40 + €57,256.60) = ` **`€100,000.00`**

#### B. Payroll Breakdown (1 Employee, Gross €3,500.00/mo, Open-Ended, Group I)

| Line Item | Monthly (€) | Annual (€) | Rate / Rule |
| --- | --- | --- | --- |
| **Gross Salary** | **3,500.00** | **42,000.00** | > MMA (€1,153); ≤ 36 VDU (€83,237.40) |
| **NPD Allowance** | 0.00 | 0.00 | Gross €3,500 ≥ phase-out €2,677.49 |
| **GPM Withholding (`GPM313`)** | −700.00 | −8,400.00 | 20.00% × €3,500.00 |
| **Employee Sodra — VSD** | −438.20 | −5,258.40 | 12.52% × €3,500.00 |
| **Employee Sodra — PSD** | −244.30 | −2,931.60 | 6.98% × €3,500.00 |
| **Total Employee Sodra** | **−682.50** | **−8,190.00** | **19.50%** |
| **Net Pay (No Pillar II)** | **2,117.50** | **25,410.00** | — |
| *Optional Pillar II Pension (if enrolled)* | *−105.00* | *−1,260.00* | *3.00% (Net becomes €2,012.50/mo)* |
| **Employer Sodra — Unemployment** | +45.85 | +550.20 | 1.31% (open-ended) |
| **Employer Sodra — Accident (Gr. I)** | +4.90 | +58.80 | 0.14% |
| **Employer Sodra — Guarantee Fund** | +5.60 | +67.20 | 0.16% |
| **Employer Sodra — Long-Term Benefit** | +5.60 | +67.20 | 0.16% |
| **Total Employer Sodra (`SAM`)** | **+61.95** | **+743.40** | **1.77%** |
| **Total Employer Payroll Cost (CTC)** | **3,561.95** | **42,743.40** | Tax wedge (excl. Pillar II): **40.55%** |

#### C. Corporate Income Tax on €100,000.00 Profit + 100% Dividend to LT Resident Individual

| Metric | Case 1: **SME CIT (7%)** *(rev. ≤ €300k)* | Case 2: **Standard CIT (17%)** *(rev. > €300k / group)* |
| --- | --- | --- |
| **Taxable Profit** | €100,000.00 | €100,000.00 |
| **CIT (`PLN204`, due 15 Jun 2027)** | **€7,000.00** (7.0%) | **€17,000.00** (17.0%) |
| **Distributable Profit (Gross Dividend)** | **€93,000.00** | **€83,000.00** |
| **Dividend GPM Withheld (15% flat)** | **€13,950.00** | **€12,450.00** |
| **Net Cash to Individual Shareholder** | **€79,050.00** | **€70,550.00** |
| **Combined Effective Tax Rate (CIT + GPM)** | **20.95%** (`€20,950 / €100,000`) | **29.45%** (`€29,450 / €100,000`) |

*If the sole shareholder is also the €42,000/yr employee: the dividend is **excluded** from the unified 20%/25%/32% GPM base, so the salary remains wholly inside the **20%** bracket (below 36 VDU = €83,237.40).*

---

## 5. Official Sources & Verification Date

> **Verified:** **2026-12-20**

### Primary Lithuanian Authorities & Statutory Portals
- **VMI (State Tax Inspectorate):** [vmi.lt/evmi/en](https://www.vmi.lt/evmi/en/) · [VAT Rates & Effective Dates](https://www.vmi.lt/evmi/pvm-tarifai?lang=en) · [Ordinary & SVS VAT Obligations](https://www.vmi.lt/evmi/pagrindines-prievoles-tapus-pvm-moketoju)
- **VMI `i.MAS` / `i.SAF` / `i.SAF-T`:** [i.SAF Deadlines](https://www.vmi.lt/evmi/i.saf-registru-teikimo-terminai) · [Data Submission & Corrections](https://www.vmi.lt/evmi/duomenu-teikimas-tikslinimas) · [FR0600 Cross-Checks](https://www.vmi.lt/evmi/aktualus-klausimai-del-pvm-deklaracijos-fr0600-vertinimo) · [VMI SAF-T](https://www.vmi.lt/evmi/saf-t1)
- **VMI Returns & Security Contribution:** [Annual CIT Return `PLN204`](https://www.vmi.lt/evmi/pelno-mokescio-deklaravimas) · [Monthly Income Tax `GPM313`](https://www.vmi.lt/evmi/m%C4%97nesin%C4%97-pajam%C5%B3-deklaracija-gpm313-1) · [Security Contribution (`Saugumo įnašas`)](https://www.vmi.lt/evmi/saugumo-inasas)
- **Sodra (Social Insurance):** [2026 Employer Contribution Rates & VDU](https://www.sodra.lt/nuo-2026-m-sausio-1-d-taikomi-sodros-imoku-tarifai-turintiems-samdomu-darbuotoju?lang=lt) · [Hiring, Reporting (`1-SD`, `2-SD`, `SAM`) & Rates](https://www.sodra.lt/imokos/idarbinimas-pranesimai-imokos-ir-tarifai) · [Self-Employed Sodra](https://www.sodra.lt/en/) · [PT Correction Instructions](https://sodra.lt/formos-ir-sablonai/pt-prasymo-patikslinti-duomenis-pildymas-ir-pateikimas/pt-pranesimu-pildymo-instrukcija)
- **Ministry of Social Security & Labour / Labour Inspectorate:** [2026 Minimum Wage MMA (€1,153 / €7.05)](https://socmin.lrv.lt/lt/veiklos-sritys/darbo-rinka-uzimtumas/darbo-teise/darbo-apmokejimas/) · [VDI Remuneration Rules](https://vdi.lrv.lt/en/posting-of-workers/remuneration/?lang=en)
- **Registrų centras & Legal Register:** [Registrų centras](https://www.registrucentras.lt/en/) · [Financial Accounting Act IX-574](https://e-seimas.lrs.lt/portal/legalAct/lt/TAD/TAIS.154657/asr) · [Official Retention Schedule](https://e-tar.lt/rs/actualedition/TAR.11379DB2A362/rZkJePVNLm/) · [e-TAR Register of Legal Acts](https://www.e-tar.lt/)
- **State Data Agency (Intrastat 2026):** [stat.gov.lt Intrastat Thresholds](https://stat.gov.lt/en/)
- **EU / Authoritative Secondary Summaries:** [PwC Worldwide Tax Summaries — Lithuania](https://taxsummaries.pwc.com/lithuania) · [KPMG Lithuania Tax News (June 2025 Reform)](https://kpmg.com/lt/en/) · [EU Commission Delegated Directive (EU) 2023/2775](https://eur-lex.europa.eu/eli/dir_del/2023/2775/oj) · [EU DAC8 Directive](https://taxation-customs.ec.europa.eu/taxation/tax-transparency-cooperation/administrative-cooperation-and-mutual-assistance/dac8_en)

---

## Independent Grok 4.7 Review Verification (2026-12-20)

All independent review corrections and additions applied and Python-verified:
- **Residency & IDs:** GPMĮ Art. 4 280-day test corrected to **≥ 90 days in one** of the two consecutive tax periods + 5th state-employed citizen test; personal-code regex updated to `^[1-69]\d{10}$`.
- **`i.SAF` classifier (16 Dec 2025 VMI, eff. 1 Jan 2026):** Replaced `PVM4` with `PVM58`/`PVM59`/`PVM60` (12%); corrected `PVM5` to exempt (Arts. 20–33/112), `PVM12` export of goods, `PVM13` intra-EU goods, `PVM25` domestic 21% RC; cited Law No. XV-287 (with e-TAR note) and removed "sporting" from 12% PVM scope.
- **Sodra & self-employed:** 60 VDU (`€138,729.00`) covers **both employee & employer VSD**; employee PSD 6.98% **uncapped**; Guarantee/Long-Term funds separate from VSD; Accident Gr. II = **0.49%** (I 0.14%, III 0.70%, IV 1.40%; open-ended totals 1.77%/2.12%/2.33%/3.03%); self-employed **43 VDU (`€99,422.45`)** caps both VSD and PSD; MB members 90% base / **20.81%** from 1 Jul 2026; 30% deemed-cost & actual-expense deductibility clarifications.
- **Property, security levy, excise & filings:** NTM +0.2% defence add-on stacks on neglected property (all except Arts. 6(5) & 6(6)); strict MTPL natural-person carve-out + `KIT725` quarterly by 15th; sugar thresholds `> 2.5 g and < 8 g` / `≥ 8.0 g`; outbound vs inbound corporate dividend rows split; Intrastat 10th working day (2027 arrivals €3M); Law XV-386 5-month rule for FYs ending ≥ 1 Jul 2026.
- **Personal additions:** €350 health-insurance cap + 25% combined employment-income cap; Pillar II opt-out window (1 Jan 2026–31 Dec 2027) tax-free payout mechanics; STEM scholarship €2,500/yr; loss-transfer holding test on last day of tax period; property-gain 5-yr transition by year of receipt + 15% up to 12 VDU (`€27,745.80`).
