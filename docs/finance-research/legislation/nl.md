# Netherlands (NL) — 2026 Commercial & Personal Financial and Tax Legislation

> **Verification date:** 2026-12-20 (cross-checked against existing Nessie NL skills verified 2026-12-07 and Belastingplan 2027 adopted by the Eerste Kamer on 2026-12-15).
> **Cross-references:** [finance-accounting-nl/SKILL.md](../../platform-skills/finance-accounting-nl/SKILL.md) · [finance-accounting-nl/employment.md](../../platform-skills/finance-accounting-nl/employment.md)
> **Scope:** European Netherlands (EU VAT & Dutch national tax legislation). Excludes the Caribbean Netherlands (BES islands — see §1).

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Attribute | Value / Rule |
| --- | --- |
| **ISO country code** | `NL` (ISO 3166-1 alpha-2) |
| **Primary currency** | `EUR` (Euro; European Netherlands). BES islands use `USD`. |
| **Tax / calendar year** | Individuals (IB): calendar year `1 Jan – 31 Dec`. Entities (Vpb): statutory accounting year per articles of association (default calendar year; split/broken book years permitted). |
| **Primary authorities** | **Belastingdienst** (Tax and Customs Administration) · **KVK** (Kamer van Koophandel / Trade Register) · **CBS** (Intrastat) · **RVO** (WBSO) · **UWV** (social insurance) |
| **Formal filing channels** | Mijn Belastingdienst / Mijn Belastingdienst Zakelijk · **SBR / Digipoort** (XBRL/XML) · **Peppol** (B2G e-invoicing) |
| **Taxpayer privacy rule** | Sole traders (*eenmanszaken*) MUST publish their **btw-id** (random 9 digits), NEVER their **omzetbelastingnummer (ob-nummer)** which contains their BSN. |

### Statutory Identifier Regexes & Checksums

| Identifier | Scope | Exact Regex | Validation / Notes |
| --- | --- | --- | --- |
| **BTW-identificatienummer (`btw-id`)** | Public VAT ID on invoices/websites | `^NL\d{9}B\d{2}$` | 14 chars (`NL` + 9 digits + `B` + 2-digit sub-number, e.g., `01`). **Legal entities:** 9 digits = RSIN (passes *elfproef* mod-11). **Sole traders (since 1 Jan 2020):** random 9 digits checked via **ISO 7064 mod-97** over full string converted with `N=23, L=21, B=11` → remainder must equal **`1`** (does not contain BSN; fails BSN *elfproef*). Verify live via EU VIES. |
| **Omzetbelastingnummer (`ob-nummer`)** | Belastingdienst internal only | `^\d{9}B\d{2}$` | Used for filings/correspondence only. For sole traders this embeds the BSN — **never** print on invoices. |
| **RSIN** | Legal entities & partnerships | `^\d{9}$` | *Rechtspersonen en Samenwerkingsverbanden Informatienummer*. Passes *elfproef* (weights `9..2`, `-1` on last digit, sum mod 11 = 0). Sole traders have **no** RSIN. |
| **KVK-nummer** | All registered businesses | `^\d{8}$` | 8-digit Trade Register number. Mandatory on business invoices, letters, and websites. |
| **BSN** | Natural persons | `^\d{9}$` | *Burgerservicenummer*. Must pass modified *elfproef*: `(9*d1 + 8*d2 + 7*d3 + 6*d4 + 5*d5 + 4*d6 + 3*d7 + 2*d8 - 1*d9) mod 11 === 0`, value ≠ `000000000`. |

### Territorial Exclusion: Caribbean Netherlands (BES Islands)

Bonaire, Sint Eustatius, and Saba are constitutionally part of the Netherlands but **outside the EU and outside EU VAT (`BTW`)**. They use **USD**, separate tax legislation administered by *Belastingdienst Caribisch Nederland*, and **Algemene Bestedingsbelasting (ABB)** instead of BTW:

| ABB Category (2026) | Bonaire | Sint Eustatius & Saba |
| --- | --- | --- |
| Goods (producers) & imports | 8% | 6% |
| Services (general) | 6% | 4% |
| Insurance services | 7% | 5% |
| Passenger cars / zero-emission EVs | 25% / 0% | 25% / 0% |
| Exports / non-imported foreign goods | 0% | 0% |
| Small-business exemption threshold | USD 32,000 / yr | USD 32,000 / yr |

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporate Income Tax (*Vennootschapsbelasting* — Vpb)

Governed by the *Wet op de vennootschapsbelasting 1969* (Wet Vpb 1969). Unchanged for 2026 and enacted 2027:

| Parameter | 2026 | Enacted 2027 | Notes |
| --- | --- | --- | --- |
| **Bracket 1** (`≤ €200,000`) | **19.0%** | **19.0%** | Max tax in bracket 1 = **€38,000** |
| **Bracket 2** (`> €200,000`) | **25.8%** | **25.8%** | Statutory top rate |
| **Loss carryforward** | **Indefinite** | **Indefinite** | Capped per profit year at **€1,000,000 + 50% of taxable profit above €1,000,000** |
| **Loss carryback** | **1 year** | **1 year** | Same €1M + 50% annual offset cap |
| **Innovation Box** | **9.0%** | **9.0%** | Requires WBSO S&O declaration or qualifying patent/IP; **2027 Belastingplan** raises SME (*mkb*) simplified lump-sum cap from **€25,000 → €100,000** |
| **Earnings stripping** (Art. 15b) | **24.5% EBITDA** or **€1M** | **24.5% EBITDA** or **€1M** | Net interest deduction limited to the *higher* of 24.5% adjusted fiscal EBITDA or €1,000,000 (effective since 2025); excess carried forward indefinitely |
| **Participation exemption** (Art. 13) | **≥ 5%** shareholding | **≥ 5%** | *Deelnemingsvrijstelling*: dividends & capital gains exempt (losses non-deductible except strict liquidation losses); automatic once statutory tests met |
| **Fiscal unity** (Art. 15) | **≥ 95%** ownership | **≥ 95%** | *Fiscale eenheid*: requires joint request; consolidates profits/losses across group entities |
| **Pillar Two** (*Wet minimumbelasting 2024*) | **15% effective min** | **15% effective min** | Applies to MNE & large domestic groups with consolidated revenue **≥ €750M** (QDMTT / IIR / UTPR top-up tax) |
| **WBSO R&D credit** (employers) | **36%** (1st €391,020) / **16%** above | Annual indexation | Startups: **50%** on 1st bracket (€391,020) and **16%** above, credited via *loonaangifte* |
| **EIA green investment** | **40%** | **45%** (raised) | Energy-investment deduction expanded in Belastingplan 2027 (alongside **KIA** small-scale investment deduction, **MIA** up to 45% environmental deduction, and **Vamil** 75% accelerated depreciation). |
| **CFC (Art. 13ab)** & **TP (Art. 8b)** | **< 9% CIT / > 50% control** | Same | Controlled foreign company passive-income rule. **Transfer pricing:** master & local file mandatory at **≥ €50M** consolidated revenue; **CbCR** at **≥ €750M**. |

- **Filing deadline (calendar-year entity):** **1 June** of the following year (e.g., FY 2026 return due **1 June 2027**). For broken book years, within **5 months** after year-end.
- **Becon extension:** Registered tax advisers (*Becon-regeling*) receive standard extension (typically through **1 November** / up to 11 months after filing deadline per the Becon pool schedule).
- **Channel:** SBR / Digipoort (XBRL) or Mijn Belastingdienst Zakelijk. *Belastingrente* applies if tax is payable on assessments filed/requested late.

### 2.2 Value Added Tax (*Omzetbelasting* — BTW)

Governed by the *Wet op de omzetbelasting 1968*.

| Rate | 2026 Scope | Key 2026 Change / Notes |
| --- | --- | --- |
| **21%** (Standard) | Default goods & services | **Major 2026 change:** Short-stay lodging (*logies*: hotels, pensions, holiday homes, mobile homes, short-stay apartments) rose **9% → 21%** on **1 Jan 2026**, applying to *all* stays on/after 1 Jan 2026 regardless of 2025 booking/prepayment date. All-in packages must be split at market value (lodging 21%, breakfast/ancillary 9%). |
| **9%** (Reduced) | Food/non-alcoholic beverages, medicines, books/press, passenger transport, hairdressers, certain repairs, cultural/sporting events | **Camping carve-out:** Camping pitches (*kampeerterreinen* for tents/caravans) remain **9%**. *(Belastingplan 2027 note: proposed 2028 hike on floriculture/sierteelt was reconsidered and removed from the enacted 2027 package.)* |
| **0%** (Zero-rated) | Exports outside EU, intra-EU B2B goods supplies, international passenger air/sea transport | Preserves input BTW deduction. |
| **Exempt** (*vrijgesteld*) | Healthcare, education, financial/insurance services, residential long-term rental, childcare | No output BTW; **no** input BTW deduction. |

- **Accounting basis:** Default **factuurstelsel** (accrual/invoice date). Qualifying B2C-heavy businesses (retailers, hospitality, hairdressers) use **kasstelsel** (cash receipts/payments). Incoming invoices are kept under either basis.
- **National KOR** (*Kleineondernemersregeling*): Annual NL turnover threshold **€20,000** (excl. BTW) in both current and prior year. Exempt from charging/filing/deducting BTW; mandatory 3-year lock-in abolished (flexible opt-in/out via Mijn Belastingdienst Zakelijk with **4-week notice**). **Re-entry bar after exit:** rest of current calendar year **+ next full calendar year**. Non-KVK small suppliers ≤ **€2,200/yr** may apply without trade-register registration.
- **BTW *fiscale eenheid* (Art. 7(4) Wet OB 1968):** Financially, organisationally, and economically linked NL entities may form a single VAT group (eliminating intercompany BTW).
- **EU-KOR:** Cross-border EU small-business exemption if total EU-wide annual turnover **≤ €100,000** and turnover stays below each target member state's local threshold.
- **Filing & payment deadlines:**
  - Domestic quarterly (default) or monthly: **last day of the month following the period** (e.g., Q1 2026 due **30 April 2026**; Dec 2026 due **31 Jan 2027**).
  - Domestic annual 2026 return: **31 March 2027**.
  - Foreign-established registrant: generally **2 months** after period-end.
- **Opgaaf ICP (EC Sales List):** Separate periodic filing reconciled to EU reverse-charge lines on the BTW return. Intra-EU **goods > €50,000** in a quarter (with 4-quarter lookback) triggers **monthly** ICP reporting; services have separate frequency options.
- **Corrections (*Suppletie btw*):** Adjustments **≤ €1,000** (net BTW difference) may be included in the next regular BTW return. Adjustments **> €1,000** require a separate *Suppletie btw* submitted as soon as possible and **within 8 weeks of discovery** (mandatory rule for underdeclarations since 1 Jan 2025). Correct ICP separately if EU customer values change.
- **Intrastat (CBS):** Netherlands uses **no self-assessed statutory threshold**; CBS automatically selects the largest traders (~95% trade coverage) via BTW/ICP data and issues a formal filing notice. Indicative historical reference values: ~**€800,000** arrivals / ~**€1,000,000** dispatches. Reported monthly via **IDEP+** by the **10th working day** after month-end.
- **Foreign currency (FX):** Record original currency, euro base/BTW, rate, date, and source. Use official allowed rate at VAT chargeability (e.g., last published **ECB rate**) for intra-EU acquisitions; reconcile non-EU imports to the **customs conversion** and import declaration.

### 2.3 Withholding Taxes (*Bronbelastingen*)

| Tax | 2026 Rate | Scope & Exemptions |
| --- | --- | --- |
| **Dividendbelasting** | **15%** | Regular dividend withholding tax on profit distributions by NL-resident entities. Creditable against NL IB (Box 2) / Vpb or exempt/reduced under **EU Parent-Subsidiary Directive** (generally ≥ 5% / qualifying participation) and tax treaties. |
| **Conditional WHT** (*Wet bronbelasting 2021*) | **25.8%** (tied to top Vpb rate) | Applies to intra-group **interest, royalties, and dividends** (dividends added from 2024) paid to affiliated entities in **low-tax jurisdictions** (statutory CIT < 9% or EU non-cooperative blacklist), hybrid entities, or abusive structures. Anti-cumulation caps combined dividend WHT + conditional dividend WHT at 25.8%. |
| **EU Interest & Royalties Directive** | **0%** (qualifying) | No general NL WHT on arm's-length interest/royalties outside conditional WHT scope. |

### 2.4 Local, Business & Transaction Taxes

#### Real Estate Transfer Tax (*Overdrachtsbelasting*) — 2026

| Buyer / Property Type | 2026 Rate | Key Conditions / 2027 Note |
| --- | --- | --- |
| **Starter exemption** (*startersvrijstelling*) | **0%** | Age **18–34**, primary residence, one-time use, property value **≤ €555,000** in 2026 (cliff-edge: €555,001 loses entire exemption). **2027 threshold:** €615,000. |
| **Primary residence** (non-starter / > €555,000) | **2%** | Long-term owner-occupied main residence. |
| **Other residential** (buy-to-let / vacation / 2nd home) | **8%** | Reduced from 10.4% effective **1 Jan 2026**. **Enacted 2027:** further reduced **8% → 7%**. |
| **Commercial / non-residential / bare land** | **10.4%** | Offices, retail, industrial, unbuilt land. |

#### Municipal Property Tax (*Onroerendezaakbelasting* — OZB)

- Levied annually by municipalities on **WOZ value** (*Wet WOZ*).
- **Residential:** Owner-occupiers/landlords pay the **owner** rate only (tenants pay **0%**; user charge abolished in 2006). Average 2026 residential bill ~**€426/yr** (+5.3%–5.5% YoY); typical municipal owner rates range ~**0.032%–0.18%** (national median ~0.09%–0.11%).
- **Non-residential (commercial):** **Both** owners and commercial tenants/users pay separate municipal OZB rates.

### 2.5 Statutory Accounting, Financial Reporting & Audit

Governed by **Dutch Civil Code Book 2, Title 9** (*BW2 Titel 9*), **RJ** (Dutch GAAP), or **EU-IFRS** (mandatory for listed consolidated accounts). **EU Delegated Directive (EU) 2023/2775** size thresholds (effective financial years starting on/after 1 Jan 2024; met if ≥ 2 of 3 criteria on 2 consecutive balance sheet dates):

| Category | Balance Sheet Total | Net Turnover | Avg FTE | Statutory Audit | KVK Filing Scope |
| --- | --- | --- | --- | --- | --- |
| **Micro** | ≤ €450,000 | ≤ €900,000 | < 10 | No | Simplified balance sheet only (tax basis permitted) |
| **Small** (*klein*) | ≤ €7,500,000 | ≤ €15,000,000 | < 50 | No | Abridged balance sheet + limited notes |
| **Medium** (*middelgroot*) | ≤ €25,000,000 | ≤ €50,000,000 | < 250 | **Yes** | Extended accounts, directors' report, audit opinion |
| **Large** (*groot*) | > €25,000,000 | > €50,000,000 | ≥ 250 | **Yes** | Full accounts, directors' report, CSRD where in scope |

- **KVK filing deadline:** Within **8 days** of shareholder adoption; absolute statutory backstop **12 months after book year-end** (FY 2025 due **31 Dec 2026**; FY 2026 due **31 Dec 2027**). Late filing is an economic offence (*economisch delict*).
- **Mandatory retention:** **7 years** for general ledger, payroll, bank records, and invoices; **10 years** for **immovable property & related rights** and for **Union / Import One Stop Shop (OSS/IOSS)** records.

### 2.6 E-Invoicing, CTC & Audit Files

- **B2G e-invoicing:** Mandatory for suppliers to Dutch central government (*Rijksoverheid*) since 2017. Must be structured XML via **Peppol** (or Digipoort) using **NLCIUS** / **SI-UBL 2.0** (EN 16931) or Peppol BIS Billing 3.0, addressed to the agency's **OIN**. An emailed PDF does **not** qualify.
- **B2B e-invoicing:** Voluntary in 2026 (no domestic CTC/clearance mandate yet; preparing for EU ViDA timeline).
- **XML Auditfile Financieel (XAF):** Standardized ledger export for Belastingdienst audits and accountant handoffs. **XAF 3.2** (commonly mapped to **RGS** *ReferentieGrootboekSchema*) remains widely supported in 2026; **XAF 4.0 becomes mandatory from 1 January 2027**.
- **Nessie ICP Evidence Files:** Emit `nl-icp-customer-invoice-evidence.json` and `nl-icp-customer-credit-evidence.csv` alongside Opgaaf ICP filings to preserve audit trails per EU customer.
- **SBR / XBRL:** Mandatory digital channel via Digipoort for Vpb returns, micro/small/medium KVK filings, and bank credit reporting.

---

## 3. Personal Taxes (Individuals, ZZP, DGA, Investors, Expats)

### 3.1 Tax Residency

Under **AWR Article 4**, tax residency is determined *naar de omstandigheden* (facts and circumstances) — permanent home available, family/social ties, employment/economic centre, duration of stay, and BRP municipal registration. Residents are taxed on worldwide income; non-residents only on NL-source income.

### 3.2 Personal Income Tax (*Inkomstenbelasting* — IB 2026)

Governed by the *Wet inkomstenbelasting 2001* (Wet IB 2001). Three-box system. **Filing window:** **1 March – 1 May** following tax year; timely request extends deadline 4 months to **1 September** (tax adviser *Becon* extensions longer). *Belastingrente* runs from **1 July** if tax is payable.

#### Box 1 — Work & Home (2026, 3 Brackets, *incl. Volksverzekeringen*)

| Bracket | 2026 Taxable Income (under AOW age) | 2026 Rate (< AOW) | 2026 Rate (AOW age, born ≥ 1946) | Enacted 2027 Brackets / Rates (< AOW) |
| --- | --- | --- | --- | --- |
| **1** | €0 – **€38,883** | **35.75%** *(8.10% IB + 27.65% premies)* | **17.85%** *(8.10% IB + 9.75% Anw/Wlz)* | €0 – **€37,337**: **35.84%** *(17.94% AOW)* |
| **2** | **€38,884 – €78,426** | **37.56%** | **37.56%** | **€37,338 – €80,819**: **38.02%** |
| **3** | **≥ €78,427** | **49.50%** | **49.50%** | **≥ €80,820**: **49.50%** |

- *Note:* Pre-1946 AOW retirees have a bracket 1 ceiling of **€41,123** in 2026.
- *Volksverzekeringen* inside Bracket 1 (up to €38,883): **AOW 17.90%** + **Anw 0.10%** + **Wlz 9.65%** = **27.65%**.
- **Eigenwoningforfait 2026:** Lower bands **0% (≤€12,500)**, **0.10% (€12,500–€25,000)**, **0.20% (€25,000–€50,000)**, **0.25% (€50,000–€75,000)**; standard **0.35%** (€75,000–€1,350,000); **2.35%** above €1,350,000. **Wet Hillen** deduction (for minimal/no mortgage): **71.867%** (2026) → **67.067%** (2027).

#### Key 2026 Tax Credits (*Heffingskortingen*, < AOW age)

- **Algemene heffingskorting (AHK):** Calculated on total ***verzamelinkomen* (Box 1 + Box 2 + Box 3)** since 2025!
  - Max **€3,115** (up to €29,736).
  - Phase-out: **−6.398%** per euro above €29,736; reaches **€0** at **€78,426**.
- **Arbeidskorting (AK):** Calculated on Box 1 **labour income** (*arbeidsinkomen*; enacted 2027 adds **+€17** to max AK):
  - `€0 – €11,965`: `8.324%`
  - `€11,966 – €25,845`: `€996 + 31.009%` over excess above `€11,965`
  - `€25,846 – €45,592`: `€5,300 + 1.950%` over excess above `€25,845`
  - `€45,593 – €132,920`: Max **€5,685** minus `6.510%` over excess above `€45,592`
  - `≥ €132,921`: **€0**

#### Box 2 — Substantial Interest (≥ 5% Shareholding)

| Bracket | 2026 Single / Fiscal Partners | 2026 Rate | Enacted 2027–2030 Rate (temporary cut) |
| --- | --- | --- | --- |
| **1** | ≤ **€68,843** (partners: **€137,686**) | **24.5%** | **23.5%** |
| **2** | > **€68,843** (partners: > **€137,686**) | **31.0%** | **29.0%** |

- 15% *dividendbelasting* withheld at source is credited directly against the Box 2 assessment. The **€68,843** bracket 1 threshold is frozen through 2030 and reverts to the pre-cut baseline structure in **2031**.
- ***Excessief lenen* (excessive borrowing from own B.V., Art. 4.13(1)(f) Wet IB):** Non-mortgage shareholder debt above threshold is taxed as notional Box 2 dividend: **€500,000** (2026) → **€420,000** (2027) → stepped reductions down to **€100,000** (2031+).

#### Box 3 — Savings & Investments (*Overbruggingsstelsel*)

| Parameter | 2026 | Enacted 2027 |
| --- | --- | --- |
| **Box 3 tax rate** | **36.0%** | **36.0%** |
| **Tax-free allowance (*heffingsvrij vermogen*)** | **€59,357** single / **€118,714** partners | **€60,280** single / **€120,560** partners |
| **Debt threshold (*schuldendrempel*)** | **€3,800** single / **€7,600** partners | Indexed annually |
| **Notional return — bank savings** | **1.28%** *(provisional; finalized early 2027)* | **1.27%** *(provisional)* |
| **Notional return — other assets** (equities, crypto, 2nd property) | **6.00%** *(definitive)* | **6.38%** *(provisional)* |
| **Notional return — debts** | **2.70%** *(provisional)* | **2.85%** *(provisional)* |
| **Reference date (*peildatum*)** | **1 January 2026** | **1 January 2027** |

- ***Tegenbewijsregeling* (Actual-Return Option):** Taxpayers pay tax on the **lower** of notional return or **actual return** (interest, dividends, rental income, *and* **unrealized** fair-value gains/losses). When using actual return, the *heffingsvrij vermogen* is **not** deducted separately, and negative annual totals floor at €0 (no loss carryforward).
- **Structural reform enacted:** On **15 Dec 2026**, the Eerste Kamer passed the *Wet werkelijk rendement box 3* (and novelle); target launch date for the permanent actual-return regime is **2029** — rates **35.5%** (≤ **€60,000** actual return) / **38.5%** (above €60,000), with listed **equities taxed on disposal** (capital-gains basis) rather than annual unrealized accrual.

### 3.3 Self-Employed / ZZP / *Eenmanszaak*

| Facility / Rule | 2026 | Enacted 2027 / Notes |
| --- | --- | --- |
| **Zelfstandigenaftrek** | **€1,200** *(€600 if AOW age)* | Requires **≥ 1,225 hrs/yr** (*urencriterium*). Down from €2,470 (2025); further cut to **€900** in 2027. |
| **Startersaftrek** | **€2,123** | Add-on to *zelfstandigenaftrek* (total €3,323; max 3× in first 5 yrs). Enacted 2027 cuts it sharply to **€10**, then full repeal in 2028. |
| **MKB-winstvrijstelling** | **12.7%** | Applied to profit *after* entrepreneur deductions; no 1,225-hr test required. |
| **Max deduction tax-benefit rate** | **37.56%** | Caps tax relief from entrepreneur deductions (*tariefsaanpassing*) to Bracket 2 rate. |
| **WBSO S&O deduction (IB)** | **€15,979** (+ **€7,996** starter add-on) | Fixed R&D deduction subject to RVO S&O declaration & ≥ 500 R&D hrs. |
| **Zvw contribution (self-employed)** | **4.85%** | Capped at **€79,409** profit/income (**max €3,851.34/yr**). Assessed separately via Zvw notice. |
| **Wet DBA / Wet VBAR enforcement** | **Active enforcement (penalty relief)** | Belastingdienst enforces false self-employment (*schijnzelfstandigheid*) in 2026 with retroactive payroll assessments back to **1 Jan 2025**, **but *verzuimboetes* remain off through 2026** (with a **2027 *motie-Ergin* bridge** delaying routine fines). **Civil legal presumption (Art. 7:610aa BW):** hourly rate below **€36** (2026) / **€38** (2027) creates a rebuttable presumption of employment. |

### 3.4 Employment, DGA & Social Security

- **DGA *gebruikelijk loon* (Art. 12a Wet LB 1964, 2026):** Minimum gross annual salary is the **highest** of: (1) 100% of most comparable employment role (old 25% *doelmatigheidsmarge* / 75% comparable abolished **1 Jan 2023**), (2) highest-paid employee in the B.V. or affiliated group, or (3) statutory floor **€58,000** (3rd leg of highest-of-three; up from €56,000 in 2025). A **lower comparable wage can be substantiated**; salary may be **nil if ≤ €5,000/yr**.
- **2026 Statutory Payroll & Employer Social Contributions** (max insured wage **€79,409/yr**; max daily wage **€304.25**):

| Contribution | 2026 Rate | Payer / Notes |
| --- | --- | --- |
| **AWf — laag** (WW unemployment) | **2.74%** | Employer; permanent written contract (indefinite, non-on-call). Majority DGAs excluded. |
| **AWf — hoog** (WW unemployment) | **7.74%** | Employer; fixed-term / flexible / on-call contracts. |
| **Aof — laag** (WIA/WAO base) | **6.27%** | Employer; small employers (payroll ≤ 25× average insured wage in t−2). |
| **Aof — hoog** (WIA/WAO base) | **7.63%** | Employer; medium/large employers. |
| **Wko opslag** (childcare surcharge) | **0.50%** | Employer; uniform surcharge added to Aof (total small: **6.77%**, med/large: **8.13%**). |
| **Whk** (WGA + ZW-flex) | **1.52% avg** *(0.96% WGA + 0.56% ZW)* | Employer; individualized annual notice (*beschikking*). Small employers pay the **sectoral rate**. |
| **Zvw — employer levy** | **6.10%** | Employer (*werkgeversheffing*) for regular insured employees (max €4,843.95). |
| **Zvw — individual contribution** | **4.85%** | Withheld/paid by non-insured DGAs, ZZP, and pensioners (max €3,851.34). |

- **Key labour rules (cross-check `employment.md`):** Min hourly wage (21+): **€14.71** (H1 2026) → **€14.99** (from **1 July 2026**) → **€15.29** (enacted **2027**). **8% mandatory holiday allowance (*vakantiegeld*)**. Mandatory leave: **4× weekly hours/yr**. Statutory sick pay: **≥ 70%** for up to **104 weeks** (**min-wage floor applies for first 52 weeks**). **WKR (*werkkostenregeling*):** tax-free space **2.00%** on first **€400,000** payroll (**2.16%** in 2027) + **1.18%** above; excess taxed at **80% *eindheffing***. **2027 non-EV company car:** **12% *pseudo-eindheffing*** on fossil-fuel fleet cars made available for private use. Combined **loonaangifte** (XML, monthly or 4-week calendar, incl. zero returns). Retention: **7 years**.

### 3.5 Investments, Capital Gains, Dividends, Interest, Rental & Crypto

- **Private portfolio / crypto / non-primary rental property:** No separate capital gains realization tax in 2026; taxed annually inside **Box 3** (see §3.2). Substantial-interest holdings (≥ 5%) taxed in **Box 2** (dividends & share disposal gains). Trading at professional business intensity shifts income to Box 1 (*winst/resultaat*).
- **DAC8 crypto reporting (EU 2023/2226 / *Wet implementatie EU-richtlijn gegevensuitwisseling cryptoactiva*):** Effective **1 January 2026** (retroactively covering all of calendar 2026). Crypto-asset service providers (MiCA-licensed & registered EU-active platforms) must collect user ID/TIN/tax residency and transaction/balance data, with **first annual reporting to Belastingdienst due 31 January 2027**, followed by automatic EU (DAC8) and OECD (**CARF**) exchange. DAC8 adds *no* new tax — crypto was already reportable in Box 3.

### 3.6 Wealth, Property & Inheritance / Gift Tax

- **Wealth tax:** Served by **Box 3** (no separate net wealth tax).
- **Erfbelasting & Schenkbelasting 2026** (identical rate brackets above applicable exemption):

| Beneficiary Category | Band 1 (`≤ €158,669`) | Band 2 (`> €158,669`) |
| --- | --- | --- |
| **Partner & children** (incl. step/foster) | **10%** | **20%** |
| **Grandchildren & further descendants** | **18%** | **36%** |
| **All others** (siblings, friends, entities) | **30%** | **40%** |

- **2026 Inheritance Exemptions (*Erfbelasting*):** Partner **€828,035** *(reduced by surviving-spouse pension down to exact floor **€213,915**)* · Child / grandchild **€26,230** · Disabled child **€78,671** · Parent **€62,110** · Great-grandchild / other **€2,769**.
- **2026 Gift Exemptions (*Schenkbelasting*):** Annual parent→child **€6,908** · Annual other **€2,769** · One-time parent→child (age 18–40, general) **€33,129** · One-time parent→child (age 18–40, expensive study ≥ €20k/yr) **€69,009**. *(Housing "jubelton" permanently abolished since 2024.)*

### 3.7 Inbound / Expat Regime (30% → 27% Ruling)

| Parameter | 2026 | Enacted 2027 | Transition / Notes |
| --- | --- | --- | --- |
| **Max tax-free allowance** | **30%** | **27%** | **2027 cohorts:** pre-2024 entrants keep **30%** (remaining 5-yr term, no gap); **2024** entrants fall to **27%** at the **old (indexed) norm**; **2025+** entrants fall to **27%** at the **higher norm**. |
| **Regular salary norm** (excl. allowance) | **€48,013** | **~€50,436** | Missing norm forfeits ruling for the entire year. |
| **Under-30 with Master's degree** | **€36,497** | **~€38,338** | Accredited MSc equivalent required. |
| **WNT cap (*Balkenende-norm*)** | **€262,000** | **€273,000** | Applies strictly to *everyone* from 1 Jan 2026! Max tax-free allowance: **€78,600** (2026) / **€73,710** (2027). |
| **Partial non-resident status** | **Transitional only** | **Abolished for all** | New entrants lost option on 1 Jan 2025. Pre-2024 holders may use it through **2026**; fully repealed **1 Jan 2027** (worldwide Box 2 & 3 taxed). |

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 `NlCountryFinanceHandler` Parameter Table

| Key | Value / Rule (`2026`, with `2027` delta) |
| --- | --- |
| `countryCode` / `currency` | `"NL"` / `"EUR"` (exclude BES: `"BQ"` / `"USD"` / ABB) |
| `regex.btwId` | `/^NL\d{9}B\d{2}$/` (legal entity RSIN: mod-11; post-2020 sole trader: mod-97 with `N=23, L=21, B=11`, rem = `1` + VIES check) |
| `regex.obNummer` | `/^\d{9}B\d{2}$/` (internal filing only; block from public PDF/UBL invoice output!) |
| `regex.rsin` | `/^\d{9}$/` (mod-11 *elfproef*) |
| `regex.kvk` | `/^\d{8}$/` (mandatory on outbound invoices) |
| `regex.bsn` | `/^\d{9}$/` (modified mod-11 *elfproef*, ≠ `000000000`) |
| `vat.rates` | `[0.21, 0.09, 0.00]` + `exempt` (logies/hotel = `0.21` eff. `2026-01-01`; camping = `0.09`) |
| `vat.korThreshold` / `euKor` | `20000` EUR (NL) / `100000` EUR (EU-wide) |
| `vat.suppletieThreshold` | `1000` EUR (`> 1000` ⇒ *Suppletie btw* alert within 8 weeks of discovery) |
| `vat.icpMonthlyGoodsThreshold` | `50000` EUR / quarter (4-quarter lookback) |
| `vat.dueDateRule` | Domestic monthly/quarterly: last day of next month; annual 2026: `2027-03-31`; foreign: `+2 months` |
| `vpb.brackets` | `[{ upTo: 200000, rate: 0.19 }, { upTo: null, rate: 0.258 }]` (2026 & 2027) |
| `vpb.lossCap` / `ebitdaCap` | `1000000 + 0.50 * excess`, 1y back / ∞ forward; `max(1000000, 0.245 * EBITDA)` |
| `vpb.innovationBox` / `wht` | `0.09`; Dividend WHT `0.15`; Conditional WHT `0.258` |
| `ib.box1Brackets2026` | `<AOW`: `[38883@0.3575, 78426@0.3756, ∞@0.4950]` · `AOW`: `[38883@0.1785, ...]` *(2027: `37337@0.3584, 80819@0.3802, ∞@0.4950`; AK `+€17`)* |
| `ib.ahk2026` | `max: 3115`, start `29736`, slope `-0.06398`, zero `78426` — **input = `verzamelinkomen` (Box 1+2+3)** |
| `ib.ak2026` | `11965@0.08324`; `25845: 996+0.31009`; `45592: 5300+0.01950`; `132920: 5685-0.06510` |
| `ib.box2Brackets2026` | `[68843@0.245, ∞@0.31]` *(2027–2030: `0.235 / 0.29`, frozen threshold reverting 2031; excessief lenen: `500k` 2026 → `420k` 2027 → `100k` 2031+)* |
| `ib.box3_2026` | `rate: 0.36`, `allowance: 59357`, `debtThreshold: 3800`, `savings: 0.0128`, `other: 0.06`, `debt: 0.027`, `tegenbewijsEnabled: true` *(2029 actual-return: `35.5% ≤60k / 38.5% >60k`)* |
| `zzp.2026` | `zelfstandigenaftrek: 1200` (`2027: 900`), `startersaftrek: 2123` (`2027: 10`), `mkbWinstvrijstelling: 0.127`, `maxDeductionRate: 0.3756`, `zvwRate: 0.0485`, `zvwCap: 79409` |
| `payroll.2026` | `dgaMinSalary: 58000` (rule: `max(comparable, topEmployee, 58000)`, nil if `≤5000`), `maxInsuredWage: 79409`, `awfLow: 0.0274`, `awfHigh: 0.0774`, `aofLow: 0.0627`, `aofHigh: 0.0763`, `wko: 0.0050`, `whkAvg: 0.0152` (`wga: 0.0096, zw: 0.0056`), `zvwEmployer: 0.0610`, `zvwIndividual: 0.0485`, `minHourly21Plus: { h1: 14.71, h2: 14.99, y2027: 15.29 }` |
| `expat.2026` | `rate: 0.30` (`2027: 0.27`), `norm: 48013`, `youngMsc: 36497`, `wntCap: 262000` (`2027: 273000`) |
| `retentionYears` | `{ general: 7, payroll: 7, immovableProperty: 10, ossIoss: 10 }` |
| `exports` | **XAF 3.2** (mandatory **XAF 4.0** from `2027-01-01`) with RGS mapping · **Peppol NLCIUS / SI-UBL 2.0** (B2G) · **SBR/XBRL** (Vpb, KVK) · **Loonaangifte XML** · **Opgaaf ICP** + `nl-icp-customer-invoice-evidence.json` & `nl-icp-customer-credit-evidence.csv` · NL BTW CSV |

### 4.2 Complete 2026 Worked Demo Scenario — *KanaalSoft B.V.*

**Entity profile:** Fictional Dutch B.V. (`NL850123458B01`, KVK `81234567`, RSIN `850123458` — passes *elfproef*: `154 mod 11 = 0`), FY `2026-01-01` – `2026-12-31`, *factuurstelsel*, quarterly BTW, small employer (*kleine werkgever*). One permanent employee (age 32, gross **€60,000.00**/yr incl. 8% holiday pay) and one sole DGA (100% shares, age 40, no fiscal partner, excluded from WW/WIA).

#### A. Revenue, Operating Costs & Net BTW (FY 2026)

| Line Item | Net (EUR) | BTW Rate | BTW (EUR) | Reporting Line |
| --- | ---: | ---: | ---: | --- |
| Domestic SaaS & advisory sales | 420,000.00 | 21% | +88,200.00 | BTW return 1a |
| Intra-EU B2B SaaS services (DE/BE) | 30,000.00 | 0% (RC) | 0.00 | BTW 3b + **Opgaaf ICP** |
| **Total Revenue (*netto-omzet*)** | **450,000.00** | — | **+88,200.00** | — |
| Domestic purchases (cloud, SaaS, office) | (50,000.00) | 21% | −10,500.00 | BTW 5b (input) |
| Reduced-rate purchases (books, rail, catering) | (4,000.00) | 9% | −360.00 | BTW 5b (input) |
| Non-BTW OpEx & depreciation (insurance, bank, dep.) | (15,722.00) | Exempt/N/A | 0.00 | Not in BTW base |
| **Net BTW Payable to Belastingdienst** | — | — | **77,340.00** | Quarterly, end of next month |

#### B. Payroll & Employer Social Costs (*Loonaangifte* 2026)

| Component | Employee (€60,000, permanent) | DGA (€60,000, non-insured) |
| --- | ---: | ---: |
| **Gross salary** *(Note: employee earns €60k > €58k floor, so DGA minimum under Art. 12a Wet LB is **€60,000.00**!)* | **60,000.00** | **60,000.00** |
| AWf laag (`2.74%`, permanent contract) | 1,644.00 | 0.00 *(excluded)* |
| Aof laag (`6.27%`, small employer) | 3,762.00 | 0.00 *(excluded)* |
| Wko opslag (`0.50%`, uniform childcare) | 300.00 | 0.00 *(excluded)* |
| Whk (`1.52%`, 2026 national avg illustrative) | 912.00 | 0.00 *(excluded)* |
| Zvw employer levy (`6.10%`, capped at €79,409) | 3,660.00 | 0.00 *(non-insured)* |
| **Total employer social contributions** | **10,278.00** | **0.00** |
| **Total employer payroll expense (P&L)** | **70,278.00** | **60,000.00** |

#### C. Corporate Income Tax (Vpb 2026) & Dividend Distribution

| Calculation | Amount (EUR) | Notes |
| --- | ---: | --- |
| Revenue (*netto-omzet*) | 450,000.00 | |
| Less: Total personnel cost (`70,278 + 60,000`) | (130,278.00) | |
| Less: Operating expenses & depreciation (`50,000 + 4,000 + 15,722`) | (69,722.00) | |
| **Taxable profit (*belastbare winst*)** | **250,000.00** | KVK category: **Micro** |
| Vpb Bracket 1 (`19.0% × €200,000.00`) | 38,000.00 | Due **1 June 2027** (or Becon) |
| Vpb Bracket 2 (`25.8% × €50,000.00`) | 12,900.00 | |
| **Total Vpb 2026** | **50,900.00** | Eff. rate **20.36%** |
| **After-tax profit** | **199,100.00** | |
| Gross dividend declared to DGA (from after-tax profit) | **100,000.00** | Remaining €99,100 retained |
| Less: 15% *dividendbelasting* withheld by B.V. | (15,000.00) | Remitted within 1 month |
| Initial cash paid to DGA | **85,000.00** | |

#### D. Personal Income Tax (Box 1 & Box 2, 2026)

| Component | Employee (`verzamelink. €60k`) | DGA (`verzamelink. €160k` = €60k B1 + €100k B2) |
| --- | ---: | ---: |
| Box 1 Bracket 1 (`35.75% × €38,883.00`) | 13,900.67 | 13,900.67 |
| Box 1 Bracket 2 (`37.56% × €21,117.00`) | 7,931.55 | 7,931.55 |
| **Gross Box 1 tax + *volksverzekeringen*** | **21,832.22** | **21,832.22** |
| Less: *Algemene heffingskorting* (`3,115 − 6.398% × (verz. − 29,736)`) | **(1,178.71)** | **0.00** *(phased out at €78,426!)* |
| Less: *Arbeidskorting* (`5,685 − 6.510% × (60,000 − 45,592)`) | **(4,747.04)** | **(4,747.04)** |
| **Net Box 1 tax (*loonheffing* / IB)** | **15,906.47** | **17,085.18** |
| Less: Zvw individual bijdrage (`4.85% × €60,000.00`, DGA only) | — | (2,910.00) |
| **Net cash salary after tax & Zvw** | **44,093.53** | **40,004.82** |
| **Box 2 tax on €100,000 dividend** (`24.5% × €68,843 = €16,866.54` + `31.0% × €31,157 = €9,658.67`) | — | **26,525.21** *(€26,525 rounded down on IB notice)* |
| Less: 15% dividend WHT already withheld (creditable) | — | (15,000.00) |
| **Remaining Box 2 due on IB assessment** | — | **11,525.21** *(€11,525)* |
| **Net dividend after all personal tax** | — | **73,474.79** |
| **DGA total annual net cash (salary + dividend)** | — | **113,479.61** |

> **Implementation edge cases demonstrated:** (1) Employee salary (€60k) raises the DGA *gebruikelijk loon* floor above €58k. (2) DGA's Box 2 dividend pushes *verzamelinkomen* to €160k, wiping out **€1,178.71** of *algemene heffingskorting* (triggers catch-up tax on annual IB return if withheld on standard payroll table). (3) Belastingdienst rounds final IB assessments down to whole euros. (4) **Total taxes collected across scenario:** BTW `€77,340.00` + Vpb `€50,900.00` + Employer social `€10,278.00` + Employee Box 1 `€15,906.47` + DGA Box 1 `€17,085.18` + DGA Zvw `€2,910.00` + Box 2 `€26,525.21` = **€200,944.86**.

---

## 5. Official Sources & Verification Date

Verified **2026-12-20** against authoritative Dutch government publications:

- **Belastingdienst — IB Box 1/2/3, credits, Zvw, payroll, BTW, Vpb, inheritance/gift, expat ruling:**
  - <https://www.belastingdienst.nl/wps/wcm/connect/nl/btw/content/uiterste-aangifte-en-betaaldatums>
  - <https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/btw_aangifte_doen_en_betalen/aangifte_corrigeren/>
  - <https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/zakendoen_met_het_buitenland/goederen_en_diensten_naar_andere_eu_landen/opgaaf_icp/tijdvak_opgaaf_icp/tijdvak_opgaaf_icp>
  - <https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/btw/administratie_bijhouden/administratie_bewaren/administratie_bewaren>
  - <https://www.belastingdienst.nl/wps/wcm/connect/nl/personeel-en-loon/content/loonaangifte-aangifte-loonheffingen>
  - <https://odb.belastingdienst.nl/auditfiles/> (XAF XML Auditfile Financieel)
- **Belastingdienst Caribisch Nederland (ABB):** <https://www.belastingdienst-cn.nl/>
- **Rijksoverheid — Minimum wage 2026, Belastingplan 2027, 30%/27% ruling, DAC8:**
  - <https://www.rijksoverheid.nl/themas/werk/minimumloon/bedragen-minimumloon/bedragen-minimumloon-2026>
  - <https://www.rijksoverheid.nl/onderwerpen/belastingplan>
- **Business.gov.nl (RVO) & KVK — Retention, invoicing, payroll, statutory thresholds:**
  - <https://business.gov.nl/regulations/keeping-business-records/>
  - <https://business.gov.nl/regulations/invoice-requirements/>
  - <https://business.gov.nl/regulations/payroll-tax/>
  - <https://business.gov.nl/finance-and-taxes/filing-tax-returns/filing-your-vat-return-in-the-netherlands/>
  - <https://www.kvk.nl/> (BW2 Title 9 / EU 2023/2775 thresholds & SBR filing)
- **CBS (Intrastat / IDEP+):** <https://www.cbs.nl/>
- **Statutes (`wetten.overheid.nl`):** *Algemene wet inzake rijksbelastingen (AWR)* · *Wet IB 2001* · *Wet Vpb 1969* · *Wet OB 1968* · *Wet LB 1964* · *Wet bronbelasting 2021* · *Wet minimumbelasting 2024* · *BW Boek 2 Titel 9* · *EU Directive 2023/2226 (DAC8)* · *EU Directive 2023/2775*

---

## Independent Grok 4.7 Review Verification (2026-12-20)

All findings from the independent Grok 4.7 adversarial review were verified and incorporated into this dossier:
- 2027 Box 1 first threshold corrected to **€37,337** (`35.84% ≤€37,337 / 38.02% ≤€80,819 / 49.50%` above; AK `+€17`).
- EIA corrected to **40% (2026) → 45% (2027)**; Whk split corrected to **WGA 0.96% + ZW 0.56% = 1.52%** (sectoral rate for small employers).
- DGA Art. 12a Wet LB updated (25% *doelmatigheidsmarge* abolished 1 Jan 2023; €58,000 is the 3rd leg; lower comparable wage substantiable; nil if ≤€5,000).
- Demo RSIN fixed to **`850123458`** / **`NL850123458B01`** (verified *elfproef*: `154 mod 11 = 0`); full sole-trader mod-97 rule (`N=23, L=21, B=11`, rem = `1`) added.
- AHK zero point corrected to **€78,426**; partner pension-imputation floor tightened to exact **€213,915**; KOR re-entry bar / 4-week notice / €2,200 rule, DBA/VBAR *verzuimboetes* / *motie-Ergin* / Art. 7:610aa BW €36/€38 presumption, and 30% ruling 2027 cohort rules updated.
- Missing regimes added: *Excessief lenen* (`€500k → €420k → €100k`), Box 2 frozen €68,843 threshold reverting 2031, Box 3 2029 actual-return rates (`35.5%` / `38.5%`, equities on disposal), 2027 *Overdrachtsbelasting* `8%→7%`, WKR (`2%`/`1.18%`, `2.16%` 2027, `80%`), 8% holiday allowance & 52-wk min-wage sick pay floor & 2027 `€15.29` min wage / `12%` non-EV car *pseudo-eindheffing*, 2027 *Startersaftrek* `€10`, CFC Art. 13ab & TP Art. 8b, BTW *fiscale eenheid* Art. 7(4), KIA/MIA/Vamil, *Eigenwoningforfait* lower bands & *Wet Hillen* (`71.867%`/`67.067%`), XAF 4.0 mandatory from `2027-01-01`, and Nessie ICP evidence files (`nl-icp-customer-invoice-evidence.json`, `nl-icp-customer-credit-evidence.csv`).
