# Sweden (SE) — 2026 Commercial & Personal Financial and Tax Legislation Dossier

**Verification Date:** 2026-12-20  
**Target Subsystem:** Nessie CFO & Finance (`SeCountryFinanceHandler`, Swedish AB / Enskild näringsverksamhet / Payroll / SIE4 / Momsdeklaration)  
**Tax & Income Year Covered:** 2026 (including Budgetpropositionen 2026, the 1 Jan 2026 3:12 *fåmansföretag* reform, temporary 1 Apr 2026 food VAT cut, temporary 1 Apr 2026 youth employer contribution cut, SINK step-down, ISK SEK 300,000 tax-free floor, DAC8 crypto reporting, and Bolagsverket digital filing status)

> [!NOTE]
> Cross-references existing Nessie platform skills:
> - [`docs/platform-skills/finance-accounting-se/SKILL.md`](../../platform-skills/finance-accounting-se/SKILL.md)
> - [`docs/platform-skills/finance-accounting-se/employment.md`](../../platform-skills/finance-accounting-se/employment.md)

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Attribute | Value / Rule |
| --- | --- |
| **Country Name / ISO Code** | Sweden (`SE`, ISO 3166-1 alpha-2; `SWE` alpha-3) |
| **Currency** | Swedish krona (`SEK`, symbol `kr`; ISO 4217 numeric `752`). Statutory accounting currency is SEK; EUR is permitted only for qualifying legal forms under *Bokföringslagen (1999:1078)* ch. 4 § 6. |
| **Calendar / Fiscal Year** | Personal taxpayers: strict calendar year (1 Jan – 31 Dec). Companies (AB): calendar year or permitted split financial year (*brutet räkenskapsår* ending last day of any calendar month; *förlängt/förkortat* up to 18 months on formation/change). |
| **Primary Tax Authority** | **Skatteverket** (Swedish Tax Agency) — <https://www.skatteverket.se> |
| **Company Registry** | **Bolagsverket** (Swedish Companies Registration Office) — <https://www.bolagsverket.se> |
| **Statistics / Intrastat** | **Statistiska centralbyrån (SCB)** — <https://www.scb.se> |
| **Central Bank / Reference Rates** | **Sveriges Riksbank** (<https://www.riksbank.se>) & **Riksgälden** (sets *statslåneränta*, <https://www.riksgalden.se>) |
| **Accounting Standards Body** | **Bokföringsnämnden (BFN)** — <https://www.bfn.se> |
| **Property Registration / Stamp Duty** | **Lantmäteriet** — <https://www.lantmateriet.se> |
| **Expert Tax Board** | **Forskarskattenämnden** — <https://www.forskarskattenamnden.se> |

### Statutory Base Amounts & Reference Rates (2026)

| Constant | 2026 Value | Notes / Effective Usage |
| --- | --- | --- |
| **Prisbasbelopp (PBB)** | **SEK 59,200** | Price base amount for 2026 (sickness benefits, *grundavdrag*, *jobbskatteavdrag*, *kassaregister* 4× PBB = SEK 236,800, *expertskatt* 1.5× PBB = > SEK 88,800/mo). |
| **Förhöjt prisbasbelopp** | **SEK 60,500** | Enhanced price base amount for 2026. |
| **Inkomstbasbelopp (IBB 2026)** | **SEK 83,400** | Income base amount for 2026 (pension ceiling 8.07× IBB = SEK 673,038; **3:12 *grundbelopp* for income year 2027** will be 4× SEK 83,400 = SEK 333,600). |
| **Prior-Year IBB (IBB 2025)** | **SEK 80,600** | **Governs 2026 3:12 calculations:** *grundbelopp* = 4× SEK 80,600 = **SEK 322,400**; *löneavdrag* = 8× SEK 80,600 = **SEK 644,800**. |
| **Statslåneränta (30 Nov 2025)** | **2.55%** | Governs FY 2026 *periodiseringsfond* imputed income (2.55%), ISK 2026 *schablonränta* (2.55% + 1.00% = **3.55%**), and 2026 *räntefördelning* (+8.55% positive / +3.55% negative). *(Note: 30 Nov 2026 rate set at **2.88%**, governing FY 2027.)* |

### Statutory Identifier Formats & Validation Regexes

| Identifier | Format / Structure | Regex (canonical stripped) | Validation & Notes |
| --- | --- | --- | --- |
| **Momsreg.nr (VAT ID)** | `SE` + 10-digit org.nr (or 10-digit sole-trader ID) + `01` | `^SE\d{10}01$` | Last 2 digits are always `01`. Embedded 10 digits must pass Luhn (Mod 10) checksum. Verify via EU VIES. |
| **Organisationsnummer** | 10 digits `NNNNNN-NNNN` (digits 3–4 **≥ 20**) | `^\d{2}(?:[2-9]\d)\d{2}-?\d{4}$` | First digit indicates entity group (`5` = AB, `2` = public, `8` = non-profit/foundation, `9` = HB/KB). Digits 3–4 ≥ 20 distinguish it from *personnummer* (`01`–`12`). **Luhn (Mod 10)** check digit at position 10 (multiply positions 1–9 alternating 2,1,2,1..., sum digits). In 12-digit IT formats prefixed with `16` (e.g. `165560000000`). |
| **Personnummer** | `YYMMDD[-+]NNNN` or `YYYYMMDDNNNN` | `^(?:19\|20)?\d{2}(?:0[1-9]\|1[0-2])(?:0[1-9]\|[12]\d\|3[01])[-+]?\d{4}$` | Separator `-` under age 100, `+` from year turning 100. Calendar date validity + **Luhn (Mod 10)** over the **10-digit** form (`YYMMDDNNNN`). |
| **Samordningsnummer** | `YYMM(DD+60)[-+]NNNN` | `^(?:19\|20)?\d{2}(?:0[1-9]\|1[0-2])(?:6[1-9]\|[78]\d\|9[01])[-+]?\d{4}$` | Coordination number for non-residents/non-registered individuals. Birth day + **60** (range `61`–`91`). Valid calendar date after subtracting 60 + **Luhn (Mod 10)** over the 10-digit form. |

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporate Income Tax (*Bolagsskatt*)

| Rule | 2026 Statutory Setting |
| --- | --- |
| **Headline Rate** | **20.6%** flat on taxable profit (*Inkomstskattelagen*, IL). |
| **Periodiseringsfond (Tax Allocation Reserve)** | Up to **25%** of taxable profit may be deferred for up to **6 years** (FIFO reversal; 30% for sole traders/*enskild firma*). Carries annual imputed income (*schablonintäkt*) = opening reserve × *statslåneränta* (Nov 30 prior year). For FY 2026 ending in 2026, rate = **2.55%**, taxed at 20.6% (effective carrying cost **0.5253%/yr**). |
| **Interest Deduction Cap (*Ränteavdragsbegränsning*)** | **General rule:** net negative interest (*negativt räntenetto*) capped at **30% of tax EBITDA**. **Safe harbour (*förenklingsregeln*):** **SEK 5 million** per year (per group). Remaining disallowed interest may be carried forward up to 6 years. *(2026 legislative note: SOU 2024:37 proposed raising the safe harbour from SEK 5M to SEK 25M and removing the 6-year carryforward cap; however, the **final 2026 Budgetpropositionen did not enact the SEK 25M hike** — the safe harbour remains **SEK 5M** in 2026. Only EU-law adjustments to targeted anti-avoidance rules took effect.)* |
| **Participation Exemption (*Näringsbetingade andelar*)** | Dividends and capital gains on qualifying business-related shares are **100% tax-exempt** (unlisted shares always qualify; listed shares require ≥10% voting rights or business-related link + 1-year holding period). |
| **Loss Carryforwards (*Underskott*)** | **Indefinite** carryforward; no carryback. Subject to ownership-change restrictions (*beloppsspärr* capping usable losses at 200% of acquisition cost, and 5-year *koncernbidragsspärr*). |
| **Group Contributions (*Koncernbidrag*)** | Permitted between qualifying Swedish group companies (>90% direct/indirect ownership throughout the entire fiscal year) to achieve fiscal consolidation. |
| **Pillar Two (*Tilläggsskatt*)** | **15% global minimum effective tax** under *Lag (2023:875) om tilläggsskatt* (effective 1 Jan 2024) for Swedish MNE and domestic groups with consolidated revenues **≥ EUR 750 million** in ≥2 of the 4 preceding fiscal years. |
| **INK2 Filing Deadlines** | **Form:** *Inkomstdeklaration 2* (INK2 + INK2R/INK2S; plus N9 for interest limits where applicable). **General rule:** **6 months** after FYE (paper) or **7 months** after FYE (**electronic**). Example for FYE 31 Dec 2025 filed in 2026: **1 July 2026** (paper) / **1 August 2026** (digital). Other split-year cutoffs include 1 Nov and 15 Dec depending on FYE (weekends/holidays roll to next business day). *(Legacy e-service retirement notice: Skatteverket retires the legacy INK2 e-service on **29 December 2026** in favour of updated digital/SRU file submission channels.)* |
| **Preliminary Tax (*F-skatt*)** | Monthly preliminary corporate tax instalments due on the **12th** of each month (**17th** in January and August; **26th** / 27 Dec if large-employer schedule applies). Based on *Preliminär inkomstdeklaration*. |

### 2.2 Value Added Tax (*Moms* — *Mervärdesskattelagen 2023:200*)

| Rate | Supplies / 2026 Applicability |
| --- | --- |
| **25% (Standard)** | Default rate on goods, services, digital/SaaS, alcohol (wine, spirits, strong beer >3.5%), consulting. |
| **12% (Reduced)** | **Restaurant & catering services** (dine-in food & non-alcoholic drinks), hotel accommodation, camping, certain repairs of bicycles/shoes/leather/clothing/linens (check supply classification). **Food & takeaway update below.** |
| **6% (Super-Reduced)** | Books, newspapers, magazines, e-books/audiobooks, passenger transport, cultural events/concerts/museums, sports events, **AND temporarily from 1 April 2026 to 31 December 2027: retail/wholesale food, takeaway food & *folköl* (≤3.5% ABV)** (cut from 12% to 6%; alcohol >3.5% ABV remains 25%; dine-in restaurant services remain **12%**!). |
| **0% (Exempt with/without credit)** | Intra-EU B2B supplies of goods, exports outside the EU, international passenger transport (with credit); healthcare, education, banking/insurance, most residential/commercial property leasing (exempt *without* credit, though voluntary VAT registration exists for commercial leases). |

**Thresholds, Periods & Reporting:**
- **Domestic Registration Threshold (Small Business Exemption):** Raised from SEK 80,000 to **SEK 120,000** annual turnover (ex VAT) effective 1 Jan 2025 (applies throughout 2026). Conditions: established in Sweden, projected current-year turnover ≤ SEK 120,000, and neither of the **two preceding calendar years** exceeded SEK 120,000. Opting out forfeits input VAT deduction.
- **EU Cross-Border SME Scheme (effective 1 Jan 2025):** Swedish-established businesses may claim VAT exemption in other EU member states where they are not established if **total EU-wide annual turnover ≤ EUR 100,000** and the destination state's domestic threshold is not exceeded (requires identification notice to Skatteverket).
- **Accounting Methods:** *Faktureringsmetoden* (accrual — invoice date; mandatory if turnover > SEK 3M) or *Bokslutsmetoden* (cash basis — optional up to SEK 3M turnover, unpaid invoices accrued at year-end).
- **Momsdeklaration Periods & Deadlines:**
  - Turnover **≤ SEK 1M:** Annual, quarterly, or monthly.
  - Turnover **> SEK 1M to SEK 40M:** Quarterly or monthly.
  - Turnover **> SEK 40M:** Monthly mandatory.
  - *Quarterly & smaller monthly (≤ SEK 40M):* **12th** of the second following month (**17 August**; for smaller monthly also **17 January**).
  - *Large monthly (> SEK 40M):* **26th** of the following month (**27 December**).
  - *Annual:* Depends on entity form, FYE, and whether EU trade occurred (check Skatteverket notice; often 26 Feb / 12 May / 26 Jun / 26 Aug / 26 Dec depending on FYE).
- **Key Return Boxes (*Momsdeklaration*, whole SEK):**
  - `05`: Standard/taxable domestic sales base (ex VAT)
  - `10` / `11` / `12`: Output VAT at 25% / 12% / 6%
  - `20`–`24`: Purchases / reverse-charge bases (EU goods `20`, EU services `21`, non-EU services `22`, domestic reverse-charge `23`/`24`)
  - `30`–`32`: Output VAT on reverse-charge acquisitions (25% / 12% / 6%)
  - `35`–`42`: Exempt / zero-rated / intra-EU sales (`35` EU goods, `39` EU services, `36` exports, etc.)
  - `48`: Deductible input VAT (*ingående moms*)
  - `49`: Net VAT payable (`+`) or refundable (`-`)
  - `50` / `60`–`62`: Import VAT taxable base & output import VAT (25% / 12% / 6%)
- **Periodisk sammanställning (EC Sales List):** Monthly for EU goods (or goods + services), quarterly for EU services only. Due **25th** of the following month (electronic) or **20th** (paper). Reconciles to boxes `35` / `38` / `39`.
- **Intrastat (SCB) 2026 Thresholds:** **SEK 15 million** for arrivals (*införsel*) and **SEK 12 million** for dispatches (*utförsel*) over a rolling 12-month period. Monthly reporting to SCB (note: SCB phases out legacy IDEP.web during 2026 in favour of its replacement platform).
- **Foreign Currency Conversion (VAT):** Under *Mervärdesskattelag (2023:200)* **ch. 8 § 21**, convert non-SEK amounts on the date of the chargeable event using either (a) the latest average exchange rate on the most representative Swedish FX market (**Sveriges Riksbank** / Nasdaq OMX Stockholm mid-rate), or (b) the latest **ECB** published rate. Retain source currency, rate, date, and source evidence.

### 2.3 Withholding Taxes (*Källskatt / Kupongskatt*)

| Payment Type | Statutory Rate | Key Exemptions & Notes |
| --- | --- | --- |
| **Dividends (*Kupongskatt*)** | **30%** | **0%** on qualifying business-related shares (*näringsbetingade andelar*) held by EEA/comparable foreign companies, and under the EU Parent-Subsidiary Directive (PSD). Reduced under Sweden's extensive double-tax treaty network (commonly 0%–15%). *(Note: legislative transition toward a modernised withholding tax act replacing the legacy Kupongskattelag continues in Sweden.)* |
| **Interest** | **0%** | No Swedish withholding tax on interest paid to non-residents. |
| **Royalties** | **0% WHT** (taxed as business income) | No formal withholding tax, but Swedish-source royalties paid to non-residents are generally deemed derived from a Swedish Permanent Establishment (PE) and taxed at **20.6%** CIT unless exempted/reduced under an applicable tax treaty or the EU Interest & Royalties Directive. |

### 2.4 Local, Property & Transaction Taxes

| Tax | 2026 Rate / Cap |
| --- | --- |
| **Kommunal fastighetsavgift (Residential)** | **0.75%** of assessed tax value (*taxeringsvärde*), capped at **SEK 10,425** per single-family dwelling (*småhus*) for income year 2026 (declared spring 2027; up from SEK 10,074 for 2025). New builds receive 15-year exemption. |
| **Statlig fastighetsskatt (Commercial / Industrial)** | **1.0%** of assessed tax value for commercial premises (*lokaler*, offices, retail, hotels); **0.5%** for industrial properties (*industrifastigheter*). |
| **Stämpelskatt — Real Estate Transfer (*Lagfart*)** | **4.25%** for **legal entities** (AB, HB, etc.) and **1.5%** for **individuals**, on the higher of purchase price or prior-year assessed value (+ Lantmäteriet fixed admin fee). Share transfers of property-owning ABs (*paketering*) do not trigger real-estate stamp duty. |
| **Stämpelskatt — Mortgage Deed (*Pantbrev*)** | **2.0%** of newly registered mortgage deed amount (+ fixed fee). Existing deeds transfer free with the property. |

### 2.5 Statutory Accounting, Digital Filing & Audit

| Requirement | 2026 Rule |
| --- | --- |
| **Primary Statute & Chart of Accounts** | *Bokföringslagen (1999:1078)* (BFL) + **BAS-kontoplan** (industry-standard 4-digit Swedish chart of accounts: `1xxx` Assets, `2xxx` Equity/Liabilities, `3xxx` Revenue, `4xxx` COGS, `5xxx–6xxx` External OpEx, `7xxx` Personnel, `8xxx` Financial/Appropriations/Tax). |
| **Accounting Frameworks** | **K2** (simplified annual report for small companies; *K2 Årsredovisning i mindre företag*), **K3** (default/main Swedish framework for larger non-listed companies, mandatory if >50 employees / >SEK 40M balance sheet / >SEK 80M turnover in 2 consecutive years), **IFRS** (mandatory for listed consolidated groups). |
| **Bolagsverket Digital Annual Report** | **NOT mandatory yet** for financial years starting after 31 December 2025 (the 2023 *promemoria* proposing compulsory digital filing was **not enacted**; **both digital iXBRL/XHTML and paper filings remain valid** in autumn 2026). Filing deadline remains **7 months after FYE** (e.g., **31 July** for calendar-year ABs; late filing fees apply automatically). |
| **Small AB Audit Exemption (*Revisionsplikt*)** | Audit is **optional** unless the AB exceeds **≥2 of 3 thresholds in 2 consecutive financial years**: (1) **> 3** average employees, (2) **> SEK 1.5 million** balance-sheet total, (3) **> SEK 3 million** net turnover. Articles of association (*bolagsordning*) override the exemption if they mandate an auditor. |
| **Record Retention & Digital Receipt Reform** | **7 years** after the end of the calendar year in which the FY ended (BFL ch. 7 § 2). **Digital receipt reform (effective 1 July 2024):** The former requirement to keep paper originals for 3 years was **abolished**. Once a paper receipt/invoice is faithfully digitised into a secure, unalterable digital medium, the paper original may be **discarded immediately** (applies retroactively too). Digital copies must remain readable and accessible for the full 7 years. |

### 2.6 E-Invoicing, SIE4 Audit Files & Cash Registers

| Standard | 2026 Requirement |
| --- | --- |
| **B2G E-Invoicing** | **Mandatory since 1 April 2019** (*Lag 2018:1277*) for all covered public procurement contracts. Required format: **Peppol BIS Billing 3.0** (EN 16931). Overseen by **DIGG**. B2B e-invoicing remains voluntary (Peppol widely adopted). |
| **SIE4 (`.se`) Accounting Exchange** | Standard Swedish file format for transferring chart of accounts, opening/closing balances, P&L, and full dated voucher/journal ledger (*verifikationer*). **Official character encoding: IBM PC8 / CP437** (classic SIE specification; note that modern importers often have to handle CP437 vs ISO-8859-1 / UTF-8 `å ä ö` carefully — never emit UTF-8 without explicit tooling agreement). Key records: `#FLAGGA`, `#FORMAT PC8`, `#SIETYP 4`, `#PROGRAM`, `#GEN`, `#FNAMN`, `#ORGNR`, `#RAR`, `#OMFATTN`, `#KPTYP`, `#KONTO`, `#IB`, `#UB`, `#RES`, `#VER`, `#TRANS`. |
| **Skatteverket eSKD / Momsdeklaration XML** | Structured electronic VAT declaration file (`.xml` / `.skd`) for upload in Skatteverket's e-service. Declared encoding: **`<?xml version="1.0" encoding="ISO-8859-1"?>`**, carrying `OrgNr`, `Period` (`YYYYMM` or quarter), and box elements matching rows `05`–`49` (whole SEK). |
| **Certified Cash Register (*Kassaregister*)** | Required for cash/card/Swish sales unless total cash/electronic receipts stay at or below **4× PBB incl. VAT = SEK 236,800** in 2026 (4 × SEK 59,200). Must be manufacturer-certified with registered control unit. |

---

## 3. Personal Taxes

### 3.1 Tax Residency (*Obegränsat vs. Begränsat skattskyldig*)

Unlimited Swedish tax liability (worldwide income) applies to individuals who meet **any** of three tests (*IL ch. 3 § 3*):
1. **Bosatt (Domiciled):** Registered/habitually living in Sweden.
2. **Stadigvarande vistelse (Habitual stay):** Continuous presence for **≥ 6 months** (short temporary absences do not break continuity).
3. **Väsentlig anknytning (Essential connection):** Former residents retaining strong Swedish ties (permanent home, spouse/minor children, Swedish business/controlling shares, real estate, etc. — presumed for 5 years after departure unless disproven).

### 3.2 Personal Income Tax (*Kommunal & Statlig Inkomstskatt*, 2026)

| Component | 2026 Value / Rule |
| --- | --- |
| **Kommunalskatt (Municipal + Regional)** | National average: **32.38%** (2026 range: **28.93% (Österåker) – 35.65% (Dorotea)**). |
| **Begravningsavgift (Funeral Fee)** | Mandatory for all Swedish-registered taxpayers regardless of church membership: **0.292%** in 288 municipalities (exceptions: **Stockholm 0.070%**, **Tranås 0.285%**). |
| **Kyrkoavgift (Church Fee)** | Optional (members of Svenska kyrkan on 1 Nov prior year). National average: **1.05%** (range ~0.67%–1.85%). |
| **Public service-avgift** | **1%** of taxable earned income, capped at **SEK 1,184/year** (max reached at SEK 118,400 taxable income; age 18+). |
| **Statlig inkomstskatt (State Tax)** | **20%** on taxable earned income exceeding the **skiktgräns** of **SEK 643,000**. |
| **Brytpunkt (Gross Salary Threshold for State Tax)** | **SEK 660,400/year** (~**SEK 55,033/month**) for age < 66 at year-start; **SEK 760,500/year** for age **66+** at year-start (higher due to enhanced basic allowance). |
| **Grundavdrag (Basic Allowance)** | Under age 66: ranges from **SEK 45,600** (max, ~SEK 161k–184k income) down to **SEK 17,400** (min, ≥ SEK 466,500 income); low-income full exemption threshold is **SEK 25,100** (42.3% × PBB = SEK 25,042, rounded up to nearest SEK 100). Age **66+**: enhanced *förhöjt grundavdrag* up to **SEK 179,100** (min SEK 117,500 above SEK 760k). |
| **Jobbskatteavdrag (Earned Income Tax Credit)** | Strengthened further in **Budgetpropositionen 2026** (10th step; prior phase-out taper removed permanently). Peaks around **~SEK 4,366–4,388/month** (~SEK 52,392–52,656/yr depending on municipal rate) at ~SEK 40,000/mo (~SEK 478k/yr). Embedded directly into Skatteverket monthly tax tables (e.g., Tabell 29–37). |
| **Skattereduktion för förvärvsinkomst** | Retained in 2026: **0.75%** of taxable earned income between SEK 40,000 and SEK 240,000, capped at **SEK 1,500/year** (applied automatically by Skatteverket). |
| **Allmän pensionsavgift (Employee Pension Fee)** | **7%** on earned income from **SEK 25,100** (rounded from SEK 25,042) up to **8.07× IBB = SEK 673,038** (max **SEK 47,100** rounded). **100% offset** by a matching tax credit (*skattereduktion*), making net employee cost **0%** for standard employees. |
| **SINK (Non-Resident Flat Tax)** | **Two-step reduction enacted:** lowered from 25% to **22.5% effective 1 January 2026** (and **20% effective 1 January 2027**). Applies to non-resident employment income, pensions, and director fees (no deductions). Optional election to be taxed under ordinary IL rules if ≥90% Swedish-source income. |
| **Inkomstdeklaration 1 (INK1) Deadline** | Statutory baseline: 2 May. **In 2026: 4 May 2026** (2 May 2026 fell on a Saturday → moved to Monday). |

### 3.3 Self-Employed (*Enskild näringsverksamhet*)

| Feature | 2026 Rule |
| --- | --- |
| **Tax Registration** | **F-skatt** (sole trader pays own monthly preliminary tax & contributions). Profits flow through to INK1 (NE annex) and are taxed at personal municipal + state rates. |
| **Egenavgifter (Self-Employment Social Fee)** | **28.97%** standard rate (born 1959+, 7 qualifying sick days; varies for 1–90 waiting days). Breakdown: sickness **3.64%**, parental **2.00%**, old-age pension **10.21%**, survivor **0.30%**, labour-market **0.10%**, work-injury **0.10%**, general payroll fee **12.62%** (`= 28.97%`). *(Regional/general reduction: 7.5% deduction on active profit up to SEK 200,000 — max **SEK 15,000** — when profit exceeds SEK 40,000.)* Passive business income pays **särskild löneskatt 24.26%**. |
| **Räntefördelning (Interest Allocation)** | Based on 30 Nov 2025 SLR (**2.55%**): **Positive** *räntefördelning* = **8.55%** (2.55% + 6pp; shifts equity return from earned income to **30%** capital tax). **Negative** *räntefördelning* = **3.55%** (2.55% + 1pp). |
| **Expansionsfond** | Sole-trader retained-earnings reserve taxed at **20.6%** (mirrors AB *bolagsskatt*); reversed and refunded when withdrawn to earned income. |
| **Periodiseringsfond** | Up to **30%** of taxable sole-trader profit deferred up to 6 years (no *schablonränta* for individuals). |

### 3.4 Employment & Social Security (*Arbetsgivaravgifter* & AGI, 2026)

| Component / Category | 2026 Rate | Notes |
| --- | --- | --- |
| **Sjukförsäkringsavgift** | **3.55%** | Sickness insurance |
| **Föräldraförsäkringsavgift** | **2.00%** | Parental insurance *(adjusted down from 2.60% in 2026)* |
| **Ålderspensionsavgift** | **10.21%** | Old-age pension |
| **Efterlevandepensionsavgift** | **0.30%** | Survivor pension *(adjusted down from 0.60% in 2026)* |
| **Arbetsmarknadsavgift** | **2.64%** | Labour market |
| **Arbetsskadeavgift** | **0.10%** | Work injury *(adjusted down from 0.20% in 2026)* |
| **Allmän löneavgift** | **12.62%** | General payroll fee *(adjusted up from 11.62% in 2026)* |
| **Total Standard *Arbetsgivaravgifter*** | **31.42%** | Applies to employees born 1959 or later (uncapped). |
| **Temporary Youth Reduction (1 Apr 2026 – 30 Sep 2027)** | **20.81%** | Employees aged **19–23** at year-start — birth-year cohort shifts each calendar year: **2026 = born 2003–2007**; **2027 (Jan–Sep) = born 2004–2008** (do **not** hardcode 2003–2007 across 2027!). Applies **up to SEK 25,000/calendar month** (10.21% pension + half of remaining fees); **31.42%** above SEK 25,000/mo. |
| **Seniors (Age 67+ / born 1938–1958)** | **10.21%** | Old-age pension fee only. Born 1937 or earlier: **0%**. |
| **Växa-stöd (First 1–2 Employees) — 2026 Change!** | **10.21%** net (21.21% refunded) | Up to 24 months for first 2 employees, capped at **SEK 35,000/month** gross (hires after 30 Apr 2024). **Major 2026 procedural reform (effective 1 Jan 2026):** AGI checkboxes are **removed** — employers must declare & pay the full **31.42%** first, then apply **monthly for a refund** via Skatteverket's dedicated e-service. |
| **FoU-avdrag (R&D Deduction)** | Up to **20%** of qualifying R&D payroll | Employees spending ≥50% time on qualified R&D (group cap applies; government inquiry underway for a possible expanded regime from 1 Jan 2027). |
| **Monthly Payroll Return (AGI)** | *Arbetsgivardeklaration på individnivå* | Payee-level gross salary, benefits, tax withheld, and employer contributions. Due **12th** of following month (**17th** in January & August) for turnover ≤ SEK 40M; **26th** (**27 December**) for > SEK 40M. |

### 3.5 Investments, **NEW 2026 3:12 Fåmansföretag Reform**, CGT & Crypto

#### Capital Income & ISK (2026)
- **Standard Capital Tax Rate (*Kapitalinkomst*):** **30%** flat on dividends, interest, and capital gains on listed shares/securities.
- **ISK (*Investeringssparkonto*) & *Kapitalförsäkring* (2026):**
  - **NEW 2026 tax-free ground level (*skattefri grundnivå*):** **SEK 300,000** per person (doubled from SEK 150,000 in 2025; applies across combined ISK, *kapitalförsäkring*, and PEPP holdings, deducted automatically by Skatteverket).
  - **Schablonränta 2026:** `max(SLR 30 Nov 2025 + 1.00pp, 1.25% statutory floor)` = `max(2.55% + 1.00%, 1.25%)` = **3.55%**.
  - **Effective Tax on Excess Above SEK 300,000:** `30% × 3.55%` = **1.065%** of capital base.

#### **2026 3:12 Reform — Closely Held Companies (*Fåmansföretag*, effective 1 January 2026)**
Sweden enacted a landmark overhaul of the 3:12 rules (*IL ch. 57*) effective **1 January 2026** (declared on form **K10** in spring 2027). The former choice between *förenklingsregeln* and *huvudregeln* is **replaced by one unified calculation rule**:

| 3:12 Rule Element | 2026 Enacted Rule |
| --- | --- |
| **Tax Rate Inside / Above *Gränsbelopp*** | **20%** on dividends (and qualifying capital gains) **inside *gränsbelopp***; **above *gränsbelopp* up to *takbelopp* of 90 × IBB 2026 = SEK 7,506,000** → taxed as **employment income (*tjänst*)** (marginal municipal + state tax); **only above 90 × IBB (SEK 7,506,000)** → **30% capital income**! |
| **Grundbelopp (Flat Allowance)** | **4 × prior-year IBB** = `4 × SEK 80,600 (IBB 2025)` = **SEK 322,400** for income year 2026 *(pro-rated by ownership share; capped at **SEK 322,400 total** across all closely held holdings per individual)*. *(For income year **2027**, will use IBB 2026 = SEK 83,400 → SEK 333,600.)* |
| **Salary-Based Space (*Lönebaserat utrymme*)** | Added **on top of** *grundbelopp* using **prior-year (2025)** cash gross payroll. **Salary withdrawal requirement (*löneuttagskrav*) ABOLISHED.** **4% ownership minimum ABOLISHED.** |
| **Standard Salary Deduction (*Löneavdrag*)** | Before taking 50% of remaining payroll as space, deduct **8 × prior-year IBB** = `8 × SEK 80,600` = **SEK 644,800** from the owner's share of payroll base (combined deduction for active spouses/cohabitants with common children). Formula: `max(0, (owner_payroll_base - 644,800) × 50%)`. Subject to **50× own/related-party salary ceiling**. |
| **Interest on Acquisition Cost** | Only cost basis (*omkostnadsbelopp*) **exceeding SEK 100,000** earns imputed interest (`SLR + 9pp = 2.55% + 9.00% = 11.55%`). |
| **Saved Allowance (*Sparat utdelningsutrymme*)** | Carried forward from prior years, **no longer indexed annually with interest**. |
| **Quarantine Period (*Karenstid*)** | Shortened from **5 years → 4 years** (applies to *trädabolag* / ceasing qualification rules). |

#### Real Estate CGT & Crypto (2026)
- **Private Residence CGT (*Privatbostad*):** **22%** effective (`22/30 × 30%`). Deferral (*uppskov*) available upon qualifying replacement home purchase.
- **Individual Commercial Property CGT (*Näringsfastighet*):** **27%** effective (`90% × 30%`).
- **Cryptocurrency & Digital Assets:** Taxed at **30%** capital gains (average-cost method / *genomsnittsmetoden*, reported on **Form K4**; swaps, spending, mining/staking triggers tax events). Losses 70% deductible against capital gains.
- **DAC8 / CARF Crypto Reporting (effective 1 January 2026):** Crypto-asset service providers with EU/Swedish nexus must collect and automatically report user transactions to Skatteverket under EU DAC8 / OECD CARF. **First annual reporting cycle (covering all 2026 transactions) is due 1 April 2027.**

### 3.6 Wealth, Inheritance & Gift Tax
- **Wealth Tax (*Förmögenhetsskatt*):** **None** (abolished 2007).
- **Inheritance & Gift Tax (*Arvs- och gåvoskatt*):** **None** (abolished 2005; continuity principle applies to inherited/gifted assets' tax cost basis).

### 3.7 Expat Tax Relief (*Expertskatt*)
- **Benefit:** **25%** of gross salary is **tax-free and exempt from employer *arbetsgivaravgifter*** for **up to 7 years** (extended from 5 to 7 years effective 1 Jan 2024). In addition, qualifying reimbursed expenses for **moving, schooling, and up to 2 home-travel trips/year** are **100% exempt** (outside the 25% salary slice).
- **2026 Salary Threshold (*Beloppsregeln*):** Must **exceed 1.5 × PBB per month** = `1.5 × SEK 59,200` = **> SEK 88,800/month** (minimum **SEK 88,801/month** gross; lowered from 2× PBB effective 1 Jan 2025).
- **Application:** Submitted to **Forskarskattenämnden** within **3 months** of starting work in Sweden.

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 `SeCountryFinanceHandler` Parameter Table (2026)

| Parameter / Rule Key | Value / Specification | Notes |
| --- | --- | --- |
| `countryCode` / `currency` | `'SE'` / `'SEK'` | Allow `'EUR'` only when entity election flag `accountingCurrency='EUR'` is set. |
| `vatIdRegex` | `/^SE\d{10}01$/` + Luhn on digits `[2..11]` | `Momsreg.nr` |
| `orgNrRegex` | `/^\d{2}[2-9]\d{3}-?\d{4}$/` + Luhn (10 digits) | Reject if digits 3–4 < 20 (personal ID). |
| `personNrRegex` | `/^(?:19\|20)?\d{2}(?:0[1-9]\|1[0-2])(?:0[1-9]\|[12]\d\|3[01])[-+]?\d{4}$/` + Luhn | Support `+` century flag. |
| `samordningsNrRegex` | `/^(?:19\|20)?\d{2}(?:0[1-9]\|1[0-2])(?:6[1-9]\|[78]\d\|9[01])[-+]?\d{4}$/` + Luhn | Subtract 60 from day for date check. |
| `vatRates` | `standard: 0.25`, `reduced_restaurant_hotel: 0.12`, `reduced_food: date < '2026-04-01' \|\| date > '2027-12-31' ? 0.12 : 0.06`, `super_reduced: 0.06`, `zero: 0.00` | Date-driven food vs. dine-in classification is mandatory from 2026-04-01. |
| `vatRegistrationThreshold` | `120_000` SEK (3-year rule) + `euSmeThresholdEur: 100_000` | Domestic + EU cross-border check. |
| `vatMethod` | `'faktureringsmetoden'` \| `'bokslutsmetoden'` | Accrual mandatory > SEK 3M turnover. |
| `citRate` | `0.206` (Bolagsskatt) | Plus `periodiseringsfondMaxPct: 0.25`, `slrPriorNov30: 0.0255`, `interestSafeHarbour: 5_000_000`, `ebitdaCap: 0.30`. |
| `pit2026` | `pbb: 59_200`, `ibb2026: 83_400`, `ibb2025: 80_600`, `avgMunicipalRate: 0.3238`, `funeralFeeDefault: 0.00292`, `publicServiceCap: 1_184`, `stateTaxRate: 0.20`, `skiktgrans: 643_000`, `brytpunktUnder66: 660_400`, `brytpunkt66Plus: 760_500`, `sinkRate2026: 0.225` | Embed official Skatteverket monthly tables (29–37) for payroll withholding. |
| `employerContrib2026` | `standard: 0.3142`, `senior67Plus: 0.1021`, `youth2026_04_to_2027_09: { rate: 0.2081, birthYearsByYear: { 2026: [2003, 2007], 2027: [2004, 2008] }, monthlyCap: 25_000 }`, `vaxaStodMode: 'refund_claim_only'` | Emit warning if user expects AGI Växa-stöd box deduction (removed 1 Jan 2026); shift youth cohort automatically in Jan 2027. |
| `closeCompany312_2026` | `mode: 'unified'`, `grundbelopp: 4 * ibb2025 (322_400)`, `loneavdrag: 8 * ibb2025 (644_800)`, `payrollRate: 0.50`, `salaryWithdrawalReq: false`, `minOwnershipPct: 0`, `costBasisFloor: 100_000`, `interestRate: slr + 0.09 (0.1155)`, `dividendTaxRate: 0.20`, `takbeloppIbb: 90`, `aboveGransToTakbelopp: 'tjanst'`, `aboveTakbeloppRate: 0.30`, `karensYears: 4` | Parameterise `ibbPriorYear` (for *grundbelopp*/*löneavdrag*) and `ibbCurrentYear` (for `90 × IBB` *takbelopp* = SEK 7,506,000 in 2026) so 2027 rolls cleanly (`grundbelopp` → `333_600`). |
| `fxRateSource` | `primary: 'riksbanken'`, `fallback: 'ecb'` | Per ML (2023:200) ch. 8 § 21; store source rate, quote date, and URL/reference. |
| `intrastat2026` | `arrivals: 15_000_000`, `dispatches: 12_000_000` | Rolling 12-month alert threshold. |
| `cashRegisterThreshold` | `4 * 59_200 = 236_800` SEK incl. VAT | Flag certified *kassaregister* requirement if breached. |
| `retentionYears` | `7` | Digital receipt allowed (paper discarded after compliant capture). |
| `auditExemption` | `employees <= 3`, `assets <= 1_500_000`, `turnover <= 3_000_000` (2-yr, 2-of-3 rule) | Bolagsverket filing due **7 months** after FYE (digital iXBRL **not yet mandatory**; both digital & paper valid in autumn 2026). |

### 4.2 Export Dialects

#### A. SIE4 Accounting Export (`.se`, **CP437 / IBM PC8**)
Map Nessie ledger journals (`verifikationer`) and BAS accounts into SIE Type 4:
```text
#FLAGGA 0
#PROGRAM "Nessie CFO" 2026.1
#FORMAT PC8
#GEN 20261220
#SIETYP 4
#FNAMN "Exempel Konsult AB"
#ORGNR 559123-4561
#RAR 0 20260101 20261231
#KPTYP EUBAS97
#VALUTA SEK
#KONTO 1510 "Kundfordringar"
#KONTO 2610 "Utgående moms 25%"
#KONTO 2710 "Personalskatt"
#KONTO 2731 "Avräkning lagstadgade sociala avgifter"
#KONTO 3010 "Försäljning tjänster 25%"
#KONTO 7210 "Löner till tjänstemän"
#KONTO 7510 "Arbetsgivaravgifter"
#VER "" 1 20261225 "Lön december 2026" 20261225
{
    #TRANS 7210 {} 45000.00
    #TRANS 7510 {} 14139.00
    #TRANS 2710 {} -9751.00
    #TRANS 2731 {} -14139.00
    #TRANS 1930 {} -35249.00
}
```
*Implementation rules:* Transcode Swedish diacritics (`å ä ö Å Ä Ö`) explicitly to **CP437 (`PC8`)**; omit trailing BOM; use `.` decimal separator; balance every `#VER` block to `0.00`; emit whole `#IB`/`#UB`/`#RES` balances alongside `#VER`/`#TRANS`.

#### B. Skatteverket `eSKD` / `Momsdeklaration` XML (`ISO-8859-1`)
Generate whole-krona XML upload matching Skatteverket's published DTD/XSD:
```xml
<?xml version="1.0" encoding="ISO-8859-1"?>
<eSKDUpload Version="6.0">
  <OrgNr>559123-4561</OrgNr>
  <Moms>
    <Period>202612</Period>
    <ForsMomsEjAnnan>2200000</ForsMomsEjAnnan> <!-- Box 05 -->
    <MomsUtgHog>550000</MomsUtgHog>           <!-- Box 10 (25%) -->
    <MomsIngAvdr>72583</MomsIngAvdr>          <!-- Box 48 -->
    <MomsBetala>477417</MomsBetala>           <!-- Box 49 -->
  </Moms>
</eSKDUpload>
```
*(Verify active DTD version URL in Skatteverket's technical spec before production certification; round every box to integer SEK and retain rounding trail in Nessie working papers.)*

---

### 4.3 Complete 2026 Worked Demo Scenario (Swedish AB)

**Entity Profile:** Single-owner Swedish AB (`Exempel Konsult AB`), calendar year FY 2026, *faktureringsmetoden*, 1 owner-employee (under age 66, born 1988, 100% shareholder, prior-year 2025 gross salary = SEK 540,000, share acquisition cost *omkostnadsbelopp* = SEK 25,000, zero saved *utdelningsutrymme*, non-church member, **Skattetabell 32 col 1** as concrete municipal benchmark).

#### Step 1: Income Statement & Payroll Cost (FY 2026, SEK ex VAT)

| Line Item | Formula / Rate | Annual (SEK) | Monthly (SEK) |
| --- | --- | ---: | ---: |
| **Domestic B2B Revenue (ex VAT)** | Consulting billed at 25% VAT | **2,200,000** | 183,333 |
| Gross Salary (owner-employee) | Fixed monthly | −540,000 | −45,000 |
| Employer *Arbetsgivaravgifter* | `540,000 × 31.42%` | −169,668 | −14,139 |
| *Total Payroll Cost* | Salary + AG | *−709,668* | *−59,139* |
| Other Operating Expenses (ex VAT) | All 25% VAT-able inputs | −290,332 | −24,194 |
| **Profit Before Tax (EBT)** | `2,200,000 − 709,668 − 290,332` | **1,200,000** | **100,000** |

#### Step 2: Moms (VAT 25% — Full-Year Reconciliation)

| Momsdeklaration Box | Description | Amount (SEK) |
| --- | --- | ---: |
| **Box 05** | Taxable domestic sales base (ex VAT) | 2,200,000 |
| **Box 10** | Output VAT at 25% (`2,200,000 × 0.25`) | 550,000 |
| **Box 48** | Deductible input VAT (`290,332 × 0.25`) | 72,583 |
| **Box 49** | **Net VAT Payable to Skatteverket** | **477,417** |

#### Step 3: Corporate Income Tax (*Bolagsskatt* 20.6%)

| Scenario | Calculation | Tax (SEK) | Retained Profit (SEK) |
| --- | --- | ---: | ---: |
| **Base (no *periodiseringsfond*)** | `1,200,000 × 20.6%` | **247,200** | **952,800** |
| **Optional Max 25% *Periodiseringsfond*** | Reserve = `300,000`; taxable = `900,000 × 20.6%` | **185,400** *(defers 61,800 up to 6 yrs)* | 714,600 unrestricted + 300,000 reserve |

#### Step 4: Employee Personal Income Tax & Take-Home Pay (Gross SEK 540,000/yr)

| Component | Calculation / 2026 Rule | Annual (SEK) | Monthly (SEK) |
| --- | --- | ---: | ---: |
| **Gross Salary** | Base taxable earned income | 540,000 | 45,000 |
| *Grundavdrag* | Minimum tier (income ≥ SEK 466,500) | −17,400 | — |
| *Beskattningsbar förvärvsinkomst* | Taxable base | 522,600 | — |
| *Statlig inkomstskatt* (20%) | Below *skiktgräns* SEK 643,000 / *brytpunkt* SEK 660,400 | **0** | **0** |
| *Allmän pensionsavgift* (7%) | `37,800` gross, **100% credited** (*skattereduktion*) | **0** net | **0** net |
| *Public service-avgift* (1%) | Capped at taxable income ≥ SEK 118,400 | 1,184 | *(incl. in table)* |
| **Total Withheld Tax (Tabell 32, col 1)** | Official Skatteverket 2026 monthly table (incl. *jobbskatteavdrag*, *förvärvsinkomst* credit SEK 1,500 & *begravningsavgift*) | **117,012** | **9,751** |
| **Net Salary Take-Home (Tabell 32)** | `540,000 − 117,012` (**21.67%** effective PIT) | **422,988** | **35,249** |
| *Benchmark comparison: Tabell 33, col 1* | E.g. Gothenburg / Malmö / Uppsala (non-church) | *120,624 tax (22.34%)* | *10,052 tax / 34,948 net* |

#### Step 5: 2026 3:12 Dividend (100% Owner, Unified Rule)

> [!IMPORTANT]
> **Timing clarification:** Profit earned during **FY 2026** cannot be legally distributed as an ordinary dividend until the **2027 AGM** (after adopting FY 2026 financial statements). A 2027 dividend uses income-year **2027** *grundbelopp* = `4 × IBB 2026 (SEK 83,400)` = **SEK 333,600**. The **SEK 322,400** distribution shown below illustrates a dividend declared **in 2026** out of **prior-year unrestricted equity** (*balanserade vinstmedel*).

| 3:12 Step | 2026 Formula | Amount (SEK) |
| --- | --- | ---: |
| **Grundbelopp** | `4 × IBB 2025 (80,600) × 100%` | **322,400** |
| **Lönebaserat utrymme** | `max(0, (540,000 − 644,800) × 50%)` *(2025 payroll < 8× IBB 2025)* | **0** |
| **Interest on *omkostnadsbelopp*** | `25,000 ≤ 100,000` floor | **0** |
| **Total *Gränsbelopp* (20% Tax)** | Max low-tax dividend (K10 spring 2027) | **322,400** |
| **Dividend Tax (20%)** | `322,400 × 20%` | **64,480** |
| **Net Dividend Received** | `322,400 − 64,480` | **257,920** |
| **Retained Equity Left in AB** | `952,800 (after CIT) − 322,400` | **630,400** |

#### Step 6: Combined Owner-Employee Economic Summary (Base Scenario, No Reserve)

- **Total cash taken home personally (Salary + 3:12 Dividend):** `422,988 + 257,920` = **SEK 680,908**
- **Pre-tax AB profit consumed by the 3:12 dividend:** `322,400 / (1 − 0.206)` = **SEK 406,045** (combined CIT + 3:12 dividend effective tax rate = **36.48%**).
- **Retained post-tax earnings left in AB:** **SEK 630,400** (available for reinvestment, future dividends, or pension).
- **Side-note if employee were aged 19–23 (Apr–Dec 2026 temporary youth reduction):** Employer AG drops to `25,000 × 20.81% + 20,000 × 31.42% = SEK 11,486.50/month` (saving **SEK 2,652.50/month** vs. standard SEK 14,139/month).

---

## 5. Official Sources & Verification Date

**Verified:** **2026-12-20**

- **Skatteverket — Base Amounts, Skiktgräns, Brytpunkt, Average Municipal Tax & Tax Tables (2026):** <https://www.skatteverket.se> (e.g., *Skattetabeller 2026*, *Allmän pensionsavgift*, *Public service-avgift*, *Skattereduktion för förvärvsinkomst*, *Statslåneränta*)
- **Skatteverket — 3:12 Reform (*Nya regler för fåmansföretag 2026*):** <https://www.skatteverket.se> (K10 / *IL ch. 57*, *grundbelopp* 4× IBB 2025)
- **Skatteverket — Employer Contributions (*Arbetsgivaravgifter*, Youth Reduction 1 Apr 2026, Växa-stöd 2026 Refund Process):** <https://www.skatteverket.se/servicelankar/otherlanguages/englishengelska/businessesandemployers/startingandrunningaswedishbusiness/declaringtaxesbusinesses/filingapayereturn/employercontributions.4.2fb39afe18dabf1e4d24a3d.html>
- **Skatteverket — PAYE / AGI & Tax Account Payment Dates:** <https://www.skatteverket.se/servicelankar/otherlanguages/englishengelska/businessesandemployers/startingandrunningaswedishbusiness/declaringtaxesbusinesses/filingapayereturn.4.2cf1b5cd163796a5c8b107cd.html>
- **Skatteverket — VAT Rates, Temporary 6% Food VAT (1 Apr 2026–31 Dec 2027), Registration Threshold SEK 120,000, EU SME Scheme, Boxes & Deadlines:**
  - <https://www.skatteverket.se/foretag/moms/saljavarorochtjanster/momssatserochundantagfranmoms.4.58d555751259e4d66168000409.html>
  - <https://www.skatteverket.se/foretag/moms/deklareramoms/fyllaimomsdeklarationen.4.3a2a542410ab40a421c80004214.html>
  - <https://www.skatteverket.se/foretagochorganisationer/moms/deklareramoms/narskajagdeklareramoms.4.6d02084411db6e252fe80008988.html>
  - <https://www.skatteverket.se/foretag/moms/deklareramoms/periodisksammanstallningforvarorochtjanster.4.58d555751259e4d661680001093.html>
- **Skatteverket — ISK Tax-Free Ground Level (SEK 300,000, 2026) & DAC8 Crypto Reporting:** <https://www.skatteverket.se>
- **Skatteverket — eSKD XML Technical Specification:** <https://www.skatteverket.se>
- **Riksdagen — Key Statutes:**
  - *Bokföringslag (1999:1078)* (incl. 1 Jul 2024 digital receipt reform): <https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/bokforingslag-19991078_sfs-1999-1078/>
  - *Mervärdesskattelag (2023:200)* (ch. 8 § 21 FX conversion): <https://www.riksdagen.se>
  - *Lag (2023:875) om tilläggsskatt* (Pillar Two 15%): <https://www.riksdagen.se>
- **Bolagsverket — Annual Report Filing (digital iXBRL optional / not yet mandatory; paper valid) & Audit Exemption:** <https://www.bolagsverket.se>
- **SCB — Intrastat 2026 Thresholds & Price Base Amount:** <https://www.scb.se>
- **Riksgälden — Statslåneränta (30 Nov 2025: 2.55%; 30 Nov 2026: 2.88%):** <https://www.riksgalden.se>
- **Sveriges Riksbank — Reference FX Rates:** <https://www.riksbank.se>
- **BFN — Guidance on Digitising Paper Receipts (1 Jul 2024):** <https://www.bfn.se>
- **DIGG — B2G Public E-Invoicing (Peppol BIS 3.0):** <https://www.digg.se/kunskap-och-stod/eu-rattsakter/e-fakturadirektivet>
- **Forskarskattenämnden — Expertskatt 2026 Threshold (1.5× PBB = > SEK 88,800/mo):** <https://www.forskarskattenamnden.se>
- **Lantmäteriet — Stamp Duty (*Lagfart* & *Pantbrev*):** <https://www.lantmateriet.se>
- **Regeringen — Budgetpropositionen 2026 & Tax Policy Reforms:** <https://www.regeringen.se>

---

## Independent Grok 4.7 Review Verification (2026-12-20)

All findings from the independent Grok 4.7 adversarial review have been incorporated:
- Corrected Bolagsverket digital iXBRL status (not mandatory yet for FYs starting after 31 Dec 2025; 2023 *promemoria* was not enacted; digital & paper remain valid in autumn 2026; 7-month deadline 31 Jul holds).
- Fixed 3:12 taxation above *gränsbelopp* (inside = 20%; above *gränsbelopp* up to *takbelopp* `90 × IBB 2026 = SEK 7,506,000` = *tjänst*/employment income; only above 90 IBB = 30% capital income) and added `takbeloppIbb: 90` to `SeCountryFinanceHandler`.
- Corrected 2026 *egenavgifter* split (`3.64% + 2.00% + 10.21% + 0.30% + 0.10% + 0.10% + 12.62% = 28.97%`).
- Separated youth contribution birth-year cohorts by calendar year (`2026: 2003–2007`, `2027 Jan–Sep: 2004–2008`).
- Replaced sample *organisationsnummer* with Luhn-valid `559123-4561` and removed the obsolete `DOCTYPE` declaration from the eSKD XML snippet.
- Clarified demo dividend timing (FY 2026 profit is distributed at 2027 AGM under 2027 *grundbelopp* `SEK 333,600`; `SEK 322,400` in 2026 assumes prior unrestricted equity).
- Applied minor precision fixes: 2026 municipal rate range `28.93% (Österåker) – 35.65% (Dorotea)`, low-income *grundavdrag* rounded to `SEK 25,100`, *Expertskatt* moving/schooling/2 home-travel trips 100% exempt outside the 25% slice, temporary 6% food VAT includes *folköl* (≤3.5% ABV; >3.5% stays 25%), and ISK statutory floor `1.25%`.
