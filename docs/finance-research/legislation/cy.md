# Cyprus (CY) — 2026 Commercial & Personal Financial and Tax Legislation Dossier

> **Prepared for:** Nessie CFO & Finance (`CyCountryFinanceHandler`)
> **Verification date:** 20 December 2026
> **Legislative baseline:** Income Tax Law 118(I)/2002 (as amended by **Law 244(I)/2025**, 2026 Tax Reform), Special Contribution for the Defence Law 117(I)/2002 (as amended by **Law 245(I)/2025**), Assessment & Collection of Taxes Law (**Laws 242(I)/2025 & 243(I)/2025**), Repeal of the Stamp Duty Laws **Law 239(I)/2025** *(enacted alongside the 22 Dec 2025 package, published in the Official Gazette 31 Dec 2025, effective 1 Jan 2026)*, Pillar Two **Law 151(I)/2024**, DAC8 / CARF **Law 38(I)/2026**, Value-Added Tax Law 95(I)/2000 (as amended), Companies Law Cap. 113 (as amended by **Law 2(I)/2026** effective 6 Feb 2026), Capital Gains Tax Law 52/1980 (as amended), Public Procurement e-Invoicing **Law 89(I)/2019**, Social Insurance Law 59(I)/2010, and General Healthcare System (GeSY/GHS) Law 89(I)/2001.
> **Existing country skill references:** [SKILL.md](../../platform-skills/finance-accounting-cy/SKILL.md) · [employment.md](../../platform-skills/finance-accounting-cy/employment.md)

The landmark **2026 Cyprus Tax Reform** was voted by the House of Representatives on **22 December 2025**, published in the Official Government Gazette (No. 5070) on **31 December 2025**, and took effect on **1 January 2026**. Key pre-2026 vs 2026 contrasts (CIT 12.5% → 15%, SDC on dividends 17% → 5%, Deemed Dividend Distribution abolished for post-2026 profits, SDC on rent abolished, Stamp Duty abolished, PIT tax-free threshold €19,500 → €22,000, crypto flat 8%, small-company review threshold €200k → €300k effective 6 Feb 2026) are stated explicitly throughout.

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Field | Value / Specification |
| --- | --- |
| **ISO 3166-1 alpha-2 / alpha-3** | `CY` / `CYP` (EU Member State, Eurozone) |
| **Territorial scope** | Republic of Cyprus (areas under effective control of the Government) |
| **Currency** | Euro (`EUR`, `€`, minor unit 2 decimals) |
| **Personal tax year (PIT)** | Calendar year: `1 January – 31 December` |
| **Corporate tax year (CIT)** | Calendar year (`1 January – 31 December`) *(companies may keep a different accounting year, apportioned to calendar tax years where required)* |
| **Tax authority** | **Cyprus Tax Department (Τμήμα Φορολογίας)**, Ministry of Finance — <https://www.gov.cy/mof-tax/en/> |
| **Mandatory e-filing portal** | **Tax For All (TFA)** — <https://www.gov.cy/mof-tfa/en/> *(VAT, VIES, PAYE/TD7, TD4, TD1 from 2026 tax cycle)*; legacy **TAXISnet** retained for Intrastat and transitional filings |
| **Company registry** | **Department of Registrar of Companies and Intellectual Property (DRCIP)** — <https://www.companies.gov.cy/en/> |
| **Social insurance authority** | **Social Insurance Services (SIS / ΥΚΑ)**, Ministry of Labour & Social Insurance — <https://www.mlsi.gov.cy/mlsi/sid/> |
| **Hiring & termination portal** | **ERGANI Information System** — <https://www.gov.cy/service/pliroforiako-systima-ergani/> |
| **Healthcare authority (GeSY/GHS)** | **Health Insurance Organisation (HIO / ΟΑΥ)** *(collected via TFA for non-salary income and SIS for payroll)* |
| **EU VAT ID format** | `CY` + 8 digits + 1 uppercase check letter (e.g., `CY10123456L`; `12345678X` national form) |
| **EU VAT regex (exact)** | `^CY\d{8}[A-Z]$` *(national VAT form omits `CY` prefix; mod-check letter derived from numeric body)* |
| **TIC / TIN (Tax Identification Code)** | 8 digits + 1 uppercase Latin check letter. Since **27 March 2023**, all newly issued TICs start with `6` (e.g., `60000000A`); legacy TICs start with `0–9` (e.g., `12345678L`). |
| **TIC regex (exact)** | `^\d{8}[A-Z]$` *(case-insensitive input should be normalised to uppercase; new issues match `^6\d{7}[A-Z]$`)* |
| **HE Company Number** | Prefix `HE` (Cyprus company) or `AE` (overseas company with place of business) + up to 9 digits without leading zeros (standard domestic Ltds: 1–6 digits, e.g., `HE123456`). |
| **HE Company Number regex** | `^HE[1-9]\d{0,5}$` *(strict domestic 1–6 digits)* · `^(HE|AE)[1-9]\d{0,8}$` *(permissive including legacy/overseas and future growth)* |
| **Social Insurance Number (Individual)** | 6-digit numeric string (e.g., `123456`). |
| **Social Insurance Number regex (Individual)** | `^\d{6}$` |
| **Employer Registration Number (SIS)** | Slash-delimited composite identifier assigned by Social Insurance Services (commonly `NNNNNNN/N/NNNN`, e.g., `1234567/1/1234`). |
| **Employer SIS regex** | `^\d{1,8}/\d/\d{1,5}$` |
| **IBAN format** | `CY` + 2 check digits + 3-digit bank code + 5-digit branch code + 16-char alphanumeric account (`28` chars total, e.g., `CY17002001280000001200527600`) |
| **IBAN regex (exact)** | `^CY\d{2}\d{3}\d{5}[0-9A-Z]{16}$` |
| **Default VAT FX source** | **European Central Bank (ECB)** or official Cyprus Tax Department / Customs exchange rate consistent with the supply date *(recorded EUR + source currency + FX rate/date retained per VAT records guidance)* |

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporate Income Tax (CIT) — 2026 Reform Rates & Regimes

| Tax / Regime | 2026 Rate / Rule | Pre-2026 Comparison & Notes |
| --- | --- | --- |
| **Corporate tax residency** | **Management & control** **OR** **Incorporation in Cyprus** | *2026 reform addition:* Companies incorporated in Cyprus are automatically Cyprus tax residents (subject to Double Tax Treaty tie-breaker overrides). |
| **Standard CIT rate** | **15%** | Raised from **12.5% → 15%** effective **1 January 2026** (Law 244(I)/2025). Aligns domestic headline rate with OECD Pillar Two. |
| **Tax loss carry-forward** | **7 years** | Extended from **5 years → 7 years** effective 1 January 2026. Group relief (current-year surrender between 75%-owned Cyprus group companies) remains available. |
| **IP Box regime (OECD modified nexus)** | **80% deduction** on qualifying net IP profits → **3.0% effective CIT** | Effective rate moved from **2.5%** (20% × 12.5%) to **3.0%** (20% × 15%). Covers qualifying patents, copyrighted software, and similar nexus-eligible IP (excluding marketing IP). |
| **Notional Interest Deduction (NID)** | Up to **80%** of taxable profit from new equity → **3.0% effective CIT floor** | Reference rate = 10-year government bond yield of country where funds are invested (at 31 Dec prior year) **+ 5% premium**. Encourages equity funding over debt. |
| **Dividends received (participation exemption)** | **Exempt (0% CIT)** | Broad exemption for dividends from domestic or foreign companies, subject to standard anti-hybrid / deductibility and foreign passive/low-tax anti-abuse tests (**"significantly lower" foreign tax threshold now 7.5%** — half of 15% CIT). |
| **Gains on disposal of shares & securities** | **0% CIT / 0% CGT** | Broad exemption for disposals of qualifying "titles" (shares, bonds, debentures, units, options). **Exception:** unlisted shares in Cyprus property-rich companies (≥ 20% value from Cyprus immovable property — see §2.4). |
| **Crypto-asset disposal gains (Art. 20E)** | **8% flat tax** | *New in 2026 reform:* Applies to net gains on disposal of MiCA-regulated crypto-assets by Cyprus companies & individuals. Mining and staking remain subject to ordinary CIT/PIT. Losses ring-fenced to same-year crypto gains. |
| **Termination / ex-gratia payments > €200,000** | **20% flat tax** on excess; **entire payment non-deductible** for employer | *New in 2026 reform (Art. 20ΣΤ):* Excess above €200,000 is taxed at a flat 20%, and the **entire payment is non-deductible** for the employer *(note ongoing practitioner debate on deductibility of the first €200,000 under Art. 20ΣΤ)*. |
| **R&D super-deduction & entertainment cap** | **120% R&D** (through **2030**); entertainment capped at **€30,000** | Enhanced 120% deduction for qualifying R&D expenses extended through 2030; business entertainment expense cap set at **€30,000** (or 1% of gross income if lower). |
| **9% deemed BIK on shareholder loans** | **9% per annum BIK** | Applies to loans/financial facilities to **direct and indirect** shareholders (and connected persons) unless properly documented as arm's-length. |
| **Transfer Pricing local file thresholds** | **€2.5M** general / **€5M** goods / **€10M** financing | Raised local file documentation thresholds for related-party transactions per category. |
| **Pillar Two global minimum tax** | **15%** (IIR / UTPR / DMTT) | Enacted **December 2024** via **Law 151(I)/2024** (transposing EU Directive 2022/2523) for MNE & large domestic groups with consolidated revenue **≥ €750 million** in ≥ 2 of the preceding 4 fiscal years. |
| **Corporate Tax Return (TD4)** | Due **31 January T+2** via TFA *(moved forward 2 months)* | *2026 reform change:* For tax year **2026**, TD4 and balancing tax payment are due **31 January 2028** *(previously 31 March T+2 / 15 months)*. |
| **Provisional (Temporary) Tax** | 2 equal instalments: **31 July** & **31 December** | Calculated at **15%** on estimated current-year taxable profit. Final revision window closes **31 December**. Estimating **< 75%** of final actual profit triggers a **10% additional tax surcharge** on the shortfall. |

> **Practical note on TD4 deadline:** The reform moved the general TD4 return deadline to **31 January T+2** (13 months after calendar year end). Because many prior practitioner guides still cite the historic 15-month / 31 March T+2 deadline, `CyCountryFinanceHandler` should parameterise the filing deadline by tax year (`<= 2025`: 31 March T+2 / administrative decrees; `>= 2026`: **31 January T+2**).

### 2.2 Value-Added Tax (VAT) — 2026 Rates, Thresholds & Returns

| VAT Rate | Scope |
| --- | --- |
| **19% (Standard)** | Default rate for most goods and services (professional/legal/IT/SaaS services, retail goods, general B2B/B2C). |
| **9% (Reduced)** | Hotel accommodation, restaurants/catering, passenger transport (taxis, intercity/rural buses), domestic electricity, qualifying residential photovoltaic installations for self-consumption. |
| **5% (Reduced)** | Medicines, medical equipment, certain foodstuffs/takeaway/non-alcoholic drinks, water supply, hairdressing, renovation of older dwellings, cultural/sporting event admissions, and **primary residence construction/purchase**: **130 m² / €350,000** inside a **190 m² / €475,000** total cliff *(exceeding the cliff loses the 5% rate)*. *(Books, newspapers & periodicals moved to **3%** only — not 5%.)* |
| **3% (Super-reduced)** | **Books, newspapers & periodicals** (printed & qualifying), first-performance theatre/concert/cultural event tickets, certain waste collection/street cleaning, specified equipment for persons with disabilities. |
| **0% (Zero-rated)** | Extra-EU exports, qualifying intra-Community B2B supplies of goods, international passenger/freight transport, and designated basic necessity food items subject to active temporary Ministerial decrees. |
| **Exempt (no input recovery)** | Financial & insurance services, medical & hospital care, education, and letting of residential immovable property (commercial property letting may opt to tax in certain cases). |

| VAT Compliance Item | 2026 Threshold / Rule / Deadline |
| --- | --- |
| **Domestic registration threshold** | **€15,600** taxable turnover in any rolling 12-month period (or expected within the next 30 days). Apply via TFA within **30 days** of crossing. |
| **EU SME cross-border scheme** | Effective 2025+: eligible small businesses with **≤ €100,000** Union-wide annual turnover may apply domestic VAT exemptions across participating Member States (using `EX`-suffixed identifier). |
| **B2B EU services (reverse charge)** | **€0 threshold** — registration required before supplying or receiving B2B cross-border EU services under the general rule. |
| **Intra-Community acquisitions of goods** | **€10,251.61** annual calendar threshold. |
| **Non-established suppliers** | **€0 threshold** (first taxable supply in Cyprus triggers registration, unless reverse charge applies). |
| **EU distance selling (OSS)** | **€10,000** Union-wide B2C threshold (otherwise One-Stop Shop). |
| **VAT return period & deadline** | Generally **quarterly** (exact staggered quarters shown on VAT certificate); submitted and paid via **TFA** by the **10th day of the 2nd month** following the period end (e.g., Q1 ending 31 Mar → due **10 May**). Tax boxes reported to **cents**; prescribed value boxes in **whole EUR**. |
| **VAT amendment workflow** | Separate TFA return-amendment workflow (not an overwrite of the draft). Retain submission/amendment acknowledgement separately. |
| **VIES statement (Recapitulative Statement)** | **Monthly** via TFA (manual entry or specified XML import), due by the **15th day of the following month**. **€0 threshold** for qualifying B2B EU supplies. **Nil return rule (VAT Law Art. 42Γ(3)):** if a statement was due for the immediately preceding month, a nil VIES must be submitted for a month with no qualifying supplies unless supplies have permanently ceased and notified in writing. |
| **Intrastat (via TAXISnet)** | **Arrivals (imports):** **€380,000/yr** (detailed: €2,700,000). **Dispatches (exports):** **€75,000/yr** (detailed: €5,800,000). Monthly deadline: **10th day** of the following month. |
| **FX conversion rule** | Invoice amounts in foreign currency must be converted to EUR using the official Cyprus Tax Department / ECB rate for the tax point, retaining source currency, EUR amount, and FX rate/date. |

### 2.3 Withholding Taxes (WHT), Defensive Measures & Special Defence Contribution (SDC)

#### Outbound WHT to Non-Residents & 2025/2026 Defensive Measures

| Payment Type | Standard Non-Resident | Associated Entity in **Low-Tax Jurisdiction (LTJ)** *(CIT < 50% of CY rate)* | Associated Entity in **EU Blacklisted Jurisdiction (BLJ)** *(Annex I)* |
| --- | --- | --- | --- |
| **Dividends** | **0%** | **5% WHT** *(defensive measure)* | **17% WHT** |
| **Interest** | **0%** | **Non-deductible** for CY CIT *(no WHT)* | **17% WHT** |
| **Royalties** | **0%** *(**10%** / **5%** on film/rights used within Cyprus)* | **Non-deductible** for CY CIT *(no WHT)* | **10% WHT** |

> **2026 LTJ List (Tax Department Circular 1/2026, eff. 1 Jan 2026):** 11 jurisdictions where the CIT rate is below 50% of the Cyprus rate (**7.5%**): *Anguilla, Bahamas, Bahrain, Bermuda, British Virgin Islands, Cayman Islands, Guernsey, Isle of Man, Jersey, Turks and Caicos Islands, and Vanuatu* (Anguilla & Vanuatu also overlap with the EU Blacklist, where BLJ precedence rules apply; note **Turks & Caicos Islands** added to the **2027** EU blacklist). Defensive measures apply strictly to **associated entities (≥50% direct/indirect association)**, are subject to **double tax treaty overrides**, and are backed by General Anti-Abuse Rules (GAAR).

#### Special Contribution for the Defence (SDC) — 2026 Reform (Law 245(I)/2025)

| Income Stream | Pre-2026 (Domiciled CY Resident) | **2026 (Domiciled CY Resident)** | **2026 (Non-Dom CY Resident)** |
| --- | --- | --- | --- |
| **Actual dividends** *(from post-2026 profits)* | 17% | **5%** *(widened dividend definition)* | **0% (Exempt)** |
| **Actual dividends** *(pre-2026 profits)* | 17% | **17%** if received **on/before 31 December 2031** *(Law 245(I)/2025 exact clock)* | **0% (Exempt)** |
| **Disguised dividends** *(Law 245(I)/2025)* | — | **10% SDC** *(anti-abuse levy on disguised distributions; widened dividend definition)* | **0% (Exempt)** |
| **Deemed Dividend Distribution (DDD)** | 17% on 70% of accounting profit after 2 yrs | **ABOLISHED** for post-2025 profits; **two exact legacy clocks remain:** **70% of 2024 profits** deemed **31 Dec 2026** (SDC due **31 Jan 2027**), **70% of 2025 profits** deemed **31 Dec 2027** (SDC due **31 Jan 2028**) | **0% (Exempt)** |
| **Fund redemptions (s.4(f))** | — | Effective **1 January 2031** under Law 245(I)/2025 | **0% (Exempt)** |
| **Passive interest (general bank deposits, loans)** | 17% | **17%** | **0% (Exempt)** |
| **Passive interest (CY Gov. bonds, provident/SI funds, total income ≤ €12,000)** | 3% | **3%** | **0% (Exempt)** |
| **Rental income** | 3% on 75% (eff. 2.25%) | **ABOLISHED** *(0% SDC; ordinary IT/CIT only + GeSY **2.65% on gross rent** for individuals)* | **0% (Abolished)** |

*Note: Companies are generally **not** subject to SDC on dividends received from other companies (unless anti-abuse/passive rules apply).*

### 2.4 Local & Transaction Taxes

| Tax / Levy | 2026 Rate / Rule | Reform Notes |
| --- | --- | --- |
| **Stamp Duty** | **ABOLISHED (0%)** | Repealed in full effective **1 January 2026** under **Law 239(I)/2025** (*Repeal of the Stamp Duty Laws of 1963 to 2025*). Documents signed by at least one party on/after 1 Jan 2026 incur **€0** stamp duty (commercial contracts, SPAs, leases, loans, property purchase agreements). Pre-2026 signed documents remain subject to legacy rules. |
| **Capital Gains Tax (CGT)** | **20% flat** | **ONLY** on gains from disposal of **immovable property situated in Cyprus** and **shares in property-rich companies**. **2026 reform change:** property-rich threshold tightened from **50% → 20%** of market value derived directly or indirectly from Cyprus immovable property. Listed shares on regulated exchanges remain exempt. |
| **CGT Lifetime Exemptions (Individuals, 2026)** | Principal residence: **€150,000** *(up from €85,430)* · Agricultural land (farmer): **€50,000** *(up from €25,629)* · General: **€30,000** *(up from €17,086)* | *2026 reform increases.* Subject to an **aggregate overall lifetime cap of €150,000** per person across all categories (principal residence requires ≥ 5 yrs occupation). |
| **Immovable Property Transfer Fees (Land Registry)** | **0%** if property transfer is subject to VAT. Otherwise **permanent 50% reduction** on statutory scale: **1.5%** (€0–€85k) · **2.5%** (€85,001–€170k) · **4.0%** (> €170k) | Headline statutory scale is 3% / 5% / 8%; halved permanently to **1.5% / 2.5% / 4.0%**, payable by buyer on Land Registry assessed market value. |
| **Immovable Property Tax (IPT)** | **None** | Abolished since 2017. (Minor municipal refuse/sewerage charges still apply locally.) |
| **Annual Company Levy (€350)** | **ABOLISHED (€0)** | Abolished from **2024** tax year onward (arrears for 2011–2023 remain payable). |

### 2.5 Statutory Accounting, Audit / Review Thresholds & Filing

| Requirement | 2026 Rule |
| --- | --- |
| **Accounting standards** | **IFRS (as adopted by the EU)** is **mandatory for ALL Cyprus companies** (no simplified national GAAP). |
| **No full size-based audit exemption** | Unlike the UK or Ireland, Cyprus has **no complete exemption from auditor involvement**. Every private company must file IFRS financial statements accompanied by either a **full statutory audit** or (if eligible) a **statutory review engagement**. |
| **Small-company review engagement (Cap. 113, s. 152A)** | **Effective 6 February 2026 (Law 2(I)/2026 / ICPAC Tech Circular 2/2026):** Eligible private companies may elect a lighter **ISRE 2400 (Revised) limited-assurance review** instead of a full statutory audit if they meet **both** criteria for **two consecutive financial years**: (1) **Net turnover ≤ €300,000** *(increased from €200,000; note: turnover includes rent, interest, dividends, royalties)*; and (2) **Total gross assets ≤ €500,000** *(unchanged)*. Excluded: public/PIE entities, regulated entities (CBC/CySEC/Insurance), and parents/groups required to prepare consolidated accounts. |
| **HE32 Annual Return (DRCIP)** | Filed annually within **28 days** of the annual return reference date, accompanied by approved IFRS financial statements of the preceding year. Filing fee: **€20**. Late penalty: €50 day 1 + €1/day (capped at **€150**) + €20 overdue fee. |
| **Record retention & assessment window** | **6 years** from **return submission** (Law **243(I)/2025** — applies to both record retention and ordinary Tax Department assessment period; longer for open audits/fraud). |
| **Self-employed audited / reviewed accounts threshold** | From **TY 2026 (Law 243(I)/2025):** gross annual turnover **> €120,000** *(NOT €70,000)*. Sole traders with turnover **€120,000–€200,000** are eligible for an **ISRE 2400 review** if total gross assets **≤ €500,000** for 2 consecutive years; above €200,000 requires a full audit. |

### 2.6 E-Invoicing & Digital Reporting

| Channel | 2026 Status & Format |
| --- | --- |
| **B2G Public Procurement** | Transposed **Law 89(I)/2019** (EU Directive 2014/55/EU). All public contracting authorities must **receive and process EN 16931-compliant e-invoices** (since April 2019 central / April 2020 sub-central) via **Peppol BIS Billing 3.0** or the **ARIADNI** Government Gateway. Supplier issuance remains **voluntary** (no domestic B2B mandate in 2026). |
| **TFA VAT Return** | Online web portal submission (EUR; tax boxes to cents, value boxes in whole euros). |
| **TFA VIES Return** | Online web entry or **specified TFA XML import**. |
| **TFA Monthly PAYE & Annual TD7** | Monthly **PAYE remittance** due end of following month via TFA; annual **TD7 employer return** (CSV/XML/portal) due **31 March** following the tax year. |
| **DAC8 / CARF (Crypto Reporting)** | Transposed via **Law 38(I)/2026**. Reporting Crypto-Asset Service Providers (RCASPs) must collect transaction data from **1 January 2026**; **first reporting deadline: 30 June 2027**. |

---

## 3. Personal Taxes

### 3.1 Tax Residency & Non-Dom Regime

| Rule | 2026 Criteria & Changes |
| --- | --- |
| **183-day rule** | Physical presence in Cyprus **> 183 days** in a calendar year = Cyprus tax resident. |
| **60-day rule** *(2026 reform liberalised)* | Four cumulative conditions within the calendar year: (1) spend **≥ 60 days** in Cyprus; (2) **do NOT spend > 183 days** in any other single state; (3) carry on business, be employed, or hold an office (e.g., director) in a Cyprus tax-resident company at any time during the year (not terminated in-year); (4) maintain a **permanent home** in Cyprus (owned or rented). **2026 Reform Change (Law 244(I)/2025):** the historic negative requirement *"must not be tax resident in any other state"* was **DELETED**. Dual-residency conflicts are now resolved via Double Tax Treaty tie-breaker rules. |
| **Non-Dom status (17-year exemption)** | Cyprus tax-resident individuals **without a Cyprus domicile of origin** are exempt from SDC on worldwide **dividends and passive interest** (0% SDC; **GeSY 2.65% capped at €180,000 still applies**). Lost upon becoming deemed domiciled after being Cyprus tax resident for **17 out of the previous 20 years**. |
| **Deemed-Domiciled SDC Replacement (Art. 3D, *new 2026*)** | **NOT a non-dom extension** — upon becoming **deemed domiciled** after year 17, qualifying individuals may elect the **Alternative Method of Imposition of SDC**: pay a **€250,000 lump sum** (= €50,000/yr equivalent) covering a **5-year period** in place of standard SDC on dividends/interest, renewable once for a second 5-year block (**up to 27 years total**). Application deadline: 30 June of the first year. |

### 3.2 Personal Income Tax (PIT) — 2026 Brackets & Deductions

#### Progressive Income Tax Bands (Effective 1 January 2026 — Law 244(I)/2025)

| Taxable Income Band (EUR) | 2026 Rate | Pre-2026 Comparison |
| --- | --- | --- |
| **€0 – €22,000** | **0%** | Tax-free band raised from **€19,500 → €22,000** |
| **€22,001 – €32,000** | **20%** | Band shifted from €19,501–€28,000 |
| **€32,001 – €42,000** | **25%** | Band shifted from €28,001–€36,300 |
| **€42,001 – €72,000** | **30%** | Band shifted from €36,301–€60,000 |
| **Over €72,000** | **35%** | Top bracket threshold raised from **€60,000 → €72,000** |

#### Statutory Deductions (2026)

- **1/5 (20%) Collective Deduction Cap (unchanged):** Combined employee **Social Insurance (8.8%)**, **GeSY (2.65%)**, approved **provident/pension/medical funds**, and qualifying **life insurance premiums** (capped at 7% of insured sum) are tax-deductible up to **20% (one-fifth) of pre-deduction net taxable income**. Excess is permanently lost.
- **2026 Family, Housing & Green Deductions** *(strictly conditional on timely tax filing + mutual spousal data-sharing consent)*:

| Household Composition | Max Gross Household Income Cap |
| --- | --- |
| Single person (living alone, no dependents) | **€40,000** *(for housing / green deductions)* |
| Married / cohabiting couple, **0 dependent children** | **€90,000** |
| Family / single parent, **1–2 dependent children** | **€100,000** |
| Family / single parent, **3–4 dependent children** | **€150,000** |
| Family / single parent, **5+ dependent children** | **€200,000** |

| Deduction Item (2026) | Allowance | Conditions |
| --- | --- | --- |
| **1st dependent child** *(incl. students ≤ age 24)* | **€1,000 per parent** | **Doubled** for single-parent / sole legal custody. |
| **2nd dependent child** | **€1,250 per parent** | Doubled for single-parent / sole custody. |
| **3rd and each subsequent child** | **€1,500 per parent** | Doubled for single-parent / sole custody. |
| **Primary residence mortgage interest OR rent** | Up to **€2,000 per person** *(€4,000 couple)* | Mortgage must be performing; **rent MUST be paid electronically** (cash/cheque disqualified). |
| **Green / energy upgrades or new EV** | Up to **€1,000 per person** | Qualifying home energy-efficiency upgrade or new electric vehicle; unused amount carries forward up to **4 years**. |

- **Special pension flat rates (individuals):** **Foreign pension** taxed at **5% flat** on amounts **> €5,000/yr** (or progressive rates by election); **widow(er) pension** taxed at **20% flat** on amounts **> €22,000/yr** (or progressive rates by election).
- **Mandatory TD1 filing (from TY 2026):** All Cyprus tax residents aged **25–71** must file an annual TD1 return regardless of income level.
- **TD59 Declaration:** Employees submit Form **T.D.59 / T.D.59A** to their employer to claim 2026 deductions/exemptions through monthly PAYE.
- **TD1 Annual Return Deadline:** From **tax year 2026 onward**, standard TD1 (without audited accounts) is due **31 July** of the following year via **TFA** *(2025 transitional TD1 was extended by decree to 31 October 2026)*. Self-employed with audited/reviewed accounts (**> €120,000** turnover, Law 243(I)/2025) follow the extended corporate filing track (**31 January T+2**).

### 3.3 Self-Employed Social Security (2026)

| Contribution | 2026 Rate | Base & Thresholds |
| --- | --- | --- |
| **Social Insurance (Self-Employed)** | **16.6%** | Combined rate on **occupational-category minimum weekly insurable earnings** (2026 range ~**€331/wk** manual/agricultural up to **€982+/wk** senior professionals) OR actual earnings if approved lower (Form YKA 1-017) or elected higher, **capped at €68,904/yr (€5,742/mo; €1,325/wk)**. Billed quarterly. |
| **GeSY / GHS (Self-Employed)** | **4.0%** | On actual gross self-employment income, capped at **€180,000/yr**. |
| **HRDA Levy** | **0.5%** | Applied alongside SI where applicable, subject to the **€68,904** annual cap. |
| **PIT** | Progressive 0%–35% (2026 bands) | SI + GeSY contributions deductible within the 20% cap. Audited/reviewed accounts required if turnover **> €120,000/yr** (Law 243(I)/2025; review allowed €120k–€200k if gross assets ≤€500k for 2 yrs). |

### 3.4 Employment & Social Security Contributions (2026)

| Contribution | Employee Rate | Employer Rate | 2026 Earnings Cap | Notes |
| --- | --- | --- | --- | --- |
| **Social Insurance Fund (SI)** | **8.8%** | **8.8%** | **€5,742/mo** (`€68,904/yr`; **€1,325/wk**) | **Per-pay-period ceiling** (NOT annualised true-up). Raised from 8.3% in Jan 2024; remains **8.8% + 8.8%** for 2026–2028. |
| **GeSY / GHS (National Health System)** | **2.65%** | **2.90%** | **€180,000/yr cumulative** | **Cumulative annual cap** across all income sources (separate from SI). |
| **Redundancy Fund** | — | **1.2%** | **€68,904/yr** | Same cap as SI. |
| **HRDA (Human Resource Dev. Authority)** | — | **0.5%** | **€68,904/yr** | Same cap as SI. |
| **Social Cohesion Fund** | — | **2.0%** | **Uncapped** | Calculated on **total gross earnings**. |
| **Total statutory baseline (excl. Holiday Fund)** | **11.45%** *(within SI cap)* | **15.40%** *(within SI cap)* | Mixed (see above) | Above €68,904 up to €180,000: Employee 2.65% / Employer 4.90%. Above €180,000: Employee 0% / Employer 2.0%. |
| **Central Holiday Fund** *(optional)* | — | *8.0%* | *€68,904/yr* | Only if employer is **not** exempt (most employers providing paid annual leave directly are exempt). |

- **2026 National Minimum Wage** *(from 1 Jan 2026, covered private sector)*: **€979/month** on hiring; **€1,088/month** after 6 months' continuous employment with the same employer.
- **Annual Leave & Sickness:** 20 days/yr (5-day week) or 24 days/yr (6-day week). SIS sickness waiting period is normally 3 days.
- **ERGANI Notification:** New hires must be notified in **ERGANI no later than the day before employment starts**; terminations are also reported through ERGANI.
- **Payroll Payment vs Annual Return:** **Monthly PAYE tax payment** AND **Social Insurance remittance** are both due by the **end of the following calendar month**. The **annual TD7 employer return** is filed separately via TFA by **31 March** following the tax year.

### 3.5 Investments, Capital Gains, Dividends & Crypto

| Asset / Income Type | 2026 PIT | 2026 SDC (Domiciled / Non-Dom) | 2026 GeSY | CGT / Notes |
| --- | --- | --- | --- | --- |
| **Listed & unlisted equities** *(non-property-rich)* | 0% | — | — | **0% CGT** |
| **Cyprus immovable property & shares in ≥ 20% property-rich companies** | — | — | — | **20% CGT** (lifetime exemptions €150k / €50k / €30k, capped at €150k total) |
| **Dividends** *(post-2026 profits)* | **0%** | **5%** (Dom) / **0%** (Non-Dom) | **2.65%** *(capped €180k)* | Pre-2026 profit distributions remain at **17%** SDC for Domiciled during transition. |
| **Passive bank interest** | **0%** | **17%** (Dom) / **0%** (Non-Dom) | **2.65%** *(capped €180k)* | 3% SDC for CY gov. bonds / SI / provident funds / total income ≤ €12,000. |
| **Rental income (individuals)** | Progressive **0%–35%** *(after 20% statutory expense deduction)* | **0% (Abolished)** | **2.65% on gross rent** *(capped €180k cumulative)* | SDC abolished eff. 1 Jan 2026. |
| **Crypto-asset disposals (Art. 20E)** | **8% flat tax** | — | Check applicability *(generally exempt from SDC; confirm active vs investment GeSY status)* | MiCA-regulated crypto disposals/swaps. Losses ring-fenced within same tax year. Mining/staking = ordinary PIT. **DAC8/CARF** tracking live from 1 Jan 2026. |
| **Approved employee stock options (Art. 20D)** | **8% flat tax** | — | Confirm payroll classification | Requires **pre-approval by Commissioner before vesting**, min 3-yr vesting, strike ≥ 50% FMV at grant. Capped at 2× annual salary/yr and €1M over rolling 10 yrs (excess taxed at progressive PIT). |

### 3.6 Wealth, Inheritance & Gift Taxes

- **Wealth Tax:** **None**
- **Inheritance / Estate Tax:** **None** *(abolished in 2000)*
- **Gift Tax:** **None** *(note: real estate transfers attract Land Registry transfer fees unless exempt family/parent-to-child transfer)*

### 3.7 Inbound Expat & Relocation Regimes

| Regime | Benefit | Duration | Key Eligibility Rules |
| --- | --- | --- | --- |
| **Article 8(23A)** *(50% High-Earner Exemption)* | **50% exemption** on employment income | **17 tax years** | First employment in Cyprus commencing on/after 1 Jan 2022; annual remuneration **> €55,000**; NOT a Cyprus tax resident for **≥ 15 consecutive tax years** prior to employment *(legacy 10-year test survives only for employments started 1 Jan 2022 – 29 Jun 2023)*. |
| **Article 8(21A)** *(20% Standard Expat Exemption)* | **20% exemption**, capped at **€8,550/year** | **7 tax years** *(starts in tax year **AFTER** commencement — no exemption in year 1)* | First employment in Cyprus (e.g., remuneration ≤ €55,000); employed outside Cyprus for a non-CY employer for **≥ 3 consecutive years** immediately before start. **Cannot combine with Art. 8(23A) or Art. 8(21B).** |
| **Article 8(21B)** *(25% Repatriation / Returnee Exemption, gazetted 6 Mar 2026)* | **25% exemption**, capped at **€25,000/year** | **7 tax years** | Employment income **> €30,000/yr**; **7 consecutive years** residing/working abroad immediately prior. **Cannot combine with Art. 8(23A) or Art. 8(21A).** |

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 `CyCountryFinanceHandler` Parameter Table

```ts
export const CY_FINANCE_PARAMS_2026 = {
  country: 'CY',
  currency: 'EUR',
  taxYear: 'calendar', // 2026-01-01 to 2026-12-31
  identifiers: {
    vatEuRegex: /^CY\d{8}[A-Z]$/,
    vatNationalRegex: /^\d{8}[A-Z]$/,
    ticRegex: /^\d{8}[A-Z]$/, // New issues from 2023-03-27 start with '6'
    ticNewRegex: /^6\d{7}[A-Z]$/,
    heCompanyRegex: /^HE[1-9]\d{0,5}$/,
    heCompanyPermissiveRegex: /^(HE|AE)[1-9]\d{0,8}$/,
    socialInsuranceIndividualRegex: /^\d{6}$/,
    socialInsuranceEmployerRegex: /^\d{1,8}\/\d\/\d{1,5}$/,
    ibanRegex: /^CY\d{2}\d{3}\d{5}[0-9A-Z]{16}$/, // 28 chars
  },
  vat: {
    rates: { standard: 0.19, reduced9: 0.09, reduced5: 0.05, superReduced3: 0.03, zero: 0.0 },
    primaryResidence5Pct: { maxAreaSqm: 130, maxValueEur: 350_000, cliffAreaSqm: 190, cliffValueEur: 475_000 },
    registrationThresholdEur: 15_600,
    euSmeUnionCapEur: 100_000,
    intraEuAcquisitionThresholdEur: 10_251.61,
    intrastatArrivalsEur: 380_000,
    intrastatDispatchesEur: 75_000,
    returnCadence: 'quarterly',
    returnDueRule: '10th_of_2nd_month_after_period_end',
    taxBoxPrecision: 'cents',
    valueBoxPrecision: 'whole_euros',
    viesCadence: 'monthly',
    viesDueDay: 15,
    viesNilReturnIfPriorMonthActive: true,
    portal: 'TFA', // Tax For All (Intrastat on TAXISnet)
    exportDialect: { vat: 'TFA_MANUAL_EUR_RECON', vies: 'TFA_XML', payroll: 'TFA_TD7', b2gEInvoice: 'PEPPOL_BIS_3_EN16931' },
  },
  cit: {
    standardRate: 0.15, // 2026 reform (up from 0.125)
    ipBoxEffectiveRate: 0.03, // 80% exemption * 0.15
    nidMaxProfitShare: 0.80,
    lossCarryforwardYears: 7, // 2026 reform (up from 5)
    cryptoFlatRate: 0.08, // Art. 20E
    pillarTwoRevenueThresholdEur: 750_000_000,
    deemedDividendDistributionEnabled: false, // abolished post-2025; legacy 2024 deemed 2026-12-31 (due 2027-01-31), 2025 deemed 2027-12-31 (due 2028-01-31)
    stampDutyEnabled: false, // abolished 2026-01-01 (Law 239(I)/2025)
    annualCompanyLevyEur: 0, // abolished 2024
    significantlyLowerForeignTaxRate: 0.075, // half of 15% CIT
    rdSuperDeduction: { rate: 1.20, throughYear: 2030 },
    entertainmentCapEur: 30_000,
    tpLocalFileThresholdsEur: { general: 2_500_000, goods: 5_000_000, financing: 10_000_000 },
    indirectShareholderBikRate: 0.09,
    retentionAndAssessmentYears: 6, // from return submission (Law 243(I)/2025)
    exGratiaOver200kTaxRate: 0.20, // entire payment non-deductible for employer (Art. 20ΣΤ)
    provisionalTaxInstalments: ['07-31', '12-31'],
    provisionalTaxUnderestimateThreshold: 0.75,
    provisionalTaxPenaltyRate: 0.10,
    td4DueRule: 'T+2-01-31', // 2026 tax year -> 2028-01-31
    reviewEngagementThreshold: { // effective 2026-02-06 (Law 2(I)/2026)
      netTurnoverEur: 300_000,
      grossAssetsEur: 500_000,
      consecutiveYearsRequired: 2,
    },
    defensiveWht: { // >=50% association; treaty overrides apply; Turks & Caicos 2027 blacklist
      ltj: { dividendWht: 0.05, interestDeductible: false, royaltyDeductible: false, cyprusUseRoyalty: [0.10, 0.05] },
      blj: { dividendWht: 0.17, interestWht: 0.17, royaltyWht: 0.10 },
    },
  },
  pit: {
    bands: [
      { upTo: 22_000, rate: 0.00 },
      { upTo: 32_000, rate: 0.20 },
      { upTo: 42_000, rate: 0.25 },
      { upTo: 72_000, rate: 0.30 },
      { upTo: Infinity, rate: 0.35 },
    ],
    socialDeductionCollectiveCapRatio: 0.20, // SI + GeSY + life/provident/medical
    householdIncomeCaps: { singleNoKids: 40_000, coupleNoKids: 90_000, kids1to2: 100_000, kids3to4: 150_000, kids5plus: 200_000 },
    childDeductionPerParent: { first: 1_000, second: 1_250, thirdPlus: 1_500 },
    housingInterestOrRentCapPerPerson: 2_000,
    greenOrEvCapPerPerson: 1_000,
    cryptoFlatRate: 0.08,
    approvedStockOptionsFlatRate: 0.08,
    td1DueRule: 'T+1-07-31', // without audited accounts (T+2-01-31 with audited accounts; >€120k self-employed per Law 243(I)/2025)
    td1MandatoryAges: { min: 25, max: 71 }, // from TY 2026
    foreignPensionFlat: { thresholdEur: 5_000, rate: 0.05 },
    widowerPensionFlat: { thresholdEur: 22_000, rate: 0.20 },
    expat50PctThresholdEur: 55_000,
    expat50PctNonResYears: 15, // 10 yrs only for starts 2022-01-01..2023-06-29
    expat50PctYears: 17,
    expat20PctCapEur: 8_550,
    expat20PctStartsNextTaxYear: true, // mutually exclusive w/ 8(23A) & 8(21B)
    expat20PctYears: 7,
    expat25PctArt8_21B: { rate: 0.25, capEur: 25_000, minIncomeEur: 30_000, yearsAbroad: 7, years: 7 }, // gazetted 2026-03-06
  },
  sdc: {
    dividendDomiciledPost2026: 0.05,
    dividendDomiciledPre2026Until: '2031-12-31', // 17% if received on/before 2031-12-31
    dividendDomiciledPre2026Transitional: 0.17,
    disguisedDividendRate: 0.10, // Law 245(I)/2025
    fundRedemptionS4fEffective: '2031-01-01',
    dividendNonDom: 0.00,
    passiveInterestDomiciledStandard: 0.17,
    passiveInterestDomiciledReduced: 0.03,
    passiveInterestNonDom: 0.00,
    rentalIncomeRate: 0.00, // abolished 2026-01-01 (GeSY 2.65% on gross rent remains)
    deemedDomiciledSdcReplacementArt3D: 250_000, // 5-yr lump sum replacing SDC
  },
  payroll: {
    siCapAnnualEur: 68_904,
    siCapMonthlyEur: 5_742, // per pay period
    siCapWeeklyEur: 1_325, // per pay period
    gesyCapAnnualEur: 180_000, // cumulative
    employee: { si: 0.088, gesy: 0.0265 },
    employer: { si: 0.088, gesy: 0.029, redundancy: 0.012, hrda: 0.005, socialCohesionUncapped: 0.020 },
    selfEmployed: { si: 0.166, gesy: 0.040, hrda: 0.005, auditThresholdEur: 120_000 },
    minWageHiringMonthlyEur: 979,
    minWageAfter6MonthsEur: 1_088,
    monthlyPayeAndSiDueRule: 'end_of_following_month',
    annualTd7ReturnDueRule: 'T+1-03-31',
  },
  cgt: {
    rate: 0.20,
    propertyRichShareThreshold: 0.20, // tightened from 0.50 in 2026
    lifetimeExemptions: { principalResidence: 150_000, agriculture: 50_000, general: 30_000, aggregateCap: 150_000 },
  },
} as const;
```

### 4.2 Complete 2026 Worked Demo Scenario

**Assumptions:**
- Entity: `Nessie CY Demo Ltd` (`HE412345`, VAT `CY10412345L`, TIC `60412345A`), calendar FY 2026.
- Revenue: **€200,000.00** domestic standard-rated (19% VAT) B2B sales.
- Deductible operating expenses (excl. payroll): **€42,300.00** domestic standard-rated (19% VAT).
- Employee: 1 full-time Cyprus tax-resident employee (single, no dependents, no life/provident policies, no Art. 8(23A)/8(21A) exemption), annual gross salary **€50,000.00** paid in 12 equal monthly instalments. *(Note: €50,000 > €40,000 single-person household income cap, so 2026 housing/green deductions are €0.)*
- Employer is exempt from the optional 8% Central Holiday Fund.
- Resulting taxable profit before CIT: `€200,000.00 − €57,700.00 (total payroll cost) − €42,300.00 (opex) = €100,000.00`.
- Shareholder takes the entire **€85,000.00** post-tax profit as a dividend from **post-2026 profits** (assuming shareholder is also the sole employee, total GeSY income `€50,000 + €85,000 = €135,000 ≤ €180,000` cap, so full 2.65% GeSY applies to the dividend).

#### A. VAT Reconciliation (Annualised 19% Standard Rate)

| Line Item | Net (EUR) | VAT Rate | VAT (EUR) | Gross (EUR) |
| --- | ---: | ---: | ---: | ---: |
| Output VAT on domestic sales | 200,000.00 | 19% | 38,000.00 | 238,000.00 |
| Recoverable input VAT on expenses | 42,300.00 | 19% | (8,037.00) | 50,337.00 |
| **Net VAT payable to TFA** | — | — | **29,963.00** | — |

*(Average per VAT quarter: **€7,490.75**; filed via TFA by 10 May / 10 Aug / 10 Nov / 10 Feb.)*

#### B. Payroll — Employee Payslip & Employer Cost (2026)

| Component | Rate / Formula | Annual (EUR) | Monthly (EUR) |
| --- | --- | ---: | ---: |
| **Gross salary** | — | **50,000.00** | **4,166.67** |
| Employee Social Insurance *(cap €68,904)* | `8.8% × €50,000` | −4,400.00 | −366.67 |
| Employee GeSY *(cap €180,000)* | `2.65% × €50,000` | −1,325.00 | −110.42 |
| *Total SI + GeSY (check vs 20% cap of €10,000)* | `€5,725.00 ≤ €10,000.00` | *(5,725.00)* | *(477.08)* |
| **PIT taxable income** | `€50,000 − €5,725` | **44,275.00** | — |
| ↳ Band €0 – €22,000 @ 0% | — | 0.00 | — |
| ↳ Band €22,001 – €32,000 @ 20% | `€10,000 × 20%` | 2,000.00 | — |
| ↳ Band €32,001 – €42,000 @ 25% | `€10,000 × 25%` | 2,500.00 | — |
| ↳ Band €42,001 – €44,275 @ 30% | `€2,275 × 30%` | 682.50 | — |
| **Income Tax (PAYE / TD7)** | Sum of bands | **−5,182.50** | **−431.88** |
| **Employee Net Take-Home Pay** | `Gross − SI − GeSY − PIT` | **39,092.50** | **3,257.71** *(€3,257.70 on rounded lines; €0.01 diff)* |
| | | | |
| Employer Social Insurance *(cap €68,904)* | `8.8% × €50,000` | 4,400.00 | 366.67 |
| Employer GeSY *(cap €180,000)* | `2.90% × €50,000` | 1,450.00 | 120.83 |
| Employer Redundancy Fund *(cap €68,904)* | `1.2% × €50,000` | 600.00 | 50.00 |
| Employer HRDA *(cap €68,904)* | `0.5% × €50,000` | 250.00 | 20.83 |
| Employer Social Cohesion Fund *(uncapped)* | `2.0% × €50,000` | 1,000.00 | 83.33 |
| **Total Employer Contributions** | **15.40%** | **7,700.00** | **641.67** |
| **Total Cost of Employment (P&L)** | `€50,000 + €7,700` | **57,700.00** | **4,808.33** |

#### C. Corporate Tax & Full Dividend Distribution (Non-Dom vs Domiciled, Post-2026 Profits)

| Step | Non-Dom CY Resident (EUR) | Domiciled CY Resident (EUR) |
| --- | ---: | ---: |
| **Profit before CIT** | **100,000.00** | **100,000.00** |
| Less: Corporate Income Tax (**15%**, 2026 rate) | −15,000.00 | −15,000.00 |
| **After-tax profit / Gross dividend declared** | **85,000.00** | **85,000.00** |
| Less: SDC on dividends *(0% Non-Dom / **5%** Domiciled, 2026 reform)* | 0.00 | −4,250.00 |
| Less: GeSY on dividends (**2.65%**, total income €135k ≤ €180k cap) | −2,252.50 | −2,252.50 |
| **Net cash dividend received** | **82,747.50** | **78,497.50** |
| **Total tax leakage (CIT + SDC + GeSY)** | **17,252.50** | **21,502.50** |
| **Combined effective corp → personal rate** | **17.253%** *(17.2525%)* | **21.503%** *(21.5025%)* |

*(Comparison: under the pre-2026 regime, a Domiciled resident paid 12.5% CIT + 17% SDC + 2.65% GeSY = **29.694%** combined effective rate on distributed profit, and faced mandatory 70% Deemed Dividend Distribution after 2 years. Under 2026 law, retained profits face **0% DDD**, and distributed profits drop from 29.694% → **21.503%** for Domiciled residents!)*

---

## 5. Official Sources & Verification Date

- **Verification date:** **20 December 2026**
- **Cyprus Tax Department — Official Portal & 2026 Tax Reform Hub:** <https://www.gov.cy/mof-tax/en/documents/forologiki-metarrythmisi-2026/>
- **Cyprus Tax Department — Bookkeeping & Record Retention:** <https://www.gov.cy/mof-tax/en/documents/maintenance-of-books-and-records/>
- **Tax For All (TFA) Portal & Guides:** <https://www.gov.cy/mof-tfa/en/> · [TFA Amendment Guide](https://www.gov.cy/mof-tfa/en/documents/user-guide-return-amend/) · [Monthly PAYE / TD7 Guide (Oct 2025)](https://www.gov.cy/app/uploads/sites/29/2025/10/Monthly-Return-PAYE-User-Guide-E%CE%9D.pdf) · [VAT Return Guide (Jan 2026)](https://www.gov.cy/media/sites/167/2026/01/ENG-%CE%9F%CE%B4%CE%B7%CE%B3%CF%8C%CF%82-%CE%A6%CE%A0%CE%91.pdf)
- **VIES Rules & Art. 42Γ(3):** [Cyprus Tax Department VIES FAQ](https://www.gov.cy/mof-tax/en/documents/vies-vat-information-exchange-system/sychnes-erotiseis-gia-ton-anakefalaiotiko-pinaka-vies/) · [VAT Law 95(I)/2000 Art. 42Γ(3) (CyLaw)](https://cylaw.org/nomoi/enop/ind/2000_1_95/section-sc8c0e4ec5-9e6a-1a28-0fd0-4a092d223176.html)
- **2026 Low-Tax Jurisdictions Circular 1/2026 (Gov.cy):** <https://www.gov.cy/mof-tax/en/> *(issued Jan 2026; 11 LTJ list)*
- **TD59 / TD59A Personal Deductions Declaration:** <https://www.gov.cy/mof-tax/en/documents/declaration-for-claiming-tax-deductions-t-d-59/>
- **Registrar of Companies & Companies Law Cap. 113:** <https://www.companies.gov.cy/en/knowledgebase/legislation/the-companies-law> *(HE32 annual return, §391 levy abolition 2024, §152A review threshold €300k/€500k via Law 2(I)/2026 eff. 6 Feb 2026)*
- **Social Insurance Services & Employer Guide:** <https://www.mlsi.gov.cy/mlsi/sid/sidv2.nsf/All/551C82BEE69E2FC9C2257A170034B0EC/%24file/Employer%27s%20Guide.pdf> · [Business in Cyprus — SI Registration](https://www.businessincyprus.gov.cy/social-insurance-registration-and-contributions/)
- **ERGANI Hiring / Termination & 2026 Minimum Wage:** [ERGANI](https://www.gov.cy/service/pliroforiako-systima-ergani/) · [Personnel Hiring](https://www.gov.cy/en/service/personnel-hiring/) · [Personnel Terminations](https://www.gov.cy/en/service/personnel-terminations/) · [Labour Inspectorate — Minimum Wage](https://www.gov.cy/mlsi-li/en/minimum-wage/)
- **B2G E-Invoicing (Law 89(I)/2019 / EN 16931 / Peppol):** [EU Digital Public Administration Factsheet — Cyprus](https://www.gov.cy/media/sites/14/2024/03/DPA_Factsheets_2022_Cyprus_vFinal_0.pdf#page=24)
- **Central Bank of Cyprus (IBAN Standard):** <https://www.centralbank.cy/>
- **Primary 2024–2026 Enacting Statutes (Official Gazette):** Law 151(I)/2024 (Pillar Two), Law 239(I)/2025 (Stamp Duty repeal, eff. 1 Jan 2026), Laws **242(I)/2025 & 243(I)/2025** (Assessment & Collection / 6-yr retention from submission / €120k self-employed threshold), Law 244(I)/2025 (Income Tax Law — 2026 Reform, eff. 1 Jan 2026), Law 245(I)/2025 (SDC Law — 2026 Reform, eff. 1 Jan 2026; 1 Jan 2031 fund-redemption s.4(f)), Law 2(I)/2026 (Companies Law s. 152A review threshold €300k, eff. 6 Feb 2026), **Art. 8(21B)** (gazetted 6 Mar 2026), Law 38(I)/2026 (DAC8 / CARF transposition).
- **Authoritative Secondary Cross-Checks (PwC CY, KPMG CY, Grant Thornton CY, Legal 500, EY, Taxathand / Deloitte, Harneys, ZenoLegal):** Cross-verified on 20 December 2026 for Gazette No. 5070 (31 Dec 2025) enacting details, Circular 1/2026 LTJ list, and ICPAC Technical Circular 2/2026.

*Disclaimer: This dossier synthesises enacted Republic of Cyprus legislation and authority guidance reviewed on 20 December 2026. Verify active transitional decrees (e.g., temporary 0% basic foodstuff decrees, legacy pre-2026 DDD profit tracking, and exact 2026 TD1/TD4 administrative extensions) before filing live returns.*

---

## Independent Grok 4.7 Review Verification (2026-12-20)

All findings from the independent Grok 4.7 adversarial review were verified and incorporated into this dossier:
- **Expat regimes:** corrected **Article 8(23A)** non-residence lookback to **15 consecutive tax years** (10-yr test survives only for starts 1 Jan 2022–29 Jun 2023); clarified **Article 8(21A)** starts in the tax year *after* commencement and cannot combine with 8(23A) or 8(21B); added **Article 8(21B)** (gazetted 6 Mar 2026: 25% cap €25k, income >€30k, 7 yrs abroad, 7 yrs duration).
- **SDC & DDD exact clocks (Law 245(I)/2025):** replaced "through ~2031" with exact statutory clocks — pre-2026 profit dividends stay **17% SDC** if received on/before **31 Dec 2031**; **DDD** abolished post-2025 but still deems **70% of 2024 profits** on 31 Dec 2026 (SDC due 31 Jan 2027) and **2025 profits** on 31 Dec 2027 (SDC due 31 Jan 2028); added **disguised dividends (10% SDC)**, widened dividend definition, **1 Jan 2031 fund-redemption s.4(f)**, and **Art. 3D €250k/5-yr deemed-domiciled SDC replacement** (not a non-dom extension).
- **CIT, TP & compliance (Laws 242(I)/2025 & 243(I)/2025):** raised self-employed audited/reviewed accounts threshold from TY 2026 to **>€120,000** (review allowed €120k–€200k if gross assets ≤€500k for 2 yrs); clarified ex-gratia **entire payment is non-deductible** for employer (excess >€200k taxed 20%; Art. 20ΣΤ debate noted); added TP local file thresholds (**€2.5M / €5M goods / €10M financing**), **"significantly lower" foreign tax threshold 7.5%**, **R&D 120%** through 2030 & **€30,000** entertainment cap, **9% BIK** on indirect shareholders, **6-yr retention/assessment from return submission**, and defensive WHT details (**≥50% association**, treaty overrides, 10%/5% Cyprus-use royalty, Turks & Caicos 2027 blacklist).
- **VAT, PIT & payroll:** added primary-residence 5% VAT **130 m² / €350k** inside **190 m² / €475k** cliff; moved books/press to **3%** only (not 5%); split monthly PAYE/SI payment (end of following month) from annual **TD7** return (**31 March** following year); clarified SI ceiling is **per pay period** (€5,742/mo = €68,904/yr, €1,325/wk) vs **€180k cumulative** GeSY; noted **GeSY 2.65% on gross rent**; added **foreign pension 5% >€5,000**, **widow(er) pension 20% >€22,000**, and mandatory **TD1 filing for residents aged 25–71** from TY 2026.
