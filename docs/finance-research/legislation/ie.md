# Ireland (IE) — 2026 Commercial & Personal Financial and Tax Legislation Dossier

> **Prepared for:** Nessie CFO & Finance (`IeCountryFinanceHandler`)
> **Verification date:** 20 December 2026
> **Legislative baseline:** Taxes Consolidation Act 1997 (TCA 1997), Value-Added Tax Consolidation Act 2010 (VATCA 2010), Companies Act 2014 (as amended by S.I. No. 301/2024), **Finance Act 2025 (No. 18 of 2025)** implementing Budget 2026, and **Budget 2027 (6 October 2026) / Finance (No. 2) Bill 2026** *(pending enactment as of 18 December 2026)* measures taking effect in late 2026 or 1 January 2027.
> **Existing country skill references:** [SKILL.md](../../platform-skills/finance-accounting-ie/SKILL.md) · [employment.md](../../platform-skills/finance-accounting-ie/employment.md)

Where a rate changed mid-year in 2026 (e.g., 9% hospitality VAT on 1 July 2026, PRSI +0.15% on 1 October 2026, CGT 33% → 31% on 7 October 2026) or is legislated for 1 January 2027 via Budget 2027, both dates and rates are explicitly stated.

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Field | Value / Specification |
| --- | --- |
| **ISO 3166-1 alpha-2 / alpha-3** | `IE` / `IRL` (EU Member State, Eurozone) |
| **Currency** | Euro (`EUR`, `€`, minor unit 2 decimals) |
| **Personal tax year (PIT)** | Calendar year: `1 January – 31 December` |
| **Corporate tax year (CIT)** | Company accounting period (max 12 months; most align to calendar year) |
| **Tax & customs authority** | **Office of the Revenue Commissioners (Revenue)** — <https://www.revenue.ie/> |
| **Mandatory e-filing portal** | **Revenue Online Service (ROS)** (business/self-assessed) · **myAccount** (PAYE individuals) |
| **Company registry** | **Companies Registration Office (CRO)** — <https://www.cro.ie/> (CORE portal) |
| **Social insurance / payroll authority** | **Department of Social Protection (DSP)** (PRSI / SW14) · **NAERSA** (MyFutureFund auto-enrolment) |
| **Labour regulator** | **Workplace Relations Commission (WRC)** — <https://www.workplacerelations.ie/> |
| **EU VAT ID format** | `IE` + 8 or 9 chars (mod-23 check digit): old `IE1234567A`, new `IE1234567AA` / `IE1234567AW`, or legacy `IE1A12345A` |
| **EU VAT regex (exact)** | `^IE(\d{7}[A-W]{1,2}|\d[A-Z+*]\d{5}[A-W])$` *(national form omits `IE` prefix)* |
| **CRO Company Number format** | Strictly numeric, unpadded (legacy 4–5 digits; modern 6 digits; future 7-digit ready) |
| **CRO Number regex** | `^[0-9]{4,7}$` *(canonical modern Irish Ltds: 5–6 digits; no `IE` prefix or check digit)* |
| **PPSN (Personal Public Service Number)** | 7 digits + 1 check letter (`A–W`, mod-23) + optional 2nd letter (`A–I` / `W` / `H` / `T` etc., post-2013 new format) |
| **PPSN regex (exact)** | `^\d{7}[A-W]{1,2}$` *(validate check digit with mod-23 where `A=1..W=23`, `W=0` in legacy weight)* |
| **Tax Reference Number (TRN)** | Individuals use PPSN; companies use 7 digits + 1–2 letters (same shape as national VAT/CT number) |
| **IBAN format** | `IE` + 2 check digits + 4-char BIC bank code + 6-digit sort code + 8-digit account (`IE\d{2}[A-Z]{4}\d{14}`, 22 chars) |
| **Default VAT FX source** | **Central Bank of Ireland** daily selling rate when invoice is due to be issued (unless alternative consistent method agreed with Revenue) |

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporation Tax (CIT) — 2026 Rates & Regimes

| Tax / Regime | 2026 Rate / Rule | Effective Notes & Thresholds |
| --- | --- | --- |
| **Trading income (standard)** | **12.5%** | Active Irish trading profits (Case I); unchanged for SMEs and non-Pillar-Two groups. |
| **Pillar Two global minimum tax** | **15%** (QDMTT / IIR / UTPR) | Applies to MNE & large domestic groups with consolidated annual revenue **≥ €750 million** in ≥ 2 of the preceding 4 fiscal years. QDMTT ensures low-taxed Irish profits are topped up domestically. |
| **Passive / non-trading income** | **25%** | Case III/IV/V (rental, interest, foreign income, royalties not from trade, certain land-dealing/mining/petroleum). |
| **Corporate Capital Gains (non-dev land)** | **33%** (1 Jan – 6 Oct 2026) → **31%** (from **7 Oct 2026**) | Adjusted gain mechanism converts CGT liability to equivalent 12.5% CT base (ratio `33/12.5 = 2.64` pre-7 Oct; `31/12.5 = 2.48` from 7 Oct 2026, Budget 2027). |
| **Corporate Capital Gains (development land)** | **33%** | Excluded from Budget 2027 cut; remains **33%** throughout 2026+. |
| **R&D Tax Credit (Finance Act 2025 ss.766C/766D)** | **35%** *(increased from 30%)* | Applies where **specified return date ≥ 23 September 2027** (not strictly APs starting ≥ 1 Jan 2026 — short 2026 accounting periods remain **30%**). Refundable in 3 annual instalments; Year-1 payment threshold raised from €75,000 → **€87,500**. Simplified **95% rule**: 100% of an employee's emoluments qualify if ≥ 95% of time is spent on R&D. |
| **Knowledge Development Box (KDB)** | **10%** effective CT rate | Qualifying patented inventions & copyrighted software under OECD modified nexus formula. |
| **s.486C Start-Up Relief & KEEP** | **CT relief / share-option relief** | Finance Act 2025 / Finance (No. 2) Bill 2026 extend **s.486C** (3-year start-up CT relief) and **KEEP** (Key Employee Engagement Programme) regimes. |
| **Foreign Dividend Participation Exemption** | **Exempt** (opt-in election) | Introduced effective 1 Jan 2025; broadened by Finance Act 2025: group restructuring look-back cut from 5 → **3 years**, internal Irish affiliate restructurings permitted, extended to certain non-treaty jurisdictions suffering non-refundable WHT. |
| **Close company surcharge — investment/rental (s.440)** | **20%** | On undistributed after-tax passive/estate/investment income of a close company (≤ 5 participators) not distributed within **18 months** of period end. |
| **Close company surcharge — professional services (s.441)** | **15%** on **50%** of undistributed service income | Applies to close companies deriving main income from professions/professional services; **no 50% safe harbour** (retaining 100% of €87,500 triggers 15% × €43,750 = **€6,562.50**, subject to statutory €2,000 de minimis). Effective **7.5%** extra on retained professional trading profits after 18 months. |
| **Substantial Shareholding Exemption (SSE)** | **0% CGT** | Disposal of qualifying ≥ 5% equity stake held continuously ≥ 12 months in trading company/group (EU/DTA resident). |
| **CT1 & iXBRL Filing Deadline** | **9 months** from accounting period end (ROS: **23rd day** of 9th month) | Late filing triggers 5% (≤ 2 months) or 10% (> 2 months) surcharge (caps €12,695 / €63,485) plus loss restrictions. iXBRL accounts/computations mandatory via ROS (small companies get brief optional 3-month iXBRL filing grace if CT1 + tax filed on time). |
| **Preliminary Tax (2026 vs 2027)** | **Small company** (2026 prior-year CT ≤ **€200,000**; raised to **€350,000** for APs starting ≥ 1 Jan 2027 under Finance (No. 2) Bill 2026): 1 instalment due **month 11 / 23rd** (lower of 100% prior year or 90% current year). **Large company**: 2 instalments — **month 6** (**45%** current year or 50% prior year) & **month 11** (**90%** cumulative current year), 23rd day; balance due on CT1 date. | First-year start-ups below the relevant threshold are exempt from preliminary tax. Finance (No. 2) Bill 2026 adds a **2027 top-up safe harbour**: pay ≥ **80%** by deadline and top up to **100%** within **4 months post-period-end** without interest. |

### 2.2 Value-Added Tax (VAT) — 2026 Rates, Thresholds & Returns

| VAT Rate | 2026 Scope & Legislative Status |
| --- | --- |
| **23%** (Standard) | General goods & services, professional/SaaS/B2B services, **alcohol, soft drinks, bottled water, sports drinks, vegetable juices**, **hotel meeting room hire** (moved to 23% on 1 Jan 2026). |
| **13.5%** (Reduced) | Construction (non-apartment residential), repair/cleaning/maintenance, **hotel & guest accommodation** (stays at 13.5%), fuel/coal, veterinary services. |
| **9%** (Second Reduced) | **(1) Food-led hospitality & hairdressing (from 1 July 2026):** restaurant, catering, hot takeaway food, and hairdressing (reinstated from 13.5% under Budget 2026 / Finance Act 2025). **(2) New apartments & student accommodation:** temporary 9% rate from **8 Oct 2025** (extended 26 Nov 2025 to qualifying apartment construction/student accommodation) until **31 Dec 2030**. **(3) Gas, electricity & EV charging:** 9% extended through **31 Dec 2030**. |
| **4.8%** (Livestock) | Supply of qualifying livestock (cattle, sheep, pigs, deer, etc.), greyhounds, and hire of horses. *(Note: the **farmers' flat-rate VAT addition** for unregistered farmers is separate: **5.1% in 2025 → 4.5% in 2026 → 4.8% from 1 Jan 2027**.)* |
| **0%** (Zero) | Most staple food & drink, oral medicines, children's clothing/footwear (≤ age 10/11 sizes), printed/electronic books, intra-EU B2B supplies (with valid partner VAT ID), exports outside EU. |
| **Exempt** | Financial/insurance services, medical/dental, education, most residential lettings, postal services (no input VAT recovery). |

**Registration Thresholds (Calendar-Year Basis since 1 Jan 2025):**
- **Services only:** **€42,500**
- **Goods only** (or mixed where ≥ 90% of turnover is goods): **€85,000**
- **Intra-EU acquisitions (goods):** **€41,000** · **Distance sales / B2C EU OSS:** **€10,000** EU-wide
- **EU VAT SME Scheme (effective 1 Jan 2025):** Irish businesses with total EU-wide annual turnover **≤ €100,000** may claim domestic VAT exemption in other participating EU Member States (subject to each host state's national cap) without local VAT registration.

**VAT Returns & Statutory Deadlines:**
- **VAT3 (default bi-monthly):** Jan–Feb, Mar–Apr, May–Jun, Jul–Aug, Sep–Oct, Nov–Dec (4- or 6-month available by annual liability; monthly requires Revenue authorisation, typically regular repayment traders).
  - **Boxes:** `T1` (output VAT due), `T2` (deductible input VAT), `T3` (net payable) / `T4` (net repayable), `E1`/`E2` (intra-EU goods), `ES1`/`ES2` (intra-EU services), `PA1` (postponed accounting customs import value + VAT in T1/T2).
  - **Deadline:** **19th** of following month (paper/statutory); **23rd** of following month via **ROS**.
  - **Amendments:** VAT3 **Additional** period in ROS once original return is processed (allow ~3 working days).
- **RTD (Return of Trading Details):** Mandatory annual statistical breakdown by VAT rate (net sales, goods for resale, other purchases, EU/non-EU). Typically filed by **23 January** via ROS (within 23 days of accounting year-end / final VAT3 period). **2026 rule:** must support **dated rate splits pre- vs post-1 July 2026** for food-led hospitality & hairdressing (13.5% → 9%).
- **VIES (EC Sales List):** Monthly (or quarterly if qualifying goods ≤ €50,000/qtr; services always quarterly/monthly option) due **23rd** of following month via ROS.
- **Intrastat (VIMA):** Required when annual intra-EU goods trade exceeds **€750,000** for **Arrivals** OR **€750,000** for **Dispatches** (tested independently); monthly return due **23rd** of following month via ROS. **Extra statistical-value fields** required above **€5,000,000** (Arrivals) / **€34,000,000** (Dispatches).
- **FX rule:** Issued invoices use **Central Bank of Ireland** selling rate on the date invoice is due to be issued (retain rate, date, source, and foreign-currency amount fields for audit/export).

### 2.3 Withholding Taxes (WHT) & Outbound Payments

| Payment Type | Standard Rate | Key Domestic / EU / Treaty Exemptions |
| --- | --- | --- |
| **Dividend Withholding Tax (DWT)** | **25%** | Exempt for qualifying corporate shareholders resident in EU/EEA/DTA countries (with DWT exemption declaration), Irish-resident companies, pension schemes, and charities. DWT return & remittance due **14th** of following month via ROS. |
| **Yearly Interest WHT** | **20%** | Broad domestic exemptions: EU/DTA corporate recipients, banks in ordinary course of business, quoted Eurobonds, wholesale debt instruments. Short interest (< 1 yr) normally exempt unless caught by defensive measures. |
| **Patent Royalties WHT** | **20%** | Exempt under EU Interest & Royalties Directive (≥ 25% holding) or DTA/domestic qualifying company rules. Non-patent commercial/software copyright royalties generally **0% WHT** (outside defensive measures). |
| **Outbound Payments Defensive Measures** *(Part 33, Ch. 5 TCA 1997; effective **1 Apr 2024**)* | **25%** distributions / **20%** interest & royalties | Disapplies domestic WHT exemptions on payments by Irish companies/branches to **associated entities** (> 50% control or definite influence) in **specified territories** (EU Annex I non-cooperative list or 0%/no-tax jurisdictions). Covers short interest & broader IP royalties. Carve-outs apply where payment is taxed under CFC or Pillar Two GloBE rules. |
| **Relevant Contracts Tax (RCT)** | **0% / 20% / 35%** | Construction, forestry, meat processing subcontracting (real-time eRCT deduction authorisation via ROS). |
| **Professional Services Withholding Tax (PSWT)** | **20%** | Accountable persons (State bodies/public agencies) deduct 20% on payments for qualifying professional services via **ePSWT** (`F30` monthly payment notification / `F35` annual return). Creditable against CT/IT. |

### 2.4 Local & Transaction Taxes

- **Commercial Rates:** Levied annually by local city/county councils on occupiers of commercial/industrial property: `Rates = Rateable Valuation (Tailte Éireann) × Annual Rate on Valuation (ARV)` (ARV typically ~0.18–0.30 depending on council).
- **Stamp Duty (2026):**
  - **Shares & marketable securities (Irish companies):** **1%** flat.
  - **Commercial / non-residential property & land:** **7.5%** flat from first euro.
  - **Residential property (standard):** **1%** up to €1,000,000 · **2%** (€1,000,001 – €1,500,000) · **6%** above €1,500,000 *(new builds charged on VAT-exclusive price)*.
  - **Residential bulk-buying surcharge (s.31E SDCA 1999):** **15%** when acquiring ≥ 10 residential units (excluding apartments) in a 12-month period. (3+ apartments in same block stay at standard 1%/2% rates.)
- **Local Property Tax (LPT) — 2026–2030 Revaluation Cycle:**
  - Revalued as of **1 November 2025** (governs **2026–2030**). Widened bands: **Band 1** (€0–€240,000) **€95** base tax; **Band 2** (€240,001–€315,000) **€235**; stepping through **Band 19** (€1,995,001–€2,100,000) **€3,110**.
  - **> €2.1M:** Formula-based: `0.0906%` up to €1.26M + `0.25%` on next €840k + `0.30%` on excess over €2.1M.
  - Local authorities may apply a Local Adjustment Factor of **±15%** (2026), widened to **+25% / −15%** from **2027**.

### 2.5 Statutory Accounting, Audit & CRO Filing

**Companies Act 2014 Size Thresholds (S.I. No. 301/2024 — effective FYs ≥ 1 Jan 2024, meets ≥ 2 of 3 for 2 consecutive years):**

| Size Category | Net Turnover | Balance Sheet Total | Avg. Employees | Accounting Framework |
| --- | --- | --- | --- | --- |
| **Micro** | ≤ **€900,000** | ≤ **€450,000** | ≤ **10** | **FRS 105** (or FRS 102) |
| **Small** | ≤ **€15,000,000** | ≤ **€7,500,000** | ≤ **50** | **FRS 102 Section 1A** (abridged CRO accounts) |
| **Medium** | ≤ **€50,000,000** | ≤ **€25,000,000** | ≤ **250** | **FRS 102** (or IFRS) |
| **Large** | Exceeds Medium on ≥ 2 criteria | — | — | **FRS 102** or **IFRS** (mandatory EU-IFRS for listed) |

- **CRO Annual Return (Form B1):** Must be filed online via CORE with financial statements within **56 days** of the company's **Annual Return Date (ARD)** (effectively earlier of `ARD + 56 days` or `FY-end + 9 months + 56 days`).
- **Late filing penalties:** **€100** on day 1 + **€3/day** thereafter (capped at **€1,200** per return).
- **Audit exemption:** Small/Micro qualifying companies are audit-exempt. **Reformed forfeiture rule:** A *standalone* company only loses audit exemption if it files late **and** also defaulted in one of the previous 5 financial years (group companies remain stricter; forfeiture lasts default year + 2 succeeding FYs).
- **Record retention:** Normally **6 years** (business, VAT, and payroll records after end of relevant tax year). Paper-issued invoices must be retained on paper in Ireland unless agreed otherwise with Revenue. Longer periods apply to property interests (up to 20 years under Capital Goods Scheme) and open appeals/investigations.

### 2.6 E-Invoicing & Digital Reporting Roadmap

- **Current B2G:** Irish public sector bodies must receive structured **EN 16931** e-invoices via **OpenPeppol** (EU Directive 2014/55/EU).
- **Current B2B/Tax:** **No mandatory B2B e-invoicing in 2026.** Statutory tax e-filing uses **ROS XML** (VAT3, RTD, PAYE payroll submissions, ERR) and **iXBRL** (CT1 financial statements).
- **Revenue VAT Modernisation & EU ViDA Timetable** *(Revenue PR-102226 / Finance (No. 2) Bill)*:
  - **1 Jan 2027:** Revenue officially takes over from OGP as Ireland's **Peppol Authority**; VATCA legal foundations commence.
  - **1 Nov 2028 (Phase 1):** Mandatory **EN 16931 / Peppol** structured e-invoicing & real-time digital reporting for domestic B2B by **Large Corporates Division** (~2,400 entities). **All Irish VAT-registered businesses** must be able to *receive* structured e-invoices from this date.
  - **1 Nov 2029 (Phase 2):** Mandate expands to all remaining Irish VAT-registered businesses engaged in cross-border intra-EU B2B trade.
  - **1 Jul 2030 (Phase 3 — EU ViDA):** Full EU-wide cross-border B2B e-invoicing and digital reporting replaces traditional VIES returns.

---

## 3. Personal Taxes

### 3.1 Tax Residency, Ordinary Residence & Remittance Basis

- **183-day rule:** Tax resident if present in Ireland for **≥ 183 days** in the calendar tax year (any part of a day counts).
- **280-day rule:** Tax resident if present for **≥ 280 days** across current year + preceding year combined *(floor: years with **≤ 30 days** are ignored)*.
- **Ordinary residence:** Acquired from the start of the **4th consecutive year** of residence; retained for **3 consecutive tax years** after ceasing Irish residence (tail liability on certain foreign income/gains).
- **Domicile & remittance basis:** Non-domiciled Irish residents are taxed on Irish-source income/gains arising, and on foreign income/gains **only when remitted to Ireland**. *(Crypto warning — Revenue TDM Part 02-01-03: decentralised crypto lacks foreign situs unless proven; burden of proof lies on taxpayer, so remittance basis generally fails.)*

### 3.2 Personal Income Tax (PIT), Tax Credits & USC — 2026

**Income Tax (20% standard / 40% higher) — 2026 Standard Rate Cut-Off Points (unchanged from 2025):**

| Filing Status | 20% Standard Band (2026) | Higher Rate |
| --- | --- | --- |
| Single / Widowed (no qualifying children) | **€44,000** | 40% above €44,000 |
| Single / Surviving Civil Partner (SPCCC qualifying) | **€48,000** | 40% above €48,000 |
| Married / Civil Partnership (1 income) | **€53,000** | 40% above €53,000 |
| Married / Civil Partnership (2 incomes) | **€53,000 + up to €35,000** (max **€88,000**; non-transferable) | 40% above band |

**Core 2026 Tax Credits:** Single Person **€2,000** · Married/Civil Partner **€4,000** · Employee (PAYE) **€2,000** · Earned Income (self-employed/proprietary directors) **€2,000**. **Rent Tax Credit** extended through **31 December 2028**.

**2027 Budget Changes (Finance (No. 2) Bill 2026, pending enactment — eff. 1 Jan 2027):**
- **20% Standard Rate Cut-Off Points:** Single **€46,500** (+€2,500) · Married/Civil Partnership (1 income) **€55,500** (+€2,500) · Married/Civil Partnership (2 incomes) **€55,500 + up to €37,500** (combined max **€93,000**).
- **Core Tax Credits (+€125):** Single / Employee (PAYE) / Earned Income **€2,125** · Married/Civil Partner **€4,250**.

**Universal Social Charge (USC) — 2026 Exact Bands & Rates:**
- **Exemption threshold:** Total gross income **≤ €13,000/year** (no USC; once exceeded, charged from €0.01).

| 2026 USC Income Band | Rate | Notes |
| --- | --- | --- |
| **€0 – €12,012** | **0.5%** | Max €60.06 |
| **€12,012.01 – €28,700** *(widened from €27,382 in 2025)* | **2.0%** | Max €333.76 (cumulative €393.82) |
| **€28,700.01 – €70,044** | **3.0%** | Max €1,240.32 (cumulative €1,634.14) |
| **Over €70,044** | **8.0%** | PAYE & non-PAYE up to €100k |
| **Self-employed (non-PAYE) income > €100,000** | **11.0%** | 8% + 3% surcharge on excess over €100,000 |

*Reduced cap:* Aged 70+ or full medical card holders with total income ≤ €60,000 pay a max **2%** rate above €12,012 (**medical-card USC relief extended through 31 December 2028**). *(Finance (No. 2) Bill 2026 raises the 2% ceiling to €30,300 from 1 Jan 2027.)*

**Form 11 Filing & Payment Deadlines (Self-Assessed / Proprietary Directors):**
- **Paper statutory deadline:** **31 October 2026** (for 2025 tax year + 2026 Preliminary Tax).
- **ROS extended pay-and-file deadline:** **18 November 2026** *(both return & payment via ROS)*.

### 3.3 Self-Employed (Class S PRSI & Preliminary Tax)

- **Class S PRSI (2026):** **4.20%** (1 Jan – 30 Sep 2026) → **4.35%** (from **1 Oct 2026**; **blended full-year 2026 rate = 4.2375%**).
- **Threshold & minimum:** Applies where annual reckonable income > **€5,000**; **€650/year minimum contribution**.
- **Self-employed preliminary tax:** Lower of 90% current year, 100% prior year, or 105% second preceding year (by direct debit).

### 3.4 Employment, PAYE Modernisation, PRSI, ERR & MyFutureFund (2026)

- **Adult National Minimum Wage (age 20+, from 1 Jan 2026):** **€14.15/hour** (WRC).
- **Statutory Sick Leave (2026):** **5 days/year** paid at **70%** of daily pay up to **€110/day** (certified).
- **PAYE Modernisation:** Real-time payroll reporting **on or before pay date** via ROS using current **RPN (Revenue Payroll Notification)**. Monthly statement deemed the statutory return on the **14th** of following month; remittance due 14th (23rd ROS direct debit / quarterly if eligible).

**PRSI Class A Rates — 2026 (DSP SW14 — Mid-Year +0.15% Increase on 1 Oct 2026):**

| Component | 1 Jan – 30 Sep 2026 | **From 1 Oct 2026** | Blended FY 2026 | Threshold / Notes |
| --- | --- | --- | --- | --- |
| **Employee Class A** | **4.20%** | **4.35%** | **4.2375%** | Exempt ≤ **€352/wk**; tapered PRSI credit **€352.01–€424/wk** |
| **Employer Class A (Lower)** | **9.00%** | **9.15%** | **9.0375%** | Weekly earnings **≤ €552/wk** in 2026 (subclasses A0/AX/AL); raised to **≤ €600/wk** from **1 Jan 2027** |
| **Employer Class A (Higher)** | **11.25%** | **11.40%** | **11.2875%** | Weekly earnings **> €552/wk** in 2026 (**> €600/wk** from 1 Jan 2027; subclass A1, charged on full wage) |
| **Class K (unearned income, PAYE employee < 66)** | **4.20%** | **4.35%** | **4.2375%** | Non-PAYE unearned income (dividends/rent/interest) > €5,000/yr; no benefit entitlement |

**MyFutureFund Auto-Enrolment Pension (Launched 1 January 2026 — NAERSA):**
- **Automatic enrolment criteria:** Aged **23 to under 60**, gross earnings **> €20,000/year** across all employments (or > €5,000 in 13 weeks), and **not** already contributing to a qualifying occupational pension/PRSA via payroll for that job. *(Ages **18–22**, **60–66**, or < €20k may opt in.)* *(Proprietary directors with ≥ 50% ownership/control are **Class S** and are **excluded** from MyFutureFund auto-enrolment.)*
- **Relevant earnings cap:** **€80,000/year** gross (earnings above €80,000 are excluded from contributions).
- **Tax treatment (critical!):** Employee contributions are deducted **from NET (post-tax) pay** — **NO Income Tax, USC, or PRSI relief**; the **State top-up (€1 per €3 contributed)** replaces tax relief. Employer contributions are **fully CT-deductible** and **exempt from BIK, PAYE, USC, and PRSI**.
- **10-Year Phased Contribution Schedule:**

| Phase | Years | Employee | Employer | State Top-Up | Total |
| --- | --- | --- | --- | --- | --- |
| **Phase 1** | **2026–2028** | **1.5%** | **1.5%** | **0.5%** | **3.5%** |
| Phase 2 | 2029–2031 | 3.0% | 3.0% | 1.0% | 7.0% |
| Phase 3 | 2032–2034 | 4.5% | 4.5% | 1.5% | 10.5% |
| Phase 4 | 2035+ | 6.0% | 6.0% | 2.0% | 14.0% |

**Enhanced Reporting Requirements (ERR — s.897C TCA 1997):** Mandatory **real-time** ROS reporting **on or before payment date** for tax-free **Small Benefit Exemption** (up to **€1,500** / max 5 vouchers per year), **Remote Working Daily Allowance** (up to **€3.20/day**), and **Travel & Subsistence (T&S)** reimbursements.

### 3.5 Investments, CGT, Funds Exit Tax, Dividends & Crypto (2026)

| Asset / Income | 2026 Rate / Rule | Notes & Budget 2027 Changes |
| --- | --- | --- |
| **Capital Gains Tax (CGT — standard)** | **33%** (1 Jan – 6 Oct 2026) → **31%** (from **7 Oct 2026**) | Annual personal exemption: **€1,270** (non-transferable). **Development land stays 33%.** *(Budget 2027 cut effective 7 Oct 2026.)* |
| **Revised Entrepreneur Relief** | **10%** CGT | Lifetime limit raised from €1M → **€1.5 million** for disposals **on or after 1 Jan 2026** (Finance Act 2025). |
| **DIRT (bank deposit interest)** | **33%** | Final tax for most individuals (exempt from USC; PRSI Class S/K may apply if > €5k unearned). |
| **ETF / Investment Fund Exit Tax (IUT)** | **38%** *(reduced from 41% on 1 Jan 2026)* | Cut 41% → **38%** under Finance Act 2025; **8-year deemed disposal** rule remains in 2026. *(Finance (No. 2) Bill 2026 cuts further to **35%** from **1 Jan 2027** and creates an **Individual Investment Account (IIA)** commencing **1 July 2027** — **€12,000/yr** contribution cap, **1%** annual levy on value > €50,000.)* |
| **Dividends (Irish-resident individual)** | Marginal **IT (20%/40%) + USC + PRSI** | PRSI is **Class S** (proprietary director ≥ 15% / self-employed) or **Class K** (PAYE employee unearned > €5k). Credit given for **25% DWT** withheld at source. |
| **Crypto-assets** | **CGT 33% → 31%** (7 Oct 2026) on disposals/swaps; marginal IT/USC/PRSI on trading/staking/mining income | €1,270 annual CGT exemption applies. **DAC8 / CARF effective 1 Jan 2026**: RCASPs collect tax residency & transaction data throughout 2026; **first report to Revenue due 31 May 2027** (automatic EU exchange Sep 2027). |

### 3.6 Wealth / Capital Acquisitions Tax (CAT — Gift & Inheritance Tax)

- **Flat Rate:** **33%** on taxable amounts exceeding lifetime group threshold (annual small gift exemption: **€3,000** per donor/donee).
- **Group Thresholds (Budget 2027 increased effective 7 October 2026):**
  - **Group A** (children / minor child of deceased child): **€400,000** (to 6 Oct 2026) → **€420,000** (from **7 Oct 2026**)
  - **Group B** (sibling, niece, nephew, grandchild, lineal ancestor): **€40,000** (to 6 Oct 2026) → **€44,000** (from **7 Oct 2026**)
  - **Group C** (other/unrelated): **€20,000** (to 6 Oct 2026) → **€22,000** (from **7 Oct 2026**)

### 3.7 Expat & International Mobility Regimes (2026)

- **Special Assignee Relief Programme (SARP):** For employees arriving **on or after 1 Jan 2026**, minimum base salary threshold rose from €100,000 → **€125,000** *(prior arrivals retain €100k for 2023–2025, €75k for 2021–2022)*. Relief disregards **30%** of qualifying employment income between **€125,000 and €1,000,000** for **Income Tax** only (USC & PRSI remain on full income) for up to 5 consecutive tax years (**employer certification required within 90 days** of arrival; late certification within 180 days cuts relief to 4 years). Extended to **31 December 2030** sunset. Annual Employer SARP Return due **30 June**.
- **Foreign Earnings Deduction (FED):** For Irish residents working ≥ 30 qualifying days in designated non-EU relevant states (expanded 2026 to include **Philippines & Türkiye**). Max annual deduction raised from €35,000 → **€50,000** effective **1 Jan 2026**.

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 Structured Parameter Table for `IeCountryFinanceHandler`

| Key / Constant | 2026 Value | Notes / Effective-Date Guard |
| --- | --- | --- |
| `countryCode` / `currency` | `"IE"` / `"EUR"` | Minor unit 2; standard `HALF_UP` cent rounding |
| `taxIdRegex.vat` | `/^IE(\d{7}[A-W]{1,2}|\d[A-Z+*]\d{5}[A-W])$/` | Verify mod-23 checksum on national body |
| `taxIdRegex.cro` | `/^[0-9]{4,7}$/` | Strip whitespace; reject prefixes like `IE` |
| `taxIdRegex.ppsn` | `/^\d{7}[A-W]{1,2}$/` | Mod-23 checksum; accept 1 or 2 trailing letters |
| `vat.rates` | `[0.23, 0.135, 0.09, 0.048, 0.0]` | Effective-date rule: food-led hospitality & hairdressing `0.135 → 0.09` on `2026-07-01` (preserve dated RTD split); new apartments `0.09` (`2025-10-08` to `2030-12-31`); flat-rate farmer addition `0.045` (2026) / `0.048` (2027) |
| `vat.registrationThresholds` | `{ services: 42500, goods: 85000, euSmeCap: 100000 }` | Calendar-year basis |
| `vat.intrastatThreshold` | `{ arrivals: 750000, dispatches: 750000, statArrivals: 5000000, statDispatches: 34000000 }` | Tested independently per calendar year; extra statistical-value fields > €5M / €34M |
| `vat.filingCadence` / `dueDays` | `"bi-monthly"` · paper `19`, ROS `23` | Boxes: `T1`, `T2`, `T3`, `T4`, `E1`, `E2`, `ES1`, `ES2`, `PA1` |
| `cit.tradingRate` / `passiveRate` | `0.125` / `0.25` | `pillarTwoRate: 0.15` when consolidated rev ≥ `750_000_000` |
| `cit.rdCreditRate` / `kdbRate` | `0.35` / `0.10` | R&D 35% applies where **specified return date ≥ `2027-09-23`** (short 2026 periods remain `0.30`); Year-1 cash threshold `87500` |
| `cit.closeSurcharge` | `{ passive: 0.20, professionalServices: 0.15, profBaseFactor: 0.50, graceMonths: 18, safeHarbour: false }` | No 50% safe harbour; retaining all €87.5k triggers `0.15 × 43750 = 6562.50`; warn CFO at month 15 |
| `cit.prelimSmallLimit` | `200000` (2026) / `350000` (APs ≥ `2027-01-01`) | CT1 due month 9, day 23 (ROS); large co `45%` m6 / `90%` m11; 2027 top-up `80%→100%` within 4 mo post-AP-end |
| `wht.rates` | `{ dwt: 0.25, interest: 0.20, patentRoyalty: 0.20, pswt: 0.20, rct: [0, 0.20, 0.35] }` | ePSWT `F30`/`F35`; flag payments to EU Annex I / 0% jurisdictions (`outboundDefensiveCheck`) |
| `pit.bands2026` / `bands2027` | 2026: single `44000`, SPCCC `48000`, married 1-inc `53000`, 2-inc max `88000` · 2027: single `46500`, married 1-inc `55500`, 2-inc `55500 + 37500 = 93000` | `20%` up to band, `40%` above (2027 pending Finance (No. 2) Bill 2026) |
| `pit.credits2026` / `credits2027` | 2026: `{ single: 2000, married: 4000, paye: 2000, earnedIncome: 2000 }` · 2027: `{ single: 2125, married: 4250, paye: 2125, earnedIncome: 2125 }` | Rent Tax Credit & medical-card USC extended to `2028-12-31` |
| `usc.exemption` / `bands2026` | `13000` · `[{ upTo: 12012, r: 0.005 }, { upTo: 28700, r: 0.02 }, { upTo: 70044, r: 0.03 }, { upTo: null, r: 0.08 }]` | Add `+0.03` on non-PAYE self-employed > `100000`; 2027 2% ceiling `30300` |
| `prsi.effective2026_10_01` | Pre-Oct: `{ eeA: 0.042, erALow: 0.09, erAHigh: 0.1125, S: 0.042, K: 0.042 }` · From Oct 1: `{ eeA: 0.0435, erALow: 0.0915, erAHigh: 0.114, S: 0.0435, K: 0.0435 }` | EE exempt `<= 352/wk` (taper to `424`); ER lower threshold `<= 552/wk` (`<= 600/wk` from `2027-01-01`); Class S min `650/yr` (≥50% proprietary directors) |
| `myFutureFund.phase1` | `{ minAge: 23, maxAgeExclusive: 60, minAnnual: 20000, capAnnual: 80000, ee: 0.015, er: 0.015, state: 0.005, postTax: true }` | Active `2026-01-01`; age 18–22 / 60–66 opt-in; excludes Class S proprietary directors |
| `cgt` / `exitTax` / `dirt` / `iia` | `cgt: 0.33` (`< 2026-10-07`) / `0.31` (`>= 2026-10-07`, dev land `0.33`) · `exemption: 1270` · `entrepreneurCap: 1500000` · `exitTax: 0.38` (`2027: 0.35`) · `dirt: 0.33` · `iia`: `2027-07-01` (`12000/yr`, `1% > 50000`) | Track acquisition & disposal dates for 7 Oct 2026 split |
| `exportDialect` | `ROS XML` (`VAT3`, `RTD` w/ dated pre/post `2026-07-01` 9% split, `PAYE`, `ERR`, `VIES`, `DWT`, `ePSWT F30`), `iXBRL` (`CT1`), `CRO CORE` (`B1`), `AEPN` (customs), `B2G Peppol EN 16931` | Store **Central Bank of Ireland FX fields** (`fxRate`, `fxDate`, `fxSource`, `originalCurrency`); emit `ie-rtd-sales-rate-evidence.json`, `ie-rtd-purchase-evidence.json`, `ie-vat-adjustment-evidence.json` |
| `companySizeThresholds` | `micro: [900k, 450k, 10]`, `small: [15M, 7.5M, 50]`, `medium: [50M, 25M, 250]` | S.I. 301/2024; retention 6 yrs |

### 4.2 Complete 2026 Worked Demo Scenario

**Entity & Assumptions:** Irish Private Company Limited by Shares (`IE` B2B software consultancy, trading income, non-close-surcharge scenario unless noted below).
- **Period:** Full calendar year **2026** (1 Jan – 31 Dec 2026). Standard `ROUND_HALF_UP` cent rounding.
- **1 Ordinary Non-Proprietary Employee** (Irish-resident, single, aged 30, <15% / no equity stake, no existing occupational pension/PRSA, enrolled in **MyFutureFund** from 1 Jan 2026, gross salary **€55,000.00/yr** = €4,583.33/mo, €1,057.69/wk > €552/wk ER threshold → Subclass **A1**). *(See the **≥50% Proprietary Director (Class S)** box below for the distinct treatment when the €55,000 is paid to a controlling shareholder-director.)*
- **Revenue & OpEx** calibrated to exact **€100,000.00** pre-tax trading profit under the ordinary-employee baseline.

#### A. Profit & Loss and VAT3 (23% Standard Rate)

| Line Item | Net (EUR) | VAT @ 23% (EUR) | Gross (EUR) |
| --- | ---: | ---: | ---: |
| Domestic B2B taxable sales (`T1` Output VAT) | €200,000.00 | €46,000.00 | €246,000.00 |
| Less: Gross salary (no VAT) | (€55,000.00) | €0.00 | (€55,000.00) |
| Less: Employer PRSI — Jan–Sep (€41,250 × 11.25% = €4,640.63) + Oct–Dec (€13,750 × 11.40% = €1,567.50) | (€6,208.13) | €0.00 | (€6,208.13) |
| Less: Employer MyFutureFund (1.5% × €55,000.00 — BIK-exempt, CT-deductible) | (€825.00) | €0.00 | (€825.00) |
| *Total Employer Payroll Cost* | *(€62,033.13)* | *€0.00* | *(€62,033.13)* |
| Less: VATable operating expenses (`T2` Input VAT) | (€37,966.87) | (€8,732.38) | (€46,699.25) |
| **Net VAT3 Payable (`T3 = T1 − T2`, across 6 bi-monthly periods)** | — | **€37,267.62** | — |
| **Trading Profit Before Corporation Tax** | **€100,000.00** | — | — |

#### B. Corporation Tax (Form CT1 — 2026)

| Line Item | Calculation | Amount (EUR) |
| --- | --- | ---: |
| Taxable trading profit (Case I) | — | €100,000.00 |
| **Corporation Tax @ 12.5%** | €100,000.00 × 12.5% | **€12,500.00** |
| **Profit After Tax (Distributable Reserves)** | €100,000.00 − €12,500.00 | **€87,500.00** |

*Note:* Pillar Two (15%) does not apply (revenue < €750M). If the company is a **professional services close company (s.441 TCA 1997)**, there is **no 50% safe harbour**: the 15% surcharge applies to **50% of undistributed after-tax service income** beyond 18 months (retaining all €87,500.00 triggers `15% × €43,750.00 = €6,562.50`, subject to the €2,000 de minimis). CT1 + iXBRL due **23 September 2027**.

> **Contrast — ≥50% Proprietary Director (Class S, NOT Class A1):** If the same €55,000.00 salary and €37,966.87 VATable OpEx were paid to a **≥50% proprietary director** instead of an ordinary non-proprietary employee:
> - **No Employer PRSI** (€0.00 vs €6,208.13) and **no MyFutureFund auto-enrolment** (€0.00 ER / €0.00 EE / €0.00 State vs €825.00 each).
> - **Trading Profit Before CT:** €200,000.00 − €55,000.00 − €37,966.87 = **€107,033.13** (`+€7,033.13`).
> - **Corporation Tax @ 12.5%:** €107,033.13 × 12.5% = **€13,379.14** (after-tax profit **€93,653.99**).
> - **Personal side:** Pays **Class S PRSI** (4.20% Jan–Sep / 4.35% Oct–Dec, blended 4.2375% = €2,330.63 on €55,000.00), claims the **Earned Income Tax Credit (€2,000)** rather than the Employee (PAYE) credit, and **must file Form 11** even with no dividend.

#### C. Ordinary Non-Proprietary Employee Payroll — Full Year 2026 (€55,000.00 Gross, Single, Class A1, MyFutureFund)

| Line Item | Calculation | Amount (EUR) |
| --- | --- | ---: |
| **Gross Annual Salary** | €4,583.33 / mo *(post-tax MFF base)* | **€55,000.00** |
| Income Tax @ 20% | €44,000.00 × 20% | €8,800.00 |
| Income Tax @ 40% | (€55,000.00 − €44,000.00) × 40% | €4,400.00 |
| Less: Single Person Tax Credit + Employee (PAYE) Credit | €2,000.00 + €2,000.00 | (€4,000.00) |
| **Net PAYE Income Tax** | €13,200.00 − €4,000.00 | **€9,200.00** |
| USC — Band 1 (0.5%) | €12,012.00 × 0.5% | €60.06 |
| USC — Band 2 (2.0%) | (€28,700.00 − €12,012.00) × 2.0% | €333.76 |
| USC — Band 3 (3.0%) | (€55,000.00 − €28,700.00) × 3.0% | €789.00 |
| **Total USC** | *(no relief for MFF)* | **€1,182.82** |
| Employee PRSI — Jan–Sep (4.20%) | €41,250.00 × 4.20% | €1,732.50 |
| Employee PRSI — Oct–Dec (4.35%) | €13,750.00 × 4.35% | €598.13 |
| **Total Employee PRSI (Class A1)** | *(blended 4.2375%)* | **€2,330.63** |
| **Employee MyFutureFund (1.5%, post-tax)** | €55,000.00 × 1.5% *(no tax relief)* | **€825.00** |
| **Total Employee Deductions** | €9,200.00 + €1,182.82 + €2,330.63 + €825.00 | **€13,538.45** |
| **Net Annual Take-Home Pay** | €55,000.00 − €13,538.45 *(€3,455.13/mo avg)* | **€41,461.55** |
| *Memo: Total 2026 MyFutureFund Pot Added* | *EE €825.00 + ER €825.00 + State €275.00 (0.5%)* | *€1,925.00* |

#### D. Optional Dividend Distribution (€20,000.00 Gross from Reserves — Separate Shareholder)

Assuming the company distributes **€20,000.00** gross dividend from the ordinary-employee baseline reserves (**€87,500.00** → remaining **€67,500.00**) to an Irish-resident individual shareholder whose other income is also €55,000.00 *(if the recipient is a non-proprietary employee <15%, dividend PRSI is **Class K**; if ≥15% / ≥50% proprietary director, **Class S** — both blended **4.2375%** in 2026)*:

| Line Item | Calculation | Amount (EUR) |
| --- | --- | ---: |
| Gross Dividend Declared | — | **€20,000.00** |
| Less: **DWT Withheld at Source @ 25%** | €20,000.00 × 25% *(remit ROS by 14th next mo)* | (€5,000.00) |
| *Net Cash Received on Payout Date* | — | *€15,000.00* |
| Form 11 — Marginal Income Tax @ 40% | €20,000.00 × 40% | €8,000.00 |
| Form 11 — USC @ 3.0% (up to €70,044 ceiling) | €15,044.00 × 3.0% | €451.32 |
| Form 11 — USC @ 8.0% (above €70,044 ceiling) | €4,956.00 × 8.0% | €396.48 |
| Form 11 — PRSI on Dividend (Class S or Class K, blended 2026 `4.2375%`) | €20,000.00 × 4.2375% *(> €5k unearned)* | €847.50 |
| **Total Personal Tax on Dividend** | €8,000.00 + €847.80 + €847.50 | **€9,695.30** |
| Less: DWT Tax Credit Already Paid | — | (€5,000.00) |
| **Balance Due via Form 11** | Due 31 Oct / mid-Nov 2027 (ROS) | **€4,695.30** |
| **Net Cash Retained by Shareholder** | €20,000.00 − €9,695.30 | **€10,304.70** |

*Effective combined tax rate on distributed corporate profits:* Pre-CT profit supporting €20,000.00 dividend = €20,000.00 ÷ 0.875 = **€22,857.14** (CT €2,857.14 + personal tax €9,695.30 = **€12,552.44** → **54.92%** combined effective tax).

*Total 2026 taxes & social insurance remitted across entity + employee + shareholder:* €37,267.62 (VAT3) + €12,500.00 (CT1) + €9,200.00 (PAYE) + €1,182.82 (USC) + €2,330.63 (EE PRSI) + €6,208.13 (ER PRSI) + €5,000.00 (DWT) + €4,695.30 (Form 11 balance) = **€78,384.50** *(excludes €1,650.00 EE+ER MyFutureFund pension savings and €275.00 State top-up)*.

---

## 5. Official Sources & Verification Date

**Verified:** 20 December 2026.

- **Revenue — Rates, Bands, Credits & Budget Summaries:** <https://www.revenue.ie/en/personal-tax-credits-reliefs-and-exemptions/tax-relief-charts/index.aspx> · <https://www.revenue.ie/en/corporate/press-office/budget-information/index.aspx>
- **Revenue — VAT Rates, Thresholds, VAT3, RTD & SME Scheme:** <https://www.revenue.ie/en/vat/vat-rates/index.aspx> · <https://www.revenue.ie/en/vat/vat-registration/who-should-register-for-vat/vat-thresholds.aspx> · <https://www.revenue.ie/en/vat/accounting-for-vat/how-to-account-for-value-added-tax/completing-vat3-return.aspx> · <https://www.revenue.ie/en/vat/vat-registration/eu-sme-scheme/index.aspx>
- **Revenue — VAT Modernisation & E-Invoicing Timetable (PR-102226):** <https://www.revenue.ie/en/corporate/press-office/press-releases/2026/pr-102226-vat-modernisation.aspx>
- **Revenue — Corporation Tax, Preliminary Tax, CT1 & Outbound Payments:** <https://www.revenue.ie/en/companies-and-charities/corporation-tax-for-companies/index.aspx> · <https://www.revenue.ie/en/tax-professionals/tdm/income-tax-capital-gains-tax-corporation-tax/part-33/33-05-01.pdf>
- **Revenue — PAYE Modernisation, ERR, SARP & Crypto (DAC8):** <https://www.revenue.ie/en/employing-people/becoming-an-employer-and-ongoing-obligations/enhanced-reporting-requirements/index.aspx> · <https://www.revenue.ie/en/employing-people/special-assignee-relief-programme-sarp/index.aspx> · <https://www.revenue.ie/en/companies-and-charities/international-tax/aeoi/dac8/index.aspx>
- **Revenue — Stamp Duty, LPT & Record Keeping:** <https://www.revenue.ie/en/property/stamp-duty/index.aspx> · <https://www.revenue.ie/en/property/local-property-tax/index.aspx> · <https://www.revenue.ie/en/starting-a-business/starting-a-business/keeping-records.aspx>
- **Irish Statute Book:** Finance Act 2025 (No. 18 of 2025) & **Finance (No. 2) Bill 2026** *(Budget 2027, pending enactment as of 18 December 2026)* — <https://www.irishstatutebook.ie/> · <https://www.oireachtas.ie/>
- **DSP — SW14 PRSI Contribution Rates (2026):** <https://www.gov.ie/en/department-of-social-protection/collections/prsi-contribution-rates-and-user-guide-sw14/>
- **MyFutureFund / NAERSA (Auto-Enrolment):** <https://www.myfuturefund.ie/> · <https://www.gov.ie/en/department-of-social-protection/campaigns/auto-enrolment/>
- **CRO — Annual Returns (Form B1) & Late Filing:** <https://www.cro.ie/en-ie/Annual-Return/Filing-an-Annual-Return>
- **WRC — Minimum Wage & Statutory Sick Leave (2026):** <https://www.workplacerelations.ie/en/what_you_should_know/leave/sick-leave/>

---

## Independent Grok 4.7 Review Verification (2026-12-20)

Applied all corrections and additions from the independent Grok 4.7 adversarial review:
- Separated **ordinary non-proprietary employee** (Class A1 + MyFutureFund) from **≥50% proprietary director** (Class S, no ER PRSI, no MyFutureFund, Form 11 mandatory, trading profit **€107,033.13** / CT **€13,379.14**).
- Corrected **35% R&D tax credit** effective trigger (Finance Act 2025 ss.766C/766D: specified return date **≥ 23 September 2027**; short 2026 periods remain 30%).
- Corrected **LPT** local adjustment factor (**+25% / −15%** from 2027), removed unverified "Finance Act 2026 (No. 24 of 2026)" citation in favour of **Finance (No. 2) Bill 2026** (pending enactment as of 18 Dec 2026), fixed **s.441** close-company surcharge note (no 50% safe harbour; €6,562.50 on all €87,500 retained), and unescaped `\|` → `|` in the parameter-table VAT regex.
- Added **2027 married bands** (€55,500 / €37,500 / €93,000) & **€2,125** credits, **preliminary tax** 80%→100% 4-month post-AP-end top-up & large-company 45%/90% split, **PSWT 20%** (ePSWT F30/F35), **Rent Tax Credit & medical-card USC** to 31 Dec 2028, **ER PRSI lower threshold €600/wk** (1 Jan 2027), **MyFutureFund age 23 to under 60**, **IIA** (1 July 2027, €12k/yr, 1% >€50k), **SARP** 90-day certification & 31 Dec 2030 sunset, **s.486C & KEEP** extensions, **Intrastat €5M/€34M** extra fields, and export specs (**AEPN**, **B2G Peppol EN 16931**, **ePSWT F30**, dated **RTD** 1 Jul 2026 9% split, **Central Bank of Ireland FX fields**).
