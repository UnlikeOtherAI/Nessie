# Slovenia (`SI`) — 2026 Commercial & Personal Financial and Tax Legislation Dossier

> **Prepared for:** Nessie CFO & Finance (`SiCountryFinanceHandler`)
> **Verification Date:** 2026-12-20
> **Jurisdiction:** Republic of Slovenia (`Republika Slovenija`), EU Member State, Eurozone (`EUR`)
> **Existing Repo Skills:** [`docs/platform-skills/finance-accounting-si/SKILL.md`](../../platform-skills/finance-accounting-si/SKILL.md) · [`employment.md`](../../platform-skills/finance-accounting-si/employment.md)

---

## 0. Key 2026 Legislative Updates & Enacted 2027/2028 Changes

| Area | Status as of 2026-12-20 | Effective Date | Key Impact |
| --- | --- | --- | --- |
| **CIT Rate (`DDPO`) — Flood Reconstruction (`ZORZFS`)** | **In force** | 2024-01-01 – 2028-12-31 | Temporary **22%** CIT rate (up from 19%); scheduled to revert to **19%** on 2029-01-01. |
| **Bank Balance Sheet Tax (`ZORZFS`)** | **In force** | 2024-01-01 – 2028-12-31 | **0.2%** temporary annual levy on banks/savings banks total assets (capped at 30% of **profit from ordinary activities before levy**). |
| **Loss Carryforward Cap (`ZDDPO-2U`)** | **In force** | 2025-01-01 | Losses from 2025+ carry forward **5 tax years**, capped at **50%** of annual tax base. **Pre-2025 losses** usable for **5 tax periods (2025–2029)** (`ZDDPO-2U` Art. 7). |
| **Pillar Two (`ZMD`)** | **In force** | QDMTT/IIR: FY ≥ 2023-12-31; UTPR: FY ≥ 2024-12-31 | 15% global minimum tax for MNEs ≥ €750M revenue; eDavki forms `GloBE-ODPD` & `GloBE-OPD`. |
| **VAT Threshold, Tolerance & Groups (`ZDDV-1`)** | **In force** | 2025-01-01 / 2026-01-01 | Domestic threshold **€60,000** (current-year tolerance up to **€66,000**, Arts. 94/94.a); cross-border EU SME (€60k SI / €100k EU). **VAT groups live 1 Jan 2026** (`ZDDV-1O` Art. 5.a, monthly filing). |
| **Mandatory Electronic VAT Ledgers (`KIR` / `KPR`)** | **In force** | 2025-07-01 | All Slovenian VAT-registered taxpayers must submit structured XML/JSON `KIR` & `KPR` ledgers via eDavki alongside `DDV-O`. |
| **Intrastat Thresholds 2026** | **In force** | 2026-01-01 | Arrivals **€300,000** (up from €240k); Dispatches **€280,000** (up from €270k). |
| **Mandatory B2B E-Invoicing (`ZIERDED`, OJ 85/2025)** | **Enacted (future)** | **2028-01-01** | Provider registration opens 2027-04-01; **UJP publishes provider list 1 Oct 2027**. Mandatory structured domestic B2B e-invoices (`e-SLOG 2.0` / `EN 16931`) via decentralized certified providers / Peppol. No real-time FURS clearance. |
| **EU ViDA Draft Amendments (`ZDDV-1`)** | Proposed / staged | 2027–2030+ (EU staged) | Expanded OSS / deemed supplier rules for platforms and energy supplies; verify national transposition vs EU Directive ViDA phase-in dates (digital reporting/e-invoicing **2030** vs earlier OSS/platform stages). |
| **Long-Term Care Contribution (`ZDOsk-1` — `DO`)** | **In force** | 2025-07-01 | New mandatory contribution: **1.00%** employee + **1.00%** employer (total ee SS **23.10%**, er SS **17.10%**); **2.00%** for full-time `s.p.` |
| **Compulsory Health Contribution (`OZP`)** | **In force (updated)** | 2026-03-01 | Increased from €37.17 (Mar 2025–Feb 2026) to **€39.36 / month**; annual indexation every 1 March. |
| **Winter Bonus (`Zimski regres` — `ZPZR`)** | **In force** | Nov 2025 (2026 regular) | Mandatory annual winter bonus = **50% of minimum wage** (**€740.94** in 2026; €638.86 in 2025). From 2026, shares the **100% average wage** PIT-exempt cap with *poslovna uspešnost*. |
| **`Normiranci` Flat-Expense Regime (`ZPZR` vs `ZIURS`)** | **ZPZR in force; ZIURS REJECTED** | 2026-01-01 | **Critical update:** Parliament passed `ZIURS` in May 2026 (proposing €150k/€70k caps), **but voters rejected `ZIURS` in the legislative referendum on 2026-12-06.** `ZPZR` continues to govern 2026 & 2027: **€120k** full-time / **€85k** mixed / **€50k** part-time 2-year average caps; progressive **20% / 35%** final tax. |
| **25% Crypto Capital Gains Tax (`ZDDOKS` / `ZDDK`)** | **NOT enacted / Withdrawn** | — | Proposed 25% crypto tax for 2026-01-01 was **withdrawn from the parliamentary agenda** and did not enter into force. Casual private individual gains remain outside a dedicated CGT regime (unless business activity). |
| **DAC8 / CARF Crypto Reporting** | **In force** | 2026-01-01 | Transposed into tax procedure law; CASPs collect user/transaction data from 2026-01-01. **First DAC8 filing due 31 May 2027.** |
| **Young / Returning High-Skill Expat Relief (`ZDoh-2` Art. 113a)** | **In force** | 2025-01-01 | **7% of gross salary** PIT credit for up to **5 consecutive tax years** (age <40, non-resident prior 2 yrs, salary ≥ 2× SURS avg annual wage, ≥10 mo/yr). |
| **Dohodnina 2026 Brackets & Allowance (OJ 104/25)** | **In force** | 2026-01-01 | Inflation-indexed 5-band scale (**16% / 26% / 33% / 39% / 50%**); base general allowance **€5,551.93/yr** (€462.66/mo). |
| **Company Size & Audit Thresholds (`ZGD-1M`)** | **In force** | 2024-12-18 (FY 2024+) | Transposes EU Directive 2023/2775 (+~25% financial threshold uplift for micro/small/medium/large). |

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Property | Value |
| --- | --- |
| **ISO 3166-1 alpha-2 / alpha-3 / numeric** | `SI` / `SVN` / `705` |
| **Currency** | Euro (`EUR`, `€`, minor unit: 100 cents) |
| **Tax / Calendar Year (Individuals)** | Calendar year (`1 Jan – 31 Dec`) |
| **Accounting / CIT Year (`DDPO`)** | Calendar year by default; legal entities may elect a 12-month non-calendar fiscal year upon notification to FURS |
| **Tax Authority** | **FURS** — *Finančna uprava Republike Slovenije* (`https://www.fu.gov.si`) |
| **E-Filing Portal** | **eDavki** (`https://edavki.durs.si`) |
| **Business Register & Annual Reports** | **AJPES** — *Agencija RS za javnopravne evidence in storitve* (`https://www.ajpes.si`) |
| **Official Legislation Registry** | **PISRS** — *Pravno-informacijski sistem RS* (`https://pisrs.si`) |
| **Public Treasury / B2G E-Invoicing** | **UJP** — *Uprava RS za javna plačila* (`https://www.ujp.gov.si`) |
| **Health / Pension / Statistics** | **ZZZS** (`https://www.zzzs.si`), **ZPIZ** (`https://www.zpiz.si`), **SURS** (`https://www.stat.si`) |
| **Primary Language** | Slovenian (`sl-SI`) |
| **SEPA / IBAN Format** | `SI` + 17 digits = 19 chars (`^SI\d{17}$`, ISO 13616 mod-97) |

### Statutory Identifiers & Validation Regexes

| Identifier | Local Name | Format / Regex | Checksum / Algorithm | Notes |
| --- | --- | --- | --- | --- |
| **VAT ID** | *ID za DDV* | `^SI[1-9]\d{7}$` *(strictly `^SI\d{8}$`)* | **Mod-11** on the 8 digits (identical to *Davčna številka* below) | Always prefixed `SI` for EU VIES / invoices / `KIR`/`KPR`. |
| **Tax Number** | *Davčna številka* | `^\d{8}$` | Weights `[8, 7, 6, 5, 4, 3, 2]` on digits 1–7; $R = S \bmod 11$; check digit $K = 0$ if $R \in \{0, 1\}$, else $11 - R$ (note: historic specs reject $R=1$ when issuing new numbers; accept `K=0` for legacy validation if FURS DB matches). | Assigned to both natural persons and legal entities. Used in eDavki, `REK-O`, `OPSVZ`, and payment references (`SI19 <taxNo>-<subAccount>`). |
| **Business Reg. No.** | *Matična številka* | `^\d{10}$` *(base 7 + 3-digit unit suffix, e.g. `000`)* | Weights `[7, 6, 5, 4, 3, 2]` on digits 1–6; $R = S \bmod 11$; $K = 11 - R$, if **$R = 1$** then $K = 0$; if **$R = 0$** the serial is **not issued**. *(From **end-June 2027**, AJPES introduces an **alphanumeric format** e.g. `a000001000` with **no check digit**.)* | Assigned by AJPES upon company/`s.p.` registration. Suffix `000` = head office; `001+` = branches/units. |
| **Personal ID** | *EMŠO* (*Enotna matična številka občana*) | `^\d{13}$` (`DDMMYYYRRSSSX`) | Weights `[7, 6, 5, 4, 3, 2, 7, 6, 5, 4, 3, 2]` on digits 1–12; $R = S \bmod 11$; if $R = 0 \Rightarrow K = 0$; if $R > 1 \Rightarrow K = 11 - R$; **$R = 1$ is invalid** (skipped at issuance). | Encodes birth date (`DDMMYYY`), region `RR` (Slovenia typically `50`), sex/serial `SSS` (`000–499` M, `500–999` F), check `X`. |

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporate Income Tax (`DDPO` — *Davek od dohodkov pravnih oseb*, `ZDDPO-2`)

| Parameter | 2026 Rule | Notes / Legal Reference |
| --- | --- | --- |
| **Standard CIT Rate** | **22%** *(temporary 2024–2028)* | Raised from 19% under **ZORZFS** (*Act on Reconstruction, Development and Provision of Financial Resources*) to fund August 2023 flood recovery. Scheduled to revert to **19%** on **1 Jan 2029**. |
| **Special 0% Rate** | **0%** | Qualifying investment funds, pension funds, and insurance undertakings for pension plans meeting distribution rules. |
| **Tax Base** | Accounting profit (SRS 2024 / IFRS) adjusted for tax-exempt/non-deductible items | Representation/entertainment & supervisory board fees: **50% deductible**; penalties/fines & bribes: 0%. |
| **Participation Exemption** | **95% exempt** (5% deemed non-deductible costs) | Qualifying dividends from EU/non-tax-haven subsidiaries (min. holding/non-blacklisted conditions); **50% exempt** on qualifying capital gains from shareholdings (≥8% held ≥6 mo with ≥1 employee). |
| **Loss Carryforward (`ZDDPO-2` Art. 36)** | **5 tax years** *(losses from 2025-01-01+)*; capped at **50% of annual tax base** | `ZDDPO-2U` replaced indefinite carryforward with a **5-year limit** for losses incurred from 1 Jan 2025 onward. **Transitional rule (`ZDDPO-2U` Art. 7):** pre-2025 unused losses remain usable for **5 tax periods (2025–2029)**. Forfeited upon >50% ownership change if dormant 2 yrs or activity substantially changed. No carryback. |
| **R&D Allowance** | **100%** of qualifying R&D expenditure | Internal R&D & qualifying contracted R&D services. |
| **Digital & Green Transition Allowance** | **40%** of qualifying investment | Cloud, AI, big data, decarbonization, energy efficiency, circular economy (cannot be combined with general investment allowance on the same asset). |
| **General Investment Allowance** | **40%** of qualifying equipment & intangible assets | Excludes passenger cars (except hybrid/EV/hydrogen meeting statutory rules), furniture, and goodwill; 3-year clawback if disposed early. |
| **Combined Relief Cap (`ZDDPO-2` Art. 59.a)** | **63% of taxable base** | Total tax-base reductions from investment/R&D/digital-green/employment/donation reliefs (incl. carryforwards) cannot exceed 63% of tax base → minimum effective CIT on profitable companies = `37% × 22% = 8.14%` (unused relief carries forward up to 5 years for most allowances). |
| **Interest Limitation (ATAD)** | **Higher of 30% EBITDA or €3,000,000** surplus-interest cap | **4:1 shareholder debt-to-equity thin-cap rule was REPEALED** by **`ZDDPO-2U`** effective **1 January 2025**. Only the ATAD surplus borrowing-cost limitation remains. |
| **Transfer Pricing** | Arm's-length principle + Master/Local File | Contemporaneous documentation required for related-party transactions; OECD guidelines aligned. |
| **Pillar Two (`ZMD`)** | **15% minimum effective rate** | Transposes EU Directive 2022/2523 for groups ≥ €750M consolidated revenue. **QDMTT** & **IIR** in force (FY ≥ 2023-12-31); **UTPR** in force (FY ≥ 2024-12-31). Safe harbours recognized. |
| **Annual Return, Top-Up & Deadlines (`eDavki`)** | Filing **31 March** *(3 mo post-FY)*; **top-up payment 30 April** (`ZDavP-2P`) | Form **`DDPO`** submitted via eDavki by 31 March; **annual top-up payment due 30 April** (30 days after statutory filing deadline). Advance instalments (*akontacija*) due within **20 days after period end (20th)** — monthly if prior CIT > **€400**, else quarterly. |
| **Pillar Two Deadlines** | **15 months** post-FY *(18 mo transitional yr 1)* | Forms **`GloBE-ODPD`** (QDMTT) & GIR within 15 mo; **`GloBE-OPD`** (IIR/UTPR) within **30 days** after GIR deadline. |

### 2.2 Value Added Tax (`DDV` — *Davek na dodano vrednost*, `ZDDV-1`)

| Parameter | 2026 Rule | Notes |
| --- | --- | --- |
| **Standard Rate** | **22%** | Default for goods and services (including sweetened/sugary beverages). |
| **Reduced Rate** | **9.5%** | Most foodstuffs, water supply, passenger transport, hotel accommodation, medicines/medical devices, residential construction/renovation (social conditions), live events/cultural admissions. |
| **Super-Reduced Rate** | **5%** | Printed & electronic books, newspapers, and periodicals. |
| **Exempt (0% / Exempt w/ or w/o credit)** | Exports, intra-EU supplies, financial/insurance, healthcare, education, residential letting | Standard EU VAT Directive exemptions. |
| **Domestic Registration Threshold (`ZDDV-1` Arts. 94/94.a)** | **€60,000** prior/current calendar year (**€66,000** current-year tolerance) | Raised from €50,000 effective **1 Jan 2025**. Crossing €60k triggers registration from **1 Jan next year**; crossing **€66,000** in-year triggers immediate mandatory registration. Voluntary registration permitted. Non-established foreign suppliers: **€0 threshold** from first taxable supply (unless reverse charge applies). |
| **VAT Groups (`ZDDV-1O` Art. 5.a)** | **Live since 1 January 2026** | Financially, economically, and organizationally linked Slovenian entities may form a single VAT group; **monthly filing** mandatory. |
| **Input VAT Credit Time Limit** | **5 years** from end of year of deduction right | Transitional rule: pre-2025 uncredited input VAT claimable through **31 December 2030**. |
| **EU Cross-Border SME Scheme** | **€60,000** SI turnover & **€100,000** EU-wide turnover | Effective 1 Jan 2025; exempts eligible small EU businesses registered under their home SME scheme. |
| **Tax Period & Frequency (`ZDDV-1` Art. 89)** | **Monthly** *(mandatory first 12 mo & non-residents)*; **Quarterly** option if prior-year taxable turnover ≤ **€210,000** (and no `RP-O` obligation in certain cases) | Verify eligibility independently each year. |
| **Mandatory Electronic VAT Ledgers (`KIR` & `KPR`)** | **Mandatory since 1 July 2025** | Separate structured **XML or JSON** (or zipped official eDavki CSV converter output) records of output VAT (`KIR` — *Evidenca obračunanega DDV*) and deductible input VAT (`KPR` — *Evidenca odbitka DDV*). Reconciles line-by-line to `DDV-O`. |
| **Filing Deadlines (`eDavki`)** | **Last working day** of the following month *(standard)*; **20th of the following month** if **`RP-O`** (EC Sales List) is required | `KIR`/`KPR` follow the same `DDV-O` deadline. If lodged **≥3 working days early** and no return is filed yet, FURS generates a **prefilled `DDV-O`**. Under Art. 85b, if filed `DDV-O` differs from lodged `KIR`/`KPR`, corrected records are due **immediately / within 3 working days**. |
| **Payment Deadline** | Last working day of the following month *(or 20th if `RP-O`)* | Remitted in EUR to FURS budget account via `SI19` reference. |
| **Intrastat 2026 Thresholds** | Arrivals: **€300,000/yr**; Dispatches: **€280,000/yr** | Up from €240k / €270k in 2025. Due monthly by the **15th** of the following month. Administered by FURS Financial Office Nova Gorica / SURS. |
| **FX Conversion (`ZDDV-1` Art. 39)** | **ECB reference rate** published by Banka Slovenije at the tax point | Customs valuation rate for imports; authorized alternative must be substantiated. |
| **VAT Invoices Retention** | **10 years** *(20 years for real-estate invoices)* | Measured from end of relevant tax year. |

### 2.3 Withholding Taxes (`Davčni odtegljaj`, `ZDDPO-2` Art. 70)

| Income Type (Paid to Non-Residents) | Statutory Rate | EU Directive / DTT Relief |
| --- | --- | --- |
| **Dividends & Profit Distributions** | **15%** | **0%** under EU **Parent-Subsidiary Directive** (≥10% holding, min. 24 mo, beneficial owner/substance) or reduced under 60+ DTTs. |
| **Interest** | **15%** | **0%** under EU **Interest & Royalties Directive** (≥25% direct association, min. 24 mo) or DTT. Interest on certain government/EU-bank securities exempt. |
| **Royalties / IP Rights** | **15%** | **0%** under EU **Interest & Royalties Directive** or DTT. |
| **Rent on Real Estate in Slovenia** | **15%** | Reduced/taxable in SI under DTT situs rule. |
| **Specified Services from Low-Tax Jurisdictions** | **15%** | Applies to consulting, marketing, staffing, admin, IT, and legal services paid to entities in jurisdictions with CIT < 12.5% (or EU non-cooperative list). |

*Reporting:* Form **`ODO-1`** (withholding tax return) submitted via eDavki on the date of payment (or by 15th of following month for certain EU exempt payments via `ODO-2`).

### 2.4 Local, Business & Transaction Taxes

| Tax / Levy | Rate / Basis | Liable Party & Filing |
| --- | --- | --- |
| **Real Estate Transfer Tax (`DPN` — *Davek na promet nepremičnin*)** | **2%** on contract value (or assessed value) | Applied on paid transfers where **VAT does not apply** (e.g., resale dwellings, land). Statutory payer: **seller** (commonly shifted to buyer by contract). Return due within **15 days** of contract. |
| **Building Land Use Fee (`NUSZ` — *Nadomestilo za uporabo stavbnega zemljišča*)** | **Municipal rate** (by plot/building area, use, zone coefficient) | Assessed annually by each municipality (*občina*) via FURS payment orders; primary recurring local property tax while national real estate tax reform remains pending. |
| **Bank Balance Sheet Tax (`ZORZFS`, 2024–2028)** | **0.2%** / year on average monthly balance sheet total | Banks & savings banks operating in Slovenia. Capped at **30% of profit from ordinary activities before the levy** for the tax year. Upheld by Constitutional Court. |
| **Financial Services Tax (`DFS`)** | **8.5%** on commissions/fees | VAT-exempt financial & brokerage services (excl. interest & insurance). |
| **Insurance Premium Tax (`DPZP`)** | **8.5%** of gross premiums | Non-life insurance contracts (certain exemptions apply). |
| **Payroll / Local Business Taxes** | **None** | No municipal trade tax or separate payroll surcharge beyond social security. |

### 2.5 Statutory Accounting, Financial Reporting & Audit

- **Accounting Standards:** **SRS 2024** (*Slovenski računovodski standardi 2024*) for domestic entities; **IFRS** (EU-endorsed) mandatory for listed entities and consolidated accounts of PIEs, optional for others.
- **Bookkeeping:** Double-entry mandatory for `d.o.o.`, `d.d.`, cooperatives, and larger `s.p.` Eligible small `s.p.` may use single-entry (*enostavno knjigovodstvo*); *normiranci* keep statutory tax records of issued invoices/revenues.
- **Company Size & Audit Thresholds (`ZGD-1M`, Official Gazette Dec 2024, transposing EU Directive 2023/2775):** Meet **≥ 2 of 3 criteria** for **2 consecutive financial years**:

| Category | Avg Employees | Net Turnover (EUR) | Balance Sheet Total (EUR) | Statutory Audit |
| --- | --- | --- | --- | --- |
| **Micro** | ≤ 10 | ≤ €900,000 *(was €700k)* | ≤ €450,000 *(was €350k)* | Exempt |
| **Small** | ≤ 50 | ≤ €10,000,000 *(was €8M)* | ≤ €5,000,000 *(was €4M)* | Exempt *(unless PIE/covenant)* |
| **Medium** | ≤ 250 | ≤ €50,000,000 *(was €40M)* | ≤ €25,000,000 *(was €20M)* | **Mandatory** |
| **Large / PIE** | > 250 | > €50,000,000 | > €25,000,000 | **Mandatory** |

- **AJPES Annual Report Filing:** Due **31 March** *(3 months after FY-end)* for statistical reporting and public publication (consolidated reports due 4 months after FY-end; *audited* small/medium/large publication may follow within 8 months if audit pending, though unaudited statistical filing is still due 31 March). *Normiranci* do **not** file annual reports with AJPES.
- **Retention Periods:**
  - General accounting books, trial balances, journals, VAT invoices: **10 years** after end of calendar year (`ZDDV-1`, SRS 2024).
  - Real-estate VAT invoices: **20 years**.
  - Annual financial statements & payroll/labour-cost records (`ZEPDSV`): **Permanent** archival value.

### 2.6 E-Invoicing, Fiscalization & Export Formats

| Regime | Mandate / Status | Format & Delivery Route |
| --- | --- | --- |
| **B2G E-Invoicing** | **Mandatory since 2015** | **`e-SLOG 2.0`** (EN 16931 compliant XML) delivered to public-budget users via **UJP** single entry point. |
| **B2B E-Invoicing (`ZIERDED`, OJ 85/2025)** | **Mandatory from 1 January 2028** *(provider registration opens 1 Apr 2027; **UJP provider list 1 Oct 2027**)* | All entities in Slovenian Business Register (`d.o.o.`, `d.d.`, branches, `s.p.`) for domestic B2B. Structured XML (**`e-SLOG 2.0`** / **EN 16931** / Peppol BIS); **plain PDFs/emails non-compliant**. Decentralized exchange via certified e-delivery providers, Peppol, or direct API; **no real-time FURS invoice clearance**. Non-established VAT-only foreign entities excluded. *(Distinguish national 2028 mandate from EU ViDA 2030 digital-reporting timeline.)* |
| **B2C Fiscal Cash Registers (`ZDavPR` — *Davčne blagajne*)** | **Mandatory since 2016** | Real-time online signing & verification of every cash/card/non-bank-transfer invoice with FURS. Generates **`EOR`** (unique invoice ID) + **`ZOI`** (issuer protective mark) + QR code on receipt. |
| **Electronic VAT Ledgers (`KIR` / `KPR`)** | **Mandatory since 1 July 2025** | Published FURS **XML** or **JSON** schema (or official eDavki CSV converter ZIP). |

---

## 3. Personal Taxes (Individuals, `s.p.`, Investors, Expats)

### 3.1 Tax Residency (`ZDoh-2` Art. 6)

An individual is a Slovenian **tax resident** (taxed on worldwide income) if they meet **any** of the following:
1. Officially registered **permanent residence** (*stalno prebivališče*) in Slovenia;
2. **Habitual abode / center of vital interests** (personal and economic ties) in Slovenia; or
3. Physically present in Slovenia for **more than 183 days** (continuously or intermittently) in a calendar year.

Non-residents are taxed only on Slovenian-sourced income.

### 3.2 Personal Income Tax (`Dohodnina` — `ZDoh-2`, 2026 Official Gazette No. 104/25)

**Annual 2026 Tax Brackets (Net Taxable Base after SS, OZP & Allowances):**

| Annual Net Tax Base (EUR) | Tax Formula (EUR) | Marginal Rate |
| --- | --- | --- |
| Up to **€9,721.43** | `16%` | **16%** |
| **€9,721.43 – €28,592.44** | `€1,555.43 + 26%` over €9,721.43 | **26%** |
| **€28,592.44 – €57,184.88** | `€6,461.89 + 33%` over €28,592.44 | **33%** |
| **€57,184.88 – €82,346.23** | `€15,897.40 + 39%` over €57,184.88 | **39%** |
| Over **€82,346.23** | `€25,710.33 + 50%` over €82,346.23 | **50%** |

**Monthly 2026 Payroll Prepayment Scale (Main Employer):**

| Monthly Net Tax Base (EUR) | Tax Formula (EUR) | Marginal Rate |
| --- | --- | --- |
| Up to **€810.12** | `16%` | **16%** |
| **€810.12 – €2,382.70** | `€129.62 + 26%` over €810.12 | **26%** |
| **€2,382.70 – €4,765.41** | `€538.49 + 33%` over €2,382.70 | **33%** |
| **€4,765.41 – €6,862.19** | `€1,324.78 + 39%` over €4,765.41 | **39%** |
| Over **€6,862.19** | `€2,142.53 + 50%` over €6,862.19 | **50%** |

**General Allowance (*Splošna olajšava*) — 2026:**
- **Total annual income > €17,766.18:** Flat base general allowance = **€5,551.93 / yr** (**€462.66 / mo**).
- **Total annual income ≤ €17,766.18:** Increased allowance = `5,551.93 + (20,832.39 − 1.17259 × total_income)`. *(Note: at `€17,766.18`, the formula yields **`€5,551.87`** — a **`€0.06` rounding seam** vs the flat `€5,551.93` base.)*
- **Filing / Informative Calculation (`IID`):** FURS issues prefilled *Informativni izračun dohodnine* in **two batches**: **31 March** (simple earners) and **31 May** (dependents, business income, foreign income). Deemed final unless appealed within **30 days** via eDavki. If not received by 15 June, taxpayer must file manual `Doh` return by **31 July**.

### 3.3 Self-Employed / Sole Traders (`s.p.`) & `Normiranci` (2026)

> **CRITICAL 2026-12-06 REFERENDUM NOTE:** Parliament passed `ZIURS` in May 2026 to raise `normiranci` caps to **€150,000** (full-time) and **€70,000** (part-time). **Voters rejected `ZIURS` in the 6 December 2026 referendum.** Therefore, **`ZPZR`** (*Zakon o pravici do zimskega regresa ter prenovi ugotavljanja davčne osnove z upoštevanjem normiranih odhodkov*, effective 1 Jan 2026) **fully governs 2026 and 2027**.

#### A. `Normiranci` Flat-Expense Regime (`ZPZR` — Active 2026 & 2027)

| Regime Type | 2-Yr Avg Revenue Cap (Exit) | Flat-Expense Brackets (Annual Revenue) | Progressive Final (Cedular) Tax Rate |
| --- | --- | --- | --- |
| **Full-time `s.p.`** *(insured ≥9 mo/yr / ≥75% hours)* | **€120,000** | `€0 – €60,000`: **80%** flat cost<br>`> €60,000`: **0%** flat cost | **20%** on tax base ≤ **€72,000**<br>**35%** on tax base > **€72,000** |
| **Mixed-status `s.p.`** | **€85,000** | Proportional / statutory `ZPZR` rule | Cedular **20% / 35%** |
| **Part-time (`Popoldanski`) `s.p.`** *(not full-time self-insured)* | **€50,000** | `€0 – €12,500`: **80%** flat cost<br>`€12,500 – €30,000`: **40%** flat cost<br>`> €30,000`: **0%** flat cost | **20%** on tax base ≤ **€33,000**<br>**35%** on tax base > **€33,000** |

- **Tax return (`DohDej`):** Due **31 March** via eDavki. *Normiranci* tax is **final** (not aggregated with `Dohodnina` brackets) and **no AJPES annual report** is required.
- *Standard (actual-expense) `s.p.`*: Taxed under progressive `Dohodnina` brackets (16%–50%), files `DohDej` + AJPES annual report by **31 March**.

#### B. Mandatory Monthly Social Security Contributions (`s.p.`, 2026)

Derived from SURS 2025 average gross monthly wage of **€2,536.03** (effective March 2026 – February 2027):

| Category | Monthly Base | Rate / Breakdown | Total Monthly Due |
| --- | --- | --- | --- |
| **Full-time `s.p.` (Minimum)** | **€1,521.62** *(60% of €2,536.03)* | **40.20%** total (`PIZ` 24.35% + `ZZ` 13.45% + `Parental` 0.20% + `Unemp` 0.20% + **`DO` Long-Term Care 2.00%**) = **€611.68** (per-fund) + **`OZP`** (`€37.17` Jan–Feb / `€39.36` Mar–Feb) | **€648.85 / mo** *(Jan–Feb 2026)*<br>**€651.04 / mo** *(Mar 2026–Feb 2027)* |
| **Full-time `s.p.` (Maximum)** | **€8,876.11** *(3.5× €2,536.03)* | 40.20% + `OZP` €39.36 | **€3,607.57 / mo** |
| **Part-time (`Popoldanski`) `s.p.`** | Flat statutory basis | Jan–Mar 2026: **€110.11/mo**<br>Apr–Dec 2026: **`ZPIZ` €52.05 + `ZZZS` €54.53 + `DO` €6.43** *(OZP paid via main employer, not doubled)* | **€113.01 / mo** *(Apr–Dec 2026)* |

*(Base & starter rules: actual full-time `s.p.` social base is **75% of prior-year profit + SS** clamped to `[€1,521.62, €8,876.11]`. First-time registrations qualify for **PIZ starter reductions**: **50%** off PIZ in year 1 and **30%** off PIZ in year 2.)*

*Filing & Payment:* Monthly `OPSVZ` return via eDavki by the **15th**, payment due by the **20th** of the following month. *(Popoldanski payment accounts: `SI56 0110 0888 2000 003` ref `SI19 <taxNo>-44008` for ZPIZ; `SI56 0110 0888 3000 073` ref `SI19 <taxNo>-45004` for ZZZS+DO.)*

### 3.4 Employment, Payroll & Social Security (2026)

| Contribution Component | Employee Rate | Employer Rate | Total |
| --- | --- | --- | --- |
| Pension & Disability (`PIZ`) | 15.50% | 8.85% | 24.35% |
| Health Insurance (`ZZ`) | 6.36% | 6.56% | 12.92% |
| Workplace Injury / Disease | — | 0.53% | 0.53% |
| Unemployment Insurance | 0.14% | 0.06% | 0.20% |
| Parental Protection | 0.10% | 0.10% | 0.20% |
| **Long-Term Care (`DO`, since 1 Jul 2025)** | **1.00%** | **1.00%** | **2.00%** |
| **Total Percentage-Based SS** | **23.10%** *(was 22.10%)* | **17.10%** *(was 16.10%)* | **40.20%** |
| **Fixed Compulsory Health (`OZP`)** | **€39.36 / mo** *(from 1 Mar 2026; €37.17 Jan–Feb 2026)* | — | **€39.36 / mo** |

*Important:* **OZP reduces the employee's PIT (`Dohodnina`) tax base** in the same manner as percentage-based compulsory social contributions.

**Key 2026 Statutory Employment Parameters:**

| Item | 2026 Value | Tax Treatment / Rule |
| --- | --- | --- |
| **Minimum Wage (full-time gross)** | **€1,481.88 / mo** | Up from €1,277.72 in 2025. Payday max 18 days after month-end. |
| **Min Employee Social Base (Mar 2026–Feb 2027)** | **€1,521.62 / mo** | 60% of SURS 2025 avg gross wage (€2,536.03). Shortfall top-up applies if gross < €1,521.62. |
| **SURS Avg Gross Wage (2025 reference)** | **€2,536.03 / mo** | 2026 monthly rolling SURS average tracked around €2,600–€2,750 gross. |
| **Annual Leave Pay (`Regres`)** | Min **€1,481.88** | **Tax- & SS-free** up to **100% of latest published SURS avg monthly gross wage**. Due by **1 July 2026** (1 Nov if illiquid). |
| **Winter Bonus (`Zimski regres`, `ZPZR`)** | **€740.94** *(50% of min wage)* | Cash only; due max 18 days after Nov pay period (~18 Dec). SS-free up to €740.94. **From 2026:** PIT-exempt combined with *poslovna uspešnost* up to **100% avg wage** (2025 transitional year was exempt separately). |
| **Meal Allowance (*Malica*)** | **€7.96 / day** | Tax-free cap (≥4 hrs worked); +€0.99/hr beyond 8 hrs if ≥10-hr day. |
| **Commute Allowance (*Prevoz*)** | **€0.21 / km** *(both ways)* | Tax-free cap (or public transport cost); min **€140/mo** tax-free threshold if low distance. |
| **Sickness Pay** | First **30 working days** employer-borne | ZZZS compulsory insurance from working day 31. |
| **Mandatory Onboarding / Payroll Forms** | **`M-1`** before start of work; **`REK-O` (+ `iREK`)** on payday | Remit withheld PIT + SS within **5 days** of payment. |

### 3.5 Investments, Capital Gains, Dividends, Interest, Rental & Crypto

| Asset / Income | 2026 Tax Rate & Rules | Filing Form / Deadline |
| --- | --- | --- |
| **Dividends** | **25% final (cedular) tax** | Domestic payer withholds; foreign dividends reported on **`Doh-Div`** by **28 Feb**. |
| **Interest** | **25% final tax**; **first €1,000 exempt** on classic EU/EEA bank deposits | Non-withheld / foreign interest reported on **`Doh-Obr`** by **28 Feb**. |
| **Rental Income** | **25% final tax**; **10% statutory flat-cost deduction** (effective **22.5%** on gross) or proven actual expenses | **`Doh-Odd`** by **28 Feb** (if rented to non-withholding natural persons). |
| **Capital Gains (Shares, ETFs, Securities, Real Estate)** | **Tapering final tax (FIFO mandatory):**<br>• 0–5 yrs: **25%**<br>• >5–10 yrs: **20%**<br>• >10–15 yrs: **15%**<br>• >15 yrs: **0%** *(exempt)* | Includes **ETFs** (same 25/20/15/0 taper). 1% normalized buy/sell costs (or actual broker fees). Report on **`Doh-KDVP`** (securities) or **`Doh-DNP`** (property) by **28 Feb**. Real estate owned since before 1 Jan 2002 is exempt. |
| **Cryptocurrency (Individuals)** | **Spot crypto untaxed** (dedicated 25% Crypto Tax Act `ZDDOKS`/`ZDDK` NOT enacted / withdrawn).<br>**Crypto CFDs & derivatives:** **25%** (`ZDDOIFI-B`, declining with holding period per statute).<br>**Mining / staking business:** **other income** (`ZDoh-2` Art. 105) or business income if systematic. | **DAC8 / CARF reporting active from 1 Jan 2026** — CASPs collect & exchange data with FURS; **first DAC8 filing due 31 May 2027**. |

### 3.6 Wealth, Property & Inheritance / Gift Tax (`ZDDD`)

- **No annual net wealth tax.**
- **Inheritance & Gift Tax (`Davek na dediščine in darila`):**
  - **1st Order (spouse, cohabiting partner, children, grandchildren, adopted/stepchildren, sons/daughters-in-law):** **0% (fully exempt)**.
  - **Orders II–IV (parents, siblings, grandparents, third parties):** Progressive **5% – 39%** depending on class and value; movable assets/cash under **€5,000** exempt.
  - Real estate/high-value gift return due within **15 days** (inheritances handled *ex officio* from court ruling).

### 3.7 Inbound / Expat Relief (`ZDoh-2` Art. 113a)

- **Benefit:** Special PIT reduction/credit equal to **7% of gross salary** for up to **5 consecutive tax years**.
- **Conditions (all required):**
  1. Age **under 40** at employment start;
  2. **Not** a Slovenian tax resident (and no SI-source employment/business income) during the **2 consecutive prior tax years**;
  3. Employment contract gross salary **≥ 2× average annual wage** published by SURS;
  4. Slovenian tax-resident employer (or SI permanent establishment);
  5. Employed in Slovenia for **≥ 10 months** in each tax year claimed.
- **Administration:** Claimable monthly in payroll withholding via written declaration to employer, or annually in `IID` / eDavki.

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 Structured Parameter Table for `SiCountryFinanceHandler`

| Config Key | 2026 Value | Notes |
| --- | --- | --- |
| `countryCode` / `currency` / `locale` | `'SI'` / `'EUR'` / `'sl-SI'` | Eurozone, calendar-year personal tax. |
| `vatIdRegex` | `/^SI\d{8}$/` *(mod-11 check)* | Mod-11 weights `[8,7,6,5,4,3,2]`, `R∈{0,1}→0`. |
| `taxNumberRegex` | `/^\d{8}$/` *(mod-11 check)* | *Davčna številka* (no `SI` prefix). |
| `businessRegRegex` | `/^\d{10}$/` *(alphanumeric from end-Jun 2027)* | *Matična*; weights `[7,6,5,4,3,2]`, `R=1→0`, `R=0` not issued; AJPES `a000001000` (no check digit) from end-Jun 2027. |
| `personalIdRegex` | `/^\d{13}$/` *(strict mod-11, reject R=1)* | *EMŠO*. |
| `ibanRegex` | `/^SI\d{17}$/` | ISO 13616 mod-97 (do NOT hardcode `SI56`). |
| `vatRates` | `{ standard: 0.22, reduced: 0.095, superReduced: 0.05, exempt: 0 }` | `DDV` (`ZDDV-1`). |
| `vatRegistrationThresholdEur` | `{ baseline: 60_000, currentYearTolerance: 66_000 }` | `ZDDV-1` Arts. 94/94.a (from 2025-01-01). |
| `vatGroupsActive` | `true` *(monthly filing mandatory)* | `ZDDV-1O` Art. 5.a (live 2026-01-01). |
| `vatInputCreditLimitYears` | `5` *(pre-2025 through `2030-12-31`)* | Transitional cap. |
| `euSmeThresholdEur` | `{ domestic: 60_000, euWide: 100_000 }` | Cross-border SME scheme. |
| `vatQuarterlyTurnoverLimitEur` | `210_000` | Monthly mandatory first 12 mo & VAT groups. |
| `vatFilingDueRule` | `'last_working_day_next_month'` / `'day_20_if_rp_o'` | Prefill eligible if `KIR`/`KPR` filed ≥3 working days early. |
| `intrastatThresholds2026Eur` | `{ arrivals: 300_000, dispatches: 280_000 }` | Monthly by 15th. |
| `citRate` | `0.22` *(effective 2024–2028; 0.19 from 2029)* | `DDPO` (`ZORZFS`). |
| `citDeadlines` | `{ returnDue: '03-31', topUpPayDue: '04-30', advanceDay: 20, monthlyAdvanceThresholdEur: 400 }` | `ZDavP-2P` 30-day top-up; advances due 20th. |
| `citLossCarryforward` | `{ years: 5, maxTaxBasePct: 0.50, pre2025Window: [2025, 2029] }` | `ZDDPO-2U` Art. 7 transitional window. |
| `interestLimitation` | `{ thinCap4to1Repealed: '2025-01-01', atadEbitdaPct: 0.30, safeHarbourEur: 3_000_000 }` | Higher of 30% EBITDA or €3M (`ZDDPO-2U`). |
| `citReliefs` | `{ rnd: 1.00, digitalGreen: 0.40, investment: 0.40, combinedCap: 0.63 }` | `ZDDPO-2` Art. 59.a. |
| `whtRates` | `{ dividends: 0.15, interest: 0.15, royalties: 0.15, lowTaxServices: 0.15 }` | 0% EU Directives where eligible. |
| `bankBalanceSheetTax` | `{ rate: 0.002, capBasis: 'profit_ordinary_activities_before_levy', profitCapPct: 0.30, endDate: '2028-12-31' }` | Financial institutions only. |
| `realEstateTransferTax` | `0.02` | `DPN` when VAT exempt. |
| `pitBrackets2026Annual` | `[[9721.43, 0.16], [28592.44, 0.26], [57184.88, 0.33], [82346.23, 0.39], [Infinity, 0.50]]` | OJ 104/25. |
| `pitGeneralAllowance2026Annual` | `{ base: 5551.93, threshold: 17766.18, intercept: 20832.39, slope: 1.17259 }` | Monthly base `462.66`. |
| `socialSecurity2026` | `{ employeePct: 0.2310, employeeLtc: 0.01, employerPct: 0.1710, employerLtc: 0.01, ozpJanFeb: 37.17, ozpMarDec: 39.36, ozpDeductsPitBase: true }` | `DO` + `OZP` mandatory. |
| `payroll2026` | `{ minWage: 1481.88, minSocialBaseMar26: 1521.62, avgWage2025: 2536.03, regresMin: 1481.88, zimskiRegres: 740.94, mealMaxDaily: 7.96, commutePerKm: 0.21 }` | Payday `REK-O`; remit +5 days. |
| `normiranci2026` | `{ fullTimeAvgCap: 120_000, fullTimeExpenseCap: 60_000, fullTimeTier2Base: 72_000, mixedAvgCap: 85_000, partTimeAvgCap: 50_000, partTimeTier2Base: 33_000, rates: [0.20, 0.35] }` | `ZPZR` (post-`ZIURS` referendum rejection 2026-12-06). |
| `investmentTax` | `{ dividends: 0.25, interest: 0.25, euBankInterestExempt: 1000, rental: 0.25, rentalFlatCost: 0.10, cgtSchedule: [[0,0.25],[5,0.20],[10,0.15],[15,0.00]], spotCryptoTaxEnacted: false, cryptoCfdRate: 0.25, dac8FirstFiling: '2027-05-31' }` | ETFs follow CGT taper; mining Art. 105; DAC8 active. |
| `expatRelief` | `{ art: '113a', grossCreditPct: 0.07, maxYears: 5, maxAge: 40, minAvgWageMultiple: 2 }` | Non-res prior 2 yrs. |
| `exportFormats` | `['KIR_XML', 'KPR_XML', 'KIR_JSON', 'KPR_JSON', 'DDV_O_XML', 'RP_O_XML', 'REK_O_XML', 'E_SLOG_2_0_XML', 'EN16931_UBL']` | `B2B` `ZIERDED` mandate 2028-01-01. |
| `retentionYears` | `{ accountingAndVat: 10, realEstateVat: 20, payrollAndFinancialStatements: 'permanent' }` | SRS 2024 / `ZEPDSV`. |

### 4.2 Worked 2026 Demo Scenario — Slovenian `d.o.o.`

**Assumptions:** Single-owner `d.o.o.`, calendar year 2026, VAT-registered (monthly `DDV-O` + `KIR`/`KPR`), 1 full-time employee at **€3,500.00 gross/mo** (main employer, base general allowance, no dependents), €200,000 net taxable sales (22% `DDV`), €50,000 net taxable purchases (22% `DDV`), **€100,000.00 pre-tax accounting & taxable profit** (before optional R&D/investment reliefs), full after-tax profit distributed as dividend to individual Slovenian resident owner.

#### A. Monthly & Full-Year 2026 Employee Payroll (`€3,500.00` Gross/Month)

| Line Item | Mar–Dec 2026 (Monthly, `OZP €39.36`) | Jan–Feb 2026 (Monthly, `OZP €37.17`) | Full Year 2026 Actual |
| --- | ---: | ---: | ---: |
| **Gross Salary** | **€3,500.00** | **€3,500.00** | **€42,000.00** |
| − Employee `PIZ` (15.50%) | €542.50 | €542.50 | €6,510.00 |
| − Employee `ZZ` (6.36%) | €222.60 | €222.60 | €2,671.20 |
| − Employee Unemployment (0.14%) | €4.90 | €4.90 | €58.80 |
| − Employee Parental Protection (0.10%) | €3.50 | €3.50 | €42.00 |
| − Employee Long-Term Care `DO` (1.00%) | €35.00 | €35.00 | €420.00 |
| **Total Employee %-Based SS (23.10%)** | **€808.50** | **€808.50** | **€9,702.00** |
| − Compulsory Health `OZP` (fixed, PIT-deductible) | €39.36 | €37.17 | €467.94 |
| **Total Employee Social Contributions** | **€847.86** | **€845.67** | **€10,169.94** |
| − Base General Allowance (*Splošna olajšava*) | €462.66 | €462.66 | €5,551.93 |
| **PIT Taxable Base (`Dohodnina`)** | **€2,189.48** | **€2,191.67** | **€26,278.13** |
| − PIT (`129.62 + 26% × (base − 810.12)` mo / annual) | **€488.25** | **€488.82** | **€5,860.17** *(sum of mo prepayments: €5,860.14; €0.03 rounding)* |
| **Net Salary Paid to Employee** | **€2,163.89** | **€2,165.51** | **€25,969.89** |
| **Employer `PIZ` (8.85%)** | €309.75 | €309.75 | €3,717.00 |
| **Employer `ZZ` (6.56%)** | €229.60 | €229.60 | €2,755.20 |
| **Employer Injury (0.53%)** | €18.55 | €18.55 | €222.60 |
| **Employer Unemployment (0.06%)** | €2.10 | €2.10 | €25.20 |
| **Employer Parental (0.10%)** | €3.50 | €3.50 | €42.00 |
| **Employer Long-Term Care `DO` (1.00%)** | €35.00 | €35.00 | €420.00 |
| **Total Employer SS (17.10%)** | **€598.50** | **€598.50** | **€7,182.00** |
| **Total Employer Base Salary Cost** | **€4,098.50** | **€4,098.50** | **€49,182.00** |

> *Statutory 2026 cash add-ons outside base €3,500/mo:* Minimum annual leave pay (**`regres` €1,481.88**, due 1 Jul, tax- & SS-free up to 100% avg wage) + mandatory **Winter Bonus (`zimski regres` €740.94**, due ~18 Dec, SS-free and PIT-exempt if combined with *poslovna uspešnost* ≤ 100% avg wage). Plus applicable meal (`≤ €7.96/day`) and commute (`≤ €0.21/km`) reimbursements.

#### B. Corporate Tax (`DDPO` 22%) & Full Dividend Extraction (25%)

| Step | Amount (EUR) | Calculation |
| --- | ---: | --- |
| **Pre-tax Corporate Profit** | **€100,000.00** | Taxable base (no reliefs applied) |
| − Corporate Income Tax (`DDPO` 22%) | **€22,000.00** | `€100,000 × 22%` *(return 31 Mar 2027; **top-up payment due 30 Apr 2027**)* |
| **After-Tax Distributable Profit** | **€78,000.00** | `€100,000 − €22,000` |
| − Final Dividend Tax (`Doh-Div` / WHT 25%) | **€19,500.00** | `€78,000 × 25%` *(withheld at distribution)* |
| **Net Dividend to Owner** | **€58,500.00** | `€78,000 − €19,500` |
| **Combined Effective Tax Rate** | **41.50%** | `(€22,000 + €19,500) / €100,000` |

> *Note on R&D / Investment / Digital-Green Reliefs:* If the `d.o.o.` claimed maximum Art. 59.a allowances (**63% cap**), taxable base drops to **€37,000.00** and `DDPO` falls to **€8,140.00** (**8.14%** effective CIT).

#### C. Annual VAT Summary (`DDV` 22% — Reconciled to `KIR` / `KPR` & `DDV-O`)

| VAT Bucket | Net Base (EUR) | `DDV` (22%) (EUR) | Ledger |
| --- | ---: | ---: | --- |
| Taxable Domestic Output Sales | €200,000.00 | **€44,000.00** | `KIR` |
| Deductible Domestic Input Purchases | €50,000.00 | **€11,000.00** | `KPR` |
| **Net `DDV` Payable (`DDV-O`)** | — | **€33,000.00** | `KIR − KPR` |

#### D. Reference Comparison — Full-Time `Normirani s.p.` Under `ZPZR` (2026)

- At **€60,000** revenue: 80% flat cost (€48,000) → taxable base **€12,000** × 20% = **€2,400** final tax (**4.0%** eff.). 75% prior-profit base (`€9,000/yr = €750/mo`) falls below the €1,521.62 minimum base, so full-time `s.p.` pays min SS (**€648.85/mo** Jan–Feb + **€651.04/mo** Mar–Dec = **€7,808.10/yr**; *excluding year 1/2 PIZ starter reductions*).
- At **€120,000** revenue: flat cost capped at €48,000 (0% above €60k) → taxable base **€72,000** × 20% = **€14,400** final tax (**12.0%** eff.; any base > €72,000 taxed at **35%**). **Actual social base** is **75% of €72,000 = €54,000/yr (`€4,500.00/mo`)**, yielding **`€1,848.36/mo`** Mar–Dec (`€1,846.17/mo` Jan–Feb) = **`€22,175.94/yr`** (~€1,848/mo, **NOT** the minimum €651.04/mo).

---

## 5. Official Sources & Verification Date

**Verification Date:** `2026-12-20`

| Authority / Domain | Official URL |
| --- | --- |
| **FURS** — Financial Administration of the Republic of Slovenia | https://www.fu.gov.si |
| **FURS** — 2026 `Dohodnina` Scale & General Allowance (OJ 104/25) | https://www.fu.gov.si (search: *Lestvica za odmero dohodnine 2026*) |
| **FURS** — 2026 Minimum Social Insurance Base (Mar 2026–Feb 2027) | https://www.fu.gov.si/novica/najnizja_osnova_za_obracun_prispevkov_za_socialno_varnost_za_osebe_v_delovnem_razmerju_1-16145/ |
| **FURS** — `REK-O` Payroll Return Forms | https://www.fu.gov.si/davki_in_druge_dajatve/podrocja/dohodnina/rek_obrazci/ |
| **FURS** — `KIR` / `KPR` Reconciliation & Mismatch Guide | https://www.fu.gov.si/novica/preverjanje_oddaje_in_usklajenosti_evidenc_ddv-15997/ |
| **eDavki** — Electronic Tax Filing & `KIR`/`KPR` XML/JSON Schemas | https://edavki.durs.si/EdavkiPortal/%5B1547210%5D/OpenPortal/Pages/Technicals/FormsXml.aspx |
| **eDavki** — Official CSV Converter (`KIR`/`KPR`) | https://edavki.durs.si/EdavkiPortal/OpenPortal/commonPages/documents/New_CSV_Prevajalnik.aspx |
| **PISRS** — `ZDDV-1` (VAT Act) | https://pisrs.si/Pis.web/pregledPredpisa?id=ZAKO4701 |
| **PISRS** — `ZDDV-1` Art. 85b (`KIR`/`KPR` Amendment) | https://pisrs.si/Pis.web/pregledPredpisa?id=ZAKO9042 |
| **PISRS** — `ZDDPO-2` (Corporate Income Tax Act) | https://pisrs.si (search: `ZDDPO-2`) |
| **PISRS** — `ZEPDSV` (Permanent Labour-Cost Records) | https://pisrs.si/Pis.web/pregledPredpisa?id=ZAKO4400 |
| **GOV.SI** — `ZIERDED` B2B E-Invoicing Act (1 Jan 2028) | https://www.gov.si/novice/2025-10-23-drzavni-zbor-sprejel-zakon-o-izmenjavi-elektronskih-racunov-in-drugih-elektronskih-dokumentov/ |
| **GOV.SI** — Public-Budget E-Invoice Exchange (`UJP`) | https://www.gov.si/teme/izmenjava-e-racunov-s-proracunskimi-uporabniki/ |
| **GOV.SI** — Mandatory Minimum Wage 2026 | https://www.gov.si/teme/minimalna-placa/ |
| **AJPES** — Business Register & Annual Financial Reports | https://www.ajpes.si |
| **SPOT** — Bookkeeping & Invoice Retention | https://spot.gov.si/sl/teme/vodenje-poslovnih-knjig |
| **SPOT** — VAT Calendar & Deadlines | https://spot.gov.si/sl/teme/davek-na-dodano-vrednost-ddv |
| **SPOT** — `M-1` Compulsory Insurance Registration | https://spot.gov.si/en/info/employees/social-security-and-insurance/registration-for-compulsory-social-security-insurance-m1-form |
| **ZZZS** — Sickness Compensation & `OZP` | https://zavarovanec.zzzs.si |
| **SURS** — Average Wages & Intrastat Statistics | https://www.stat.si |

---

## Independent Grok 4.7 Review Verification (2026-12-20)

Applied independent Grok 4.7 review corrections and additions (all changed arithmetic verified in Python):
- **Thin cap & DDPO deadlines:** Removed repealed **4:1** shareholder debt-to-equity rule (repealed by `ZDDPO-2U`, 1 Jan 2025); retained ATAD surplus-interest rule (**higher of 30% EBITDA or €3,000,000**) and added `interestLimitation` to §4.1. Fixed advance instalments to **20th** (not 10th; monthly vs quarterly split at €400) and annual top-up payment to **30 April** (`ZDavP-2P`, 30 days after 31 March filing).
- **Identifiers:** Fixed IBAN regex to **`^SI\d{17}$`** (+ ISO 13616 mod-97, not `^SI56\d{15}$`). Fixed *Matična številka* mod-11 rule (`K = 11 - R`, `R = 1 → K = 0`, `R = 0` serial **not issued**), plus AJPES alphanumeric format from **end-June 2027** (`a000001000`, no check digit).
- **Additions:** Pre-2025 losses usable **2025–2029** (`ZDDPO-2U` Art. 7); VAT **€60,000 → €66,000** current-year tolerance (`ZDDV-1` Arts. 94/94.a); **VAT groups** live since **1 Jan 2026** (`ZDDV-1O` Art. 5.a, monthly filing); **5-year input VAT credit limit** (pre-2025 through 31 Dec 2030); bank levy 30% cap clarified as **profit from ordinary activities before levy**; `ZIERDED` UJP provider list **1 Oct 2027** & ViDA timeline nuance.
- **Personal / crypto / demo notes:** Full-time `s.p.` **€648.85** (Jan–Feb 2026) vs **€651.04** (Mar 2026–Feb 2027), plus year 1/2 starter reductions & 75% prior-profit base. Spot crypto untaxed vs crypto CFDs/derivatives **25%** (`ZDDOIFI-B`), ETFs 25/20/15/0 taper, mining other income (Art. 105), first DAC8 filing **31 May 2027**. Added **€0.06 allowance seam** note at `€17,766.18` (`€5,551.87` vs `€5,551.93`) and fixed `€120k normirani` actual social base (**75% of €72k = €4,500/mo**, **`€1,848.36/mo`** Mar–Dec / **`€22,175.94/yr`**, not minimum).
