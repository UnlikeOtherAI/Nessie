# Denmark (DK) — 2026 Commercial & Personal Financial and Tax Legislation Dossier

> **Prepared for:** Nessie CFO & Finance (`DkCountryFinanceHandler`)
> **Verification date:** 2026-12-20
> **Effective tax year:** 2026 (including the 2026 Danish Personal Tax Reform effective 1 January 2026)
> **Scope:** Denmark proper (territorial exclusions for the Faroe Islands and Greenland noted explicitly).
> **Existing Nessie platform skills:** [`docs/platform-skills/finance-accounting-dk/SKILL.md`](../../platform-skills/finance-accounting-dk/SKILL.md) · [`docs/platform-skills/finance-accounting-dk/employment.md`](../../platform-skills/finance-accounting-dk/employment.md)

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Attribute | Value |
| --- | --- |
| **ISO 3166-1 alpha-2 / alpha-3 / numeric** | `DK` / `DNK` / `208` |
| **EU / EEA / Eurozone** | EU Member State & EEA; **not** in the Eurozone (ERM II peg: EUR/DKK central rate `7.46038`, ±2.25% band) |
| **Statutory Currency** | Danish krone — `DKK` (ISO 4217 numeric `208`, symbol `kr.`, 2 minor units: `øre`) |
| **Calendar / Fiscal Year** | Personal income year: strict calendar year (1 Jan – 31 Dec). Companies (*ApS*, *A/S*) may elect any 12-month financial year ending on a month-end (default 1 Jan – 31 Dec; first year may be up to 18 months). |
| **Primary Tax Authority** | **Skattestyrelsen** (Danish Tax Agency, part of *Skatteforvaltningen* / Ministry of Taxation `skm.dk`) — [skat.dk](https://skat.dk) · **TastSelv Erhverv** / **TastSelv Borger** |
| **Corporate & Bookkeeping Authority** | **Erhvervsstyrelsen** (Danish Business Authority) — [erhvervsstyrelsen.dk](https://erhvervsstyrelsen.dk) |
| **Central Business Portal** | **Virk** — [virk.dk](https://virk.dk) (registration of CVR, VAT/*moms*, employer/*eIndkomst*, *Samlet Betaling*) |
| **Property Assessment / Tax Portal** | **Vurderingsportalen** — [vurderingsportalen.dk](https://vurderingsportalen.dk) |
| **Statistics / Intrastat Authority** | **Danmarks Statistik** — [dst.dk](https://www.dst.dk) |
| **Central Bank / Official FX Feed** | **Danmarks Nationalbank** — daily XML feed [`https://www.nationalbanken.dk/api/currencyratesxml`](https://www.nationalbanken.dk/api/currencyratesxml) |
| **Official Legislation Registry** | **Retsinformation** — [retsinformation.dk](https://www.retsinformation.dk) |

### 1.1 Statutory Identifier Formats & Validation Regexes

| Identifier | Usage | Format & Validation Regex | Checksum / Implementation Notes |
| --- | --- | --- | --- |
| **CVR-nummer** | Central Business Register ID (legal entities, sole traders) | `^\d{8}$` (display often `12 34 56 78`) | **Modulus 11** check with weights `[2, 7, 6, 5, 4, 3, 2, 1]`; sum `mod 11 === 0`. Must not start with `0`. |
| **SE-nummer** | Tax/VAT/payroll sub-registration unit number (linked to CVR) | `^\d{8}$` | Same 8-digit shape as CVR; issued for separate VAT/employer units or non-CVR foreign registrations. Do **not** assume CVR === SE for group/branch accounts. |
| **EU VAT ID (*Momsnummer*)** | Cross-border EU B2B VAT identification (VIES) | `^DK\d{8}$` (or with optional whitespace stripped before validation) | Prefix `DK` + 8-digit CVR/SE number. Validate via EU VIES when claiming Box B zero-rating. |
| **CPR-nummer** | Personal civil registration & tax ID (*personnummer*) | `^\d{6}-?\d{4}$` (`DDMMYY-XXXX`, normalized `^\d{10}$`) | First 6 digits encode birth date (plus century rule from digit 7). **Important:** Since 2007 Denmark issues CPR numbers that **do not all pass modulus-11** due to pool exhaustion. Validate date/structure and century range; treat mod-11 only as a legacy heuristic, **never** as a hard rejection. |
| **E-Invoicing Endpoint (GLNs / NemHandel)** | NemHandel / Peppol routing ID | GLN: `^\d{13}$` (scheme `0088`); DK:CVR: `^0184:\d{8}$` (Peppol ICD `0184`) | Supported in both OIOUBL 2.1 and Peppol BIS 3.0. |

### 1.2 Territorial VAT Exclusions

The **Kingdom of Denmark** includes two self-governing territories **outside** the EU and **outside** the Danish *moms* (VAT) territory:
- **Faroe Islands (*Færøerne*, ISO `FO`)**: Outside EU VAT territory; supplies of goods are treated as **exports** (VAT-free, Box C / customs export documentation), not intra-EU Box B supplies.
- **Greenland (*Grønland*, ISO `GL`)**: Outside EU VAT territory; supplies of goods are treated as **exports** (VAT-free, Box C / customs export documentation), not intra-EU Box B supplies.

Both territories maintain separate tax and customs legislation and must be excluded from EU VAT/VIES/Intrastat/Box B logic.

---

## 2. Commercial & Corporate Taxes (2026)

### 2.1 Corporate Income Tax (*Selskabsskat* — SEL)

| Parameter | 2026 Rule / Rate | Notes & Statutory Basis |
| --- | --- | --- |
| **Headline CIT Rate** | **22%** flat | Applies to resident companies (*ApS*, *A/S*, cooperative/other corporate entities) and Danish PEs of foreign companies (*Selskabsskatteloven*, SEL § 17). No regional/municipal corporate surtax. |
| **Taxable Base** | Worldwide income excluding foreign PEs and foreign real estate (territoriality principle) | Unless international joint taxation is elected (10-year binding lock-in). |
| **Joint Taxation (*Sambeskatning*)** | **Mandatory national joint taxation** | All Danish-resident group companies, Danish PEs, and Danish real estate owned by foreign group entities are **automatically** jointly taxed under a designated *administrationsselskab* (SEL § 31). Optional international joint taxation available for 10 years (SEL § 31 A). |
| **Loss Carryforward (*Underskudsbegrænsning*, SEL § 12(2))** | **Indefinite carryforward**, capped at **DKK 21,830,700** full offset + **60%** of excess taxable income | Annual indexed threshold: `DKK 20,829,000` (2025) → **`DKK 21,830,700` (2026)** (rising to ~`DKK 22,466,700` in 2027). *(Historical baseline ~DKK 9.45M in 2023–2024 was superseded by the indexed ~DKK 20.8M+ base.)* Limit applies at the *sambeskatning* group level. No loss carryback. |
| **R&D Super-Deduction (*FoU-fradrag*, LL § 8 B(4))** | **114%** in 2026 (up to **DKK 1,088.8M** cap); **110%** only above cap | **Staged ramp-up (enacted):** **114%** (2026) → **116%** (2027) → **120%** (2028+) on qualifying R&D costs up to the statutory cap (**DKK 1,088.8M** in 2026); **110%** applies only to qualifying R&D expenditure **above** the cap. Full 100% immediate expensing or depreciation option remains. |
| **R&D Cash Tax Credit (*Skattekreditordningen*, LL § 8 X)** | **22% cash refund** of R&D tax losses up to **DKK 25,000,000** base (**max DKK 5,500,000 cash payout/year**) | Calculated at *sambeskatning* group level. **Enacted for 2027:** cap rises to **DKK 35,000,000** (**max DKK 7,700,000** cash payout/year). Claimed with the corporate return in TastSelv Erhverv. |
| **Participation Exemption (Dividends & Capital Gains)** | **0% tax** on: (1) **Subsidiary shares** (≥ 10% ownership, *datterselskabsaktier*), (2) **Group shares** (*koncernselskabsaktier*, >50% votes), and (3) **Tax-exempt portfolio shares** (*skattefrie porteføljeaktier*, **unlisted < 10%**) | **Major change from 1 January 2025 (continues in 2026):** The former 70% taxable inclusion (15.4% effective CIT) on dividends from **unlisted <10% portfolio shares** was **abolished** as part of the Entrepreneurship Package (*Iværksætterpakken*). Both dividends and capital gains on unlisted <10% shares are now **100% tax-exempt** for corporate recipients (beneficial owner & anti-abuse rules apply). Listed <10% portfolio shares remain taxable at 22% (mark-to-market). |
| **Interest Limitation Rules** | Three cumulative caps | (1) Thin capitalization (4:1 debt-to-equity, threshold DKK 10M controlled debt), (2) Asset/EBIT-free ceiling (2.5%–2.7% net asset cap, DKK 21.3M de minimis), (3) **EBITDA rule** (30% of tax EBITDA, **DKK 22,313,400** / EUR 3M safe harbour, **SEL § 11 C**). |
| **Pillar Two (*Minimumsbeskatningsloven*)** | **15% global minimum effective tax rate** (groups ≥ EUR 750M consolidated revenue) | Implements EU Directive 2022/2523. **QDMTT** & **IIR** apply to FYs beginning on/after 31 Dec 2023; **UTPR** applies to FYs beginning on/after 31 Dec 2024. **Key 2026 milestone:** First **GIR (*GloBE Information Return* / standardskema)** for FY 2024 calendar-year groups due **30 June 2026** (18-month transitional rule; **15 months** for subsequent years). Top-up tax payment due **2 months after GIR deadline** (Minimumsbeskatningsloven § 69). |
| **Advance CIT (*Acontoskat*)** | Mandatory ordinary instalments in 2 equal parts + voluntary top-ups | **20 March 2026:** 1st ordinary rate + 1st voluntary window (earns state rebate/allowance).<br>**20 November 2026:** 2nd ordinary rate + 2nd voluntary window (minor surcharge).<br>**1 February 2027:** 3rd/final voluntary window for FY 2026 (higher surcharge, no interest rebate on overpayment).<br>*Workflow note:* Voluntary *acontoskat* **must** be reported in TastSelv Erhverv **before** transferring funds via *Skattekontoen*, or payment is rejected/refunded. |
| **CIT Return Filing Deadline** | **6 months after financial year-end** | For calendar-year companies (FYE 31 Dec 2026): **30 June 2027**. Filed electronically in **TastSelv Erhverv** (*oplysningsskema for selskaber*). Residual tax (*restskat*) carries a **non-deductible** surcharge and is generally due in **November** following the tax year. |

### 2.2 Value Added Tax (*Moms* — ML) & Payroll Tax (*Lønsumsafgift*)

#### Moms (VAT)
| Parameter | 2026 Rule / Rate | Notes |
| --- | --- | --- |
| **Standard Rate** | **25%** single flat rate | **No reduced VAT rates** exist in Denmark (food, books, hotels, passenger transport exemptions aside, all taxable supplies are 25%). |
| **Zero-Rated (0% with input deduction)** | Newspapers (printed & qualifying electronic news media), exports outside EU (incl. Faroe Islands & Greenland), intra-EU B2B supplies (Box B), qualifying international transport/vessels/aircraft | Must retain valid transport/customs evidence and VIES-validated customer VAT ID. |
| **VAT-Exempt (No input deduction)** | Healthcare, financial & insurance services, education, passenger transport, cultural/sports services, residential rental, gambling, charity | Most VAT-exempt private businesses pay ***lønsumsafgift*** instead (see below). |
| **Domestic Registration Threshold** | **DKK 50,000** taxable turnover in a **calendar year** (**ML § 71e**) | Mandatory registration via Virk.dk once exceeded or expected to be exceeded within the **calendar year** (not a rolling 12-month window). Higher **DKK 350,000** threshold for artists' own works. Voluntary registration allowed below threshold. |
| **EU SME VAT Scheme (*Momsfri Små*)** | **EUR 100,000** (**DKK 744,750**) total EU-wide annual turnover | Effective since 1 Jan 2025. Danish-established SMEs below both the EU cap (current & prior calendar year) and destination Member State's domestic threshold can sell VAT-free cross-border without registering locally. Pre-approval & **quarterly reporting** (last day of following month; nil returns required) via TastSelv Erhverv. Exceeding DKK 744,750 requires a final report within **15 working days**. No input VAT deduction on exempt sales. |
| **Settlement Frequency & Deadlines** | • **Monthly:** > DKK 50M taxable turnover (due **25th** of following month; **June monthly return due 17 August**)<br>• **Quarterly:** DKK 5M–50M (and **all new registrants**; **Q2/Q3 due 3rd** of second month after quarter-end)<br>• **Half-yearly:** < DKK 5M (must file & pay on time) | For **Q4 2026** and **H2 2026**, the statutory filing and payment deadline is **1 March 2027**. Nil returns (*nulindberetning*) are mandatory for ordinary registrants. |
| **VAT Return Boxes (A / B / C)** | **Box A:** EU acquisitions (split **goods** / **services**)<br>**Box B:** EU sales (split **reportable goods**, **other B goods**, **reportable services**)<br>**Box C:** Other VAT-free sales (exports, zero-rated) | Cross-check Box B reportable goods & services against ***EU-salg uden moms***. |
| **EU Sales List (*EU-salg uden moms*)** | Customer-level VAT-ID reporting | Normally **monthly by the 25th** (quarterly if authorized). Filed **only** for periods with reportable supplies (unlike VAT return, no nil filing required). |
| **Intrastat (2026 Thresholds)** | • **Arrivals (Indførsel):** **DKK 42,000,000 / year**<br>• **Dispatches (Udførsel):** **DKK 11,800,000 / year** | Set by *Danmarks Statistik* based on Box A / Box B goods trade. Triggered for full 2026 if exceeded in 2025, or from the month exceeded in 2026. |
| **FX Conversion Basis** | **Danmarks Nationalbank** official daily rate (or **ECB** rate) | Books may be kept in DKK, EUR, or another relevant currency (*Bogføringsloven*), provided DKK amounts can be reconstructed. Retain original currency, amount, transaction date, FX rate, DKK equivalent, and rounding difference. |
| **Error Corrections** | Correct against the **original VAT period** in TastSelv Erhverv | Periods **≥ 3 years old** require a formal reopening request (*genoptagelse*). |

#### Lønsumsafgift (Payroll Tax on VAT-Exempt Sectors)
Businesses whose primary activities are VAT-exempt generally pay ***lønsumsafgift*** once the taxable base exceeds **DKK 80,000** over a 12-month period:

| Method | Covered Sectors | Tax Base | 2026 Rate |
| --- | --- | --- | --- |
| **Method 1** | Organizations, unions, associations, foundations, lotteries/gambling, certain public housing/janitorial activities | Total payroll (*lønsum*) | **6.37%** |
| **Method 2** | **Financial sector** (banks, insurance, pensions, mortgage credit, financing) | Total payroll (*lønsum*) | **15.3%** |
| **Method 3** | Newspaper publishers & importers | Revenue from newspaper sales | **3.54%** |
| **Method 4** | Other VAT-exempt sectors (**healthcare**, doctors, dentists, psychologists, physiotherapists, private **education**, **passenger transport**/taxis, culture, sports, undertakers) | Payroll **plus** taxable business profit (**minus** tax loss) | **4.12%** |

### 2.3 Withholding Taxes (WHT) & EU Directives

| Payment Type | Statutory Domestic Rate | Key Exemptions & EU Directive Relief |
| --- | --- | --- |
| **Dividends** | **27%** standard withholding (individuals & initial withholding); **22%** effective statutory tax for foreign companies holding non-exempt portfolio shares (excess 5% refunded or reduced via treaty) | **0% WHT** for: (1) EU/treaty **subsidiary shares** (≥10%) and **group shares** (>50% votes) meeting beneficial ownership & anti-abuse tests (**EU Parent-Subsidiary Directive** / DTT); (2) **Tax-exempt unlisted portfolio shares (<10%)** since 1 Jan 2025 (EU/EEA/DTT + information exchange + beneficial owner). Refunds claimed electronically on skat.dk. |
| **Royalties** | **22%** | **0% WHT** under **EU Interest & Royalty Directive** or applicable DTT (requires pre-authorization / **Form 06.015** where applicable, and beneficial owner compliance). |
| **Interest (Third-party)** | **0%** | Denmark levies **no WHT** on ordinary cross-border interest paid to unrelated lenders. |
| **Interest (Controlled Debt)** | **22%** | Applies to outbound interest paid to foreign **group-affiliated / controlled** creditors (SEL § 2(1)(d)). Exempt under **EU Interest & Royalty Directive**, qualifying DTT, or where foreign creditor is taxed under foreign CFC/sufficient-tax rules (beneficial owner tests strictly enforced by Danish courts & Skattestyrelsen). |

### 2.4 Local & Transaction Taxes

| Tax | 2026 Rate / Fee | Calculation & Notes |
| --- | --- | --- |
| **Registration Duty — Property Deed (*Tinglysningsafgift, skøde*)** | **DKK 1,850** fixed + **0.6%** variable | Calculate the **percentage duty** on purchase price / consideration, round **the percentage duty up** to the nearest DKK 100 (not the base), then add the fixed fee. |
| **Registration Duty — Mortgage (*Tinglysningsafgift, pantebrev*)** | **DKK 1,825** fixed + **1.25%** variable | **Rate cut effective 1 January 2026:** Variable mortgage registration duty reduced from **1.45%** (2025) to **1.25%** (2026). Fixed fee is **DKK 1,825** (distinct from DKK 1,850 for deeds). Round the **percentage duty** up to the nearest DKK 100 (not the base), then add the fixed fee. Existing registered mortgage stamp (*afgiftsgrundlag*) may be reused on refinancing. |
| **Registration Duty — Chattel / IP (*Løsøre / rettigheder*)** | **DKK 1,850** fixed + **1.5%** variable | Chattel/IP mortgages remain **DKK 1,850 + 1.5%** (percentage duty rounded up to nearest DKK 100, then add fixed fee). |
| **Property Value Tax (*Ejendomsværdiskat*, 2024+ system)** | **0.51%** up to **DKK 9,007,000** base; **1.4%** above | Taxable base = **80%** of official public valuation (20% statutory caution discount). Progression threshold **DKK 9,007,000** in 2026 (exact **DKK 11,258,750** valuation before 20% discount). Paid via personal tax return. |
| **Land Tax (*Grundskyld*, 2024+ system)** | Municipal *promille* rate (varies by municipality) | Levied on **80%** of official land valuation (20% caution discount). Rates were substantially lowered under the 2024 reform to offset updated valuations; collected via tax card (*forskudsopgørelse*) for individuals since 2024. |
| **Permanent Tax Rebate (*Skatterabat*)** | Fixed DKK amount (legacy owners) | Protects homeowners who owned their property prior to **1 January 2024** from paying higher total property tax than under the legacy cap. Follows the owner personally and terminates upon sale. |
| **Commercial Property Service Charge (*Dækningsafgift*)** | Optional municipal charge | Levied only by select municipalities on commercial/office properties (based on updated commercial valuations). |

### 2.5 Statutory Accounting, Audit & Bookkeeping Act (*Årsregnskabsloven* & *Bogføringsloven*)

#### Financial Reporting Classes (*Årsregnskabsloven*, EU Directive 2023/2775 thresholds)
A company moves between classes when it exceeds/falls below **at least 2 of 3 criteria** for **two consecutive financial years**:

| Class | Balance Sheet Total | Net Revenue | Avg. FTEs | Annual Report Filing Deadline (*Erhvervsstyrelsen*, XBRL) |
| --- | --- | --- | --- | --- |
| **Class A** | Sole traders, I/S (voluntary) | — | — | Not publicly filed |
| **Micro B** *(sub-class of B)* | ≤ **DKK 3.5M** | ≤ **DKK 7M** | ≤ **10** | **6 months** after FYE (30 June for calendar FY) |
| **Class B** (Small) | ≤ **DKK 55M** | ≤ **DKK 111M** | ≤ **50** | **6 months** after FYE |
| **Class C — Medium** | ≤ **DKK 195M** | ≤ **DKK 391M** | ≤ **250** | **6 months** after FYE |
| **Class C — Large** | > DKK 195M | > DKK 391M | > 250 | **6 months** after FYE |
| **Class D** | Listed companies & state-owned *A/S* (any size) | — | — | **4 months** after FYE (30 April for calendar FY) |

#### Audit Exemption Thresholds (*Revisionspligt*, ÅRL § 135)
Small Class B companies may opt out of statutory audit if they do **not** exceed **2 of 3** limits for two consecutive years:
- **Net revenue:** ≤ **DKK 8,000,000**
- **Balance sheet total:** ≤ **DKK 4,000,000**
- **Average FTEs:** ≤ **12**
- **Hard balance-sheet cap:** Mandatory audit (or extended review) applies regardless of revenue/FTEs if balance sheet total > **DKK 50,000,000** for two consecutive years.
- **High-risk industries** (e.g., restaurants, cleaning, transport, etc.): Require auditor declaration/assistance once net revenue > **DKK 5,000,000**.

#### New Danish Bookkeeping Act (*Bogføringsloven*, LBK 700/2022) — Mandatory Digital Bookkeeping
| Entity Group | Effective Date | Key Requirements |
| --- | --- | --- |
| Class B/C/D annual-report filers using a **registered standard system** | FYs starting on/after **1 July 2024** | Transactions & vouchers (*bilag*) recorded digitally; backup in cloud/server; **SAF-T DK** import/export capability; OIOUBL & Peppol BIS 3.0 capability; standardized public chart of accounts mapping (*offentlig standardkontoplan*). |
| Class B/C/D filers using a **custom / non-registered system** | FYs starting on/after **1 January 2025** | Same functional obligations (must independently ensure compliance with technical requirements). |
| **Non-annual-report businesses** (sole traders, I/S, certain associations) with net turnover **> DKK 300,000** in **2 consecutive income years** | **1 January 2026** | Checked against 2024 + 2025 turnover for 2026 compliance. |
| **Record Retention** | **5 years** from end of financial year | **10 years** for real estate acquisition/conversion records (VAT adjustment obligation). |

### 2.6 E-Invoicing & Digital Audit Standards

| Standard / Infrastructure | 2026 Status & Details |
| --- | --- |
| **B2G E-Invoicing** | **Strictly mandatory** (since 2005) via **NemHandel** infrastructure. Public authorities accept **OIOUBL 2.1** and **Peppol BIS 3.0**. |
| **B2B E-Invoicing** | No universal B2B clearance mandate in 2026, **but** registered digital bookkeeping systems **must** support sending/receiving **both OIOUBL and Peppol BIS 3.0**. |
| **2026–2029 Strategic Transition** | *Erhvervsstyrelsen* **cancelled OIOUBL 3.0** and is consolidating on **NemHandel BIS 4** (EN 16931 / Peppol-aligned), targeting retirement of legacy OIOUBL 2.1 by **mid-2029**. |
| **Automatic NemHandel Enrollment** | Starting **1 March 2027**, businesses on registered digital bookkeeping systems will be **automatically enrolled** in the NemHandel registry (with opt-out), nudging B2B invoicing toward default e-invoicing ahead of EU ViDA. |
| **SAF-T DK (XML)** | Registered digital bookkeeping systems must generate and import **SAF-T Financial DK** XML files for tax authority audit requests and accountant transfers (see `erhvervsstyrelsen.dk` technical specifications). |

---

## 3. Personal Taxes (2026 — Post-Reform)

> **Major 2026 Reform:** Effective **1 January 2026**, Denmark overhauled its progressive personal income tax brackets (*Skattereformen 2026*), splitting the old single 15% *topskat* into **7.5% *mellemskat***, **7.5% *topskat***, and a new **5.0% *toptopskat***, lowering the main *skrå skatteloft* from 52.07% to **44.57%** (before *topskat*/*toptopskat*).

### 3.1 Tax Residency
- **Full tax liability (*fuld skattepligt*, KSL § 1):**
  - Having a permanent home (*bopæl*) at one's disposal in Denmark **and** taking up residence; **or**
  - Physical presence in Denmark for **≥ 6 consecutive months** (short holidays/business trips abroad do not break continuity).
- Taxed on worldwide income unless exempt under a DTT or the expat regime (§§ 48 E–F).

### 3.2 Personal Income Tax (PIT) — 2026 Reform Rates, Brackets & Allowances

#### Order of Computation
1. **Employee ATP** deducted from gross salary (DKK 99/mo = DKK 1,188/yr full-time).
2. **AM-bidrag (8%)** withheld FIRST on gross earned income less employee ATP. *(2026 rule change: 8% AM-bidrag applies only from the calendar year the individual turns **18**.)*
3. **Personal income after AM-bidrag** (*personlig indkomst efter AM-bidrag*) feeds state brackets (*bundskat*, *mellemskat*, *topskat*, *toptopskat*).
4. ***Personfradrag*** reduces **bundskat**, **kommuneskat**, and **kirkeskat** bases.
5. ***Ligningsmæssige fradrag*** (*beskæftigelsesfradrag*, *jobfradrag*, commuting/*befordringsfradrag*, mortgage interest, etc.) reduce **kommuneskat** and **kirkeskat** ONLY — **not** *bundskat* or the upper state brackets.

#### 2026 Statutory Tax Rates & Brackets

| Component | 2026 Rate | 2026 Threshold / Base (after AM-bidrag) | Notes |
| --- | --- | --- | --- |
| **AM-bidrag** *(Labour Market Contribution)* | **8.00%** | From DKK 0 (gross salary less employee ATP) | Applies from calendar year turning **18** (new 2026 rule). |
| **Personfradrag** *(Personal Allowance)* | — | **DKK 54,100** | Applies to both adults and minors under 18. |
| **Bundskat** *(State Bottom Tax)* | **12.01%** | Personal income (+ positive net capital income) above **DKK 54,100** | Uncapped by *ligningsmæssige fradrag*. |
| **Kommuneskat** *(Municipal Tax)* | **25.049%** weighted avg *(rounded **25.05%**)* | Taxable income (*skattepligtig indkomst*) above **DKK 54,100** | Ranges by municipality (2026 lowest: **Copenhagen `23.39%`**). |
| **Kirkeskat** *(Optional Church Tax)* | **0.867%** avg *(for members; `0.639%` across all taxpayers)* | Same base as *kommuneskat* | Members of *Folkekirken* only (~75% of taxpayers). Copenhagen 2026: **0.80%**. **Excluded** from *skatteloft*. |
| **NEW: Mellemskat** *(Middle Tax)* | **7.50%** | Personal income **+ positive net capital income > DKK 55,000 (single) / DKK 110,000 (spouses)** above **DKK 641,200** | Replaces lower half of old 15% *topskat*. Subject to 44.57% *skrå skatteloft*. |
| **NEW: Topskat** *(Top Tax)* | **7.50%** | Personal income above **DKK 777,900** | Combined mellemskat + topskat = **15.0%**. |
| **NEW: Toptopskat** *(Top-Top Tax)* | **5.00%** | Personal income above **DKK 2,592,700** | Extra 5% surtax; combined top tier = **20.0%**. |

#### 2026 Tax Ceilings (*Det skrå skatteloft*, excl. 8% AM-bidrag & *kirkeskat*)
| Income Band | Max Combined Marginal Rate (excl. AM & Church Tax) | Max Marginal Rate (incl. 8% AM-bidrag, excl. Church Tax) |
| --- | --- | --- |
| Up to *mellemskat* incl. (≤ DKK 777,900 after AM) | **44.57%** *(bund + kommune + mellemskat)* | **49.00%** (`8% + 92% × 44.57%`) |
| *Topskat* band (DKK 777,901 – 2,592,700 after AM) | **52.07%** *(44.57% + 7.5%)* | **55.90%** (`8% + 92% × 52.07%`) |
| *Toptopskat* band (> DKK 2,592,700 after AM) | **57.07%** *(52.07% + 5.0%)* | **60.50%** (`8% + 92% × 57.07%`) |

#### 2026 Key Earned-Income Allowances (*Ligningsmæssige fradrag*)
| Allowance | 2026 Rate | Floor / Income Range | 2026 Max Cap |
| --- | --- | --- | --- |
| **Beskæftigelsesfradrag** *(Employment Allowance)* | **12.75%** of AM-liable earned income | From DKK 0; cap hit at **DKK 496,471** | **DKK 63,300** |
| **Jobfradrag** *(Job Allowance)* | **4.50%** of AM-liable earned income above floor | Above **DKK 235,200**; cap hit at **DKK 304,089** | **DKK 3,100** |

#### Personal Tax Filing & Payment Deadlines (in 2026 for 2025 Income Year; same cycle for 2026)
- ***Årsopgørelse* (pre-populated annual return):** Released mid/late March (23 March 2026 for 2025 income year).
- **Simple return amendment deadline:** **1 May** *(extraordinarily extended to **20 May** in 2026 for the 2025 return)*.
- **Extended return (*Oplysningsskema* — self-employed, foreign income, rentals):** **1 July**.
- **Final day to pay residual tax (*restskat*) without higher fixed surcharge:** **1 July**.

### 3.3 Self-Employed (*Enkeltmandsvirksomhed*) & VSO
- **Default:** Net business profit taxed directly as personal income (8% AM-bidrag + progressive PIT).
- ***Virksomhedsskatteordningen* (VSO — Business Tax Scheme):**
  - Allows sole traders to **retain profits** in the business at a provisional flat tax of **22%** (matching CIT).
  - Full deductibility of business interest expenses against personal income.
  - **2026 *kapitalafkastsats* (return-on-equity rate):** **2.0%** (profit equal to 2% of business equity may be shifted to *kapitalindkomst*).
  - **2026 *rentekorrektionssats* (interest correction rate):** **5.0%**.
  - **2026 Reform caution:** Drawing accumulated VSO reserves above the new **DKK 2,592,700** *toptopskat* threshold triggers the extra 5% surtax (on top of provisional 22% credit).

### 3.4 Employment, Social Security & Payroll (*eIndkomst* & *Samlet Betaling*)

Denmark funds social security primarily through **income taxation** rather than high payroll taxes, making employer on-costs among the lowest in the EU.

| Contribution | 2026 Employee Share | 2026 Employer Share | Collection & Notes |
| --- | --- | --- | --- |
| **ATP Livslang Pension** *(A-sats tiers)* | **≥117 h:** DKK 99.00 · **78–116 h:** DKK 66.00 · **39–77 h:** DKK 33.00 · **<39 h:** DKK 0 *(hourly: DKK 0.71/h)* | **≥117 h:** DKK 198.00 · **78–116 h:** DKK 132.00 · **39–77 h:** DKK 66.00 · **<39 h:** DKK 0 *(hourly: DKK 1.42/h)* | Full-time combined **DKK 297/mo** (**DKK 891/qtr**; DKK 1,188 EE + DKK 2,376 ER / yr). |
| **AUB** *(Employers' Training Fund)* | — | **DKK 705.25 / qtr** *(DKK 2,821/yr)* per FTE **above the 1st employee** | **1st-employee deduction:** **DKK 0** for a 1-employee firm (first FTE is deducted from the headcount base). Billed via *Samlet Betaling*; separate annual *Læreplads-AUB* assessment may apply in June. |
| **Barsel.dk** *(Statutory Parental Leave Fund)* | — | **DKK 550.00 / qtr** *(DKK 2,200/yr)* | Per FTE via *Samlet Betaling* (exempt if covered by an approved collective-agreement maternity fund). |
| **Fib** *(Financing Contribution)* & **LG** *(Employees' Guarantee Fund)* | — | **Fib: DKK 82.00 / qtr** *(DKK 328/yr)*; **LG:** separately split line on *Samlet Betaling* | Track **LG** (*Lønmodtagernes Garantifond*) separately alongside **Fib** under *Samlet Betaling*. |
| **AFU** *(Posted Workers Fund)* | — | **DKK 0** in 2026 | Temporarily zeroed for 2026. |
| **AES** *(Occupational Diseases Insurance)* | — | Industry & risk-code dependent | Billed via *Samlet Betaling*. (Plus mandatory separate workers' comp insurance *arbejdsskadeforsikring*.) |
| **LFM Admin** *(Holiday Fund admin)* | — | **DKK 5.00 / qtr** *(DKK 20/yr)* | Per FTE via *Samlet Betaling*. |
| **FerieKonto Admin** | — | **DKK 4.00 / mo** *(if applicable)* | Applies where employee holiday allowance is deposited with *FerieKonto* (hourly staff / leavers). |
| **Holiday Pay (*Feriepenge*)** | — | **12.5%** accrual *(2.08 days/mo)* | Salaried employees (*funktionærer*) normally receive **paid holiday + 1% *ferietillæg***; hourly employees and leavers receive **12.5% *feriepenge*** via *FerieKonto* or approved scheme. |
| **Employer Sickness Benefit (*Sygedagpenge*)** | — | First **30 calendar days** | If no full-salary-during-sickness entitlement and statutory hours/tenure tests are met. |
| **Minimum Wage / Standard Week** | Agreement-based | No statutory national minimum wage | **37-hour week** standard under collective agreements. |
| **Payroll Filing (*eIndkomst*)** | Monthly withholding: **A-skat + AM-bidrag** | Monthly transmission + remittance | Employer registers on Virk.dk; retrieves electronic tax card (*eSkattekort*). Zero-reports required during inactive months. |

### 3.5 Investments, Capital Gains & Crypto

| Asset Class | 2026 Tax Regime & Rates | Thresholds / Key Rules |
| --- | --- | --- |
| **Share Income (*Aktieindkomst* — ordinary depot)** | **27%** up to threshold; **42%** above | **2026 threshold:** **DKK 79,400** (single) / **DKK 158,800** (married living together at year-end) — raised from DKK 67,500 / 135,000 in 2025. Realization basis (dividends + gains on shares). |
| **Share Savings Account (*Aktiesparekonto*, ASK)** | **17%** mark-to-market (*lagerbeskatning*) | **2026 deposit cap:** **DKK 174,200** (up from DKK 166,200 in 2025). (15% for non-residents.) Account may grow above cap through investment returns; no further deposits allowed once balance ≥ cap. |
| **Capital Income (*Kapitalindkomst*)** | Taxed with personal income (up to **42%** ceiling on positive net capital income) | **2026 allowance (*bundfradrag*)** for positive net capital income before upper state brackets: **DKK 55,000** (single) / **DKK 110,000** (married). Covers interest, bonds, most ETFs not on SKAT's positive list, FX gains. |
| **Cryptocurrency (2026 status)** | **Unbacked crypto vs. stablecoins** — existing asymmetrical rules STILL apply in 2026 | **Unbacked crypto** (e.g., BTC/ETH): taxed under *Statsskatteloven* as **personal income** (~37%–55%+) on realization/FIFO, while losses are deductible **only** as *ligningsmæssige fradrag* (~26% tax value — asymmetrical!). Missing cost-basis documentation risks a **DKK 0** cost basis. **Stablecoins** / asset-referenced & e-money tokens that represent a financial claim may be taxed as **financial contracts / *kapitalindkomst*** under *Kursgevinstloven* rather than *Statsskatteloven* (treat separately by token classification). |
| **Crypto *Lagerbeskatning* Proposal** | **NOT enacted for 2026 — postponed to February 2027** | *Skattelovrådet* (Oct 2024) recommended mark-to-market *lagerbeskatning* under *Kursgevinstloven* as *kapitalindkomst* starting 2026. Following criticism and a ministry working group, the government's **October 2026 legislative program** postponed introducing the bill until **February 2027**. |
| **EU DAC8 / OECD CARF Crypto Reporting** | **EFFECTIVE 1 JANUARY 2026** | CASPs/exchanges must collect user identity and transaction data from **1 Jan 2026**. First automated reporting to *Skattestyrelsen* covering FY 2026 is due **31 January 2027**. |

### 3.6 Wealth, Inheritance (*Boafgift*) & Gift Tax (*Gaveafgift*)

| Tax | 2026 Rate / Exemption | Notes |
| --- | --- | --- |
| **Net Wealth Tax** | **None (0%)** | Abolished in Denmark. |
| **Inheritance Tax (*Boafgift*) — Spouse** | **0%** | Wholly exempt. |
| **Inheritance Tax (*Boafgift*) — Immediate Family** *(children, grandchildren, parents, qualifying cohabitants)* | **15%** above **DKK 392,300** per estate | Estate basic allowance (*bundfradrag*) **DKK 392,300** in 2026. |
| **Inheritance Tax (*Boafgift*) — Distant Heirs & Unrelated** | **15% + 25% additional** (*tillægsboafgift*) ≈ **36.25%** effective | **Note:** For deaths on/after **1 January 2027**, **siblings** move to the 15% immediate-family rate (no 25% additional tax). |
| **Gift Tax (*Gaveafgift*) — Spouse** | **0% (unlimited)** | — |
| **Gift Tax (*Gaveafgift*) — Children / Grandchildren / Parents** | **DKK 80,600 / year** tax-free *(15% above)* | Per donor/recipient pair (up from DKK 76,900 in 2025). |
| **Gift Tax (*Gaveafgift*) — Sons/Daughters-in-law (*svigerbørn*)** | **DKK 28,200 / year** tax-free *(15% above)* | While the donor's own child is living (DKK 80,600 if deceased). |

### 3.7 Inbound Expat Tax Scheme (*Forskerordningen*, KSL §§ 48 E–F)

| Parameter | 2026 Rule | Notes |
| --- | --- | --- |
| **Flat Income Tax Rate** | **27%** flat tax + **8% AM-bidrag** = **32.84% effective** | No deductions allowed (no *personfradrag*, *beskæftigelsesfradrag*, or interest deductions). Dividends/capital gains/rental income remain taxed under ordinary rules. |
| **Maximum Duration** | **Up to 7 years (84 months)** | Continuous or split periods within Danish employment. |
| **2026 Minimum Monthly Salary** | **DKK 65,400 / month** *(excl. ATP)* | **Major 2026 reduction:** Lowered from **DKK 78,000/month** (2025) to **DKK 65,400/month** (2026) under *Iværksætterpakken*. Must be met on average over the income year. Approved **researchers** are exempt from the salary floor. |
| **Key Eligibility Gates** | Not fully tax-resident in Denmark during the **prior 10 years**; not employed by a Danish entity in which the employee held significant ownership/control (≥25% shares / >50% votes) in the past 5 years; contracted directly with a Danish employer (incl. Danish PE). |

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 Parameter Table for `DkCountryFinanceHandler`

| Spec Key | Value / Formula | Source / Notes |
| --- | --- | --- |
| `countryCode` | `"DK"` | ISO 3166-1 alpha-2 |
| `currency` | `"DKK"` | Minor unit: `2` decimals (`øre`); ERM II peg noted |
| `excludedTerritories` | `["FO", "GL"]` | Faroe Islands & Greenland — treat goods as exports (Box C), not EU Box B |
| `identifiers.cvr` | `/^\d{8}$/` + mod-11 weights `[2,7,6,5,4,3,2,1]` | Must not start with `0` |
| `identifiers.se` | `/^\d{8}$/` | Separate sub-unit tax/payroll registration ID |
| `identifiers.euVat` | `/^DK\d{8}$/` | VIES validation for Box B |
| `identifiers.cpr` | `/^\d{6}-?\d{4}$/` | Date + century validation; mod-11 is **warn-only** (post-2007 CPR pool) |
| `identifiers.nemhandel` | GLN `/^\d{13}$/` or Peppol `0184:\d{8}` | ICD `0184` = Danish CVR |
| `fx.provider` | `"nationalbanken_xml"` (`https://www.nationalbanken.dk/api/currencyratesxml`) | Fallback: ECB daily reference rate; record source, date, rate, rounding diff |
| `cit.rate` | `0.22` | Flat 22%; mandatory national *sambeskatning* |
| `cit.lossCarryforward2026` | `{ fullAllowanceDkk: 21830700, excessOffsetRate: 0.60 }` | **SEL § 12(2)**, group-level |
| `cit.ebitdaSafeHarbour2026` | `22313400` | **SEL § 11 C** (EUR 3M safe harbour) |
| `cit.rdSuperDeduction2026` | `{ rateWithinCap: 1.14, rateAboveCap: 1.10, baseCapDkk: 1088800000, ramp: { 2026: 1.14, 2027: 1.16, 2028: 1.20 } }` | LL § 8 B(4) (114% in 2026; 110% only above cap) |
| `cit.rdCashCredit2026` | `{ rate: 0.22, maxLossBaseDkk: 25000000, maxRefundDkk: 5500000, enacted2027MaxLossBaseDkk: 35000000, enacted2027MaxRefundDkk: 7700000 }` | LL § 8 X (group-level; 2027 DKK 35M cap enacted) |
| `cit.acontoskatDates` | `["2026-03-20", "2026-11-20", "2027-02-01"]` | 3rd date is voluntary-only; pre-register in TastSelv before payment |
| `cit.filingOffsetMonths` | `6` | FYE + 6 months (`2027-06-30` for calendar FY 2026) |
| `cit.pillarTwo` | `{ revenueThresholdEur: 750000000, minRate: 0.15, firstGirDue: "2026-06-30" }` | *Minimumsbeskatningsloven*; payment = GIR due + 2 months |
| `vat.standardRate` | `0.25` | Single flat rate; **no reduced rate** |
| `vat.zeroRateCategories` | `["NEWSPAPERS", "EXPORT", "INTRA_EU_B2B", "INTL_TRANSPORT"]` | Box B / Box C evidence required |
| `vat.regThresholdDkk` | `{ generalCalendarYear: 50000, artistsOwnWorksCalendarYear: 350000 }` | **ML § 71e** (calendar year, not rolling 12m) |
| `vat.euSmeScheme` | `{ euCapEur: 100000, euCapDkk: 744750, filingFreq: "QUARTERLY" }` | *Momsfri Små* |
| `vat.settlementRules` | `<5M: HALF_YEARLY`, `5M-50M: QUARTERLY`, `>50M: MONTHLY` | New registrants default to `QUARTERLY`; June monthly due **17 Aug**, Q2/Q3 due **3rd**, Q4/H2 2026 due `2027-03-01` |
| `vat.boxes` | `["A_GOODS", "A_SERVICES", "B_GOODS_REPORTABLE", "B_GOODS_OTHER", "B_SERVICES", "C_OTHER"]` | Plus customer-level `eu_salg_uden_moms` (monthly 25th) |
| `vat.intrastat2026` | `{ arrivalsDkk: 42000000, dispatchesDkk: 11800000 }` | *Danmarks Statistik* |
| `loensumsafgift2026` | `{ thresholdDkk: 80000, m1: 0.0637, m2Finance: 0.153, m3News: 0.0354, m4Other: 0.0412 }` | VAT-exempt entities |
| `wht.dividends` | `{ standard: 0.27, corpNonExemptEffective: 0.22, exemptSubsidiaryMinShare: 0.10, unlistedPortfolioExempt: true }` | Beneficial ownership checks required |
| `wht.royalties` | `0.22` | Form 06.015 / IRD / DTT |
| `wht.controlledInterest` | `0.22` | `0.00` for third-party debt |
| `transaction.tinglysningsafgift2026` | `{ deedFixedDkk: 1850, deedRate: 0.006, mortgageFixedDkk: 1825, mortgageRate: 0.0125, chattelIpFixedDkk: 1850, chattelIpRate: 0.015 }` | Round **percentage duty** up to nearest DKK 100, then add fixed fee |
| `pit2026.amBidrag` | `{ rate: 0.08, minAgeCalendarYear: 18 }` | Applied after employee ATP, before all income taxes |
| `pit2026.personfradrag` | `54100` | Applies to *bundskat*, *kommuneskat*, *kirkeskat* |
| `pit2026.bundskat` | `0.1201` | Base: PI after AM + pos net capital income − *personfradrag* |
| `pit2026.kommuneskat` | `{ nationalWeightedAvg: 0.25049, copenhagen: 0.2339 }` | Lookup by municipality code; base deducts *ligningsmæssige fradrag* |
| `pit2026.kirkeskat` | `{ memberAvg: 0.00867, overallAvg: 0.00639, copenhagen: 0.0080, optional: true }` | Excluded from *skatteloft* |
| `pit2026.brackets` | `[{ name: "mellemskat", rate: 0.075, above: 641200, includesPosCapIncomeAbove: { single: 55000, married: 110000 } }, { name: "topskat", rate: 0.075, above: 777900 }, { name: "toptopskat", rate: 0.05, above: 2592700 }]` | Tested against personal income **after AM-bidrag** (+ *mellemskat* capital-income limb) |
| `pit2026.skatteloft` | `{ baseWithMellem: 0.4457, withTop: 0.5207, withTopTop: 0.5707 }` | Excludes AM-bidrag & *kirkeskat* |
| `pit2026.beskaeftigelsesfradrag` | `{ rate: 0.1275, maxDkk: 63300 }` | On AM-liable earned income (cap hit at `496,471`) |
| `pit2026.jobfradrag` | `{ rate: 0.045, floorDkk: 235200, maxDkk: 3100 }` | On AM-liable earned income (cap hit at `304,089`) |
| `pit2026.aktieindkomst` | `{ rateLow: 0.27, rateHigh: 0.42, thresholdSingle: 79400, thresholdMarried: 158800 }` | Ordinary share depot |
| `pit2026.aktiesparekonto` | `{ rate: 0.17, nonResidentRate: 0.15, depositCapDkk: 174200, method: "MARK_TO_MARKET" }` | ASK |
| `pit2026.kapitalindkomst` | `{ positiveAllowanceSingle: 55000, positiveAllowanceMarried: 110000, maxRate: 0.42 }` | Net capital income |
| `pit2026.expat48ef` | `{ taxRate: 0.27, amRate: 0.08, effectiveRate: 0.3284, minMonthlySalaryDkk: 65400, maxMonths: 84 }` | Excludes ATP from salary floor |
| `payroll2026.atpASats` | `{ h117Plus: [99, 198], h78To116: [66, 132], h39To77: [33, 66], under39: [0, 0], hourly: [0.71, 1.42] }` | `[employeeDkk, employerDkk]` per month / hour |
| `payroll2026.samletBetalingQuarterly` | `{ aub: 705.25, aubFirstEmployeeDeduction: true, barselDk: 550.00, fib: 82.00, lg: "SEPARATE_SPLIT_LINE", afu: 0.00, lfmAdmin: 5.00, ferieKontoAdminMonthly: 4.00, aes: "BY_INDUSTRY" }` | Per FTE (AUB deducts 1st FTE) |
| `payroll2026.feriepenge` | `{ rate: 0.125, daysPerMonth: 2.08 }` | Salaried alternative: paid leave + 1% *ferietillæg* |
| `accounting.retentionYears` | `{ standard: 5, realEstate: 10 }` | From financial year-end |
| `export.auditFormat` | `"SAFT_DK_XML"` | Required under *Bogføringsloven* |
| `export.einvoiceFormats` | `["OIOUBL_2_1", "PEPPOL_BIS_3_0"]` | Transitioning to `NEMHANDEL_BIS_4` by mid-2029 |
| `export.annualReportFormat` | `"ERHVERVSSTYRELSEN_XBRL"` | 6 mo (B/C) / 4 mo (D) |
| `crypto.dac8Effective` | `"2026-01-01"` | First CASP reporting due `2027-01-31`; *lagerbeskatning* bill postponed to Feb 2027 |

### 4.2 Complete 2026 Worked Demo Scenario

**Entity & Assumptions:**
- **Company:** Example ApS (single-shareholder Danish *ApS*, Class B micro, VAT-registered, calendar FY 2026, domestic B2B taxable services, not a financial/exempt business).
- **Employee:** 1 full-time salaried shareholder-employee (`≥ 117 hrs/mo`, age ≥ 18, single filer, **not** a member of *Folkekirken*, no extra pension/commuting deductions).
- **Municipal tax:** Primary column uses official 2026 national weighted average **25.049%** (rounded `25.05%`); parallel reference note shows **Copenhagen (`23.39%`)**.
- **AES (*Arbejdsmarkedets Erhvervssikring*) & workers' comp insurance:** Excluded (industry/risk-specific); *FerieKonto* admin DKK 4/mo excluded (salaried employee with paid holiday + 1% *ferietillæg*).

#### Step A — Revenue, Expenses & 25% Moms (VAT)
| Line Item | Ex-Moms (DKK) | Moms 25% (DKK) | Gross Invoiced (DKK) |
| --- | ---: | ---: | ---: |
| Domestic B2B Revenue | `2,000,000.00` | `500,000.00` (*salgsmoms*) | `2,500,000.00` |
| Deductible Non-Payroll Opex (SaaS, office, accounting) | `(392,255.00)` | `(98,063.75)` (*købsmoms*) | `(490,318.75)` |
| **Net Moms Payable to Skattestyrelsen** | — | **`401,936.25`** | — |

#### Step B — Employer Statutory On-Costs (*Samlet Betaling* 2026, 1 FTE)
| Levy | Calculation | Annual (DKK) |
| --- | --- | ---: |
| ATP Livslang Pension (employer 2/3) | `12 × 198.00` | `2,376.00` |
| AUB (*Arbejdsgivernes Uddannelsesbidrag*) | 1st-employee deduction (`DKK 2,821/FTE` waived for FTE #1) | **`0.00`** |
| Barsel.dk | `4 × 550.00` | `2,200.00` |
| Fib (*Finansieringsbidrag*) *(LG tracked separately)* | `4 × 82.00` | `328.00` |
| Lønmodtagernes Feriemidler admin | `4 × 5.00` | `20.00` |
| AFU | `0.00` in 2026 | `0.00` |
| **Total Employer Statutory Levies** | | **`4,924.00`** |

#### Step C — Corporate Income Tax (*Selskabsskat* 22%)
| Line Item | Amount (DKK) |
| --- | ---: |
| Revenue (ex-Moms) | `2,000,000.00` |
| Less: Non-payroll opex (ex-Moms) | `(392,255.00)` |
| Less: Gross salary | `(600,000.00)` |
| Less: Employer statutory levies (*Samlet Betaling*, excl. AES) | `(4,924.00)` |
| **Profit Before Tax (EBT)** | **`1,002,821.00`** |
| **Less: *Selskabsskat* (22%)** | **`(220,620.62)`** |
| **Distributable Profit After Tax (PAT)** | **`782,200.38`** |

#### Step D — Employee Payroll (Gross DKK 600,000/yr = DKK 50,000/mo, 2026 Reform)
| Step | Formula / Basis | Annual (DKK) |
| --- | --- | ---: |
| Gross Salary | `12 × 50,000.00` | `600,000.00` |
| Less: Employee ATP (1/3) | `12 × 99.00` | `(1,188.00)` |
| **AM-bidrag Base** | `600,000.00 − 1,188.00` | **`598,812.00`** |
| **Less: AM-bidrag (8%)** | `598,812.00 × 0.08` | **`(47,904.96)`** |
| **Personal Income after AM-bidrag** | `598,812.00 − 47,904.96` | **`550,907.04`** |
| *Mellemskat* (7.5% > DKK 641,200) | `max(0, 550,907.04 − 641,200)` | `0.00` |
| *Topskat* (7.5% > DKK 777,900) | `max(0, 550,907.04 − 777,900)` | `0.00` |
| *Toptopskat* (5.0% > DKK 2,592,700) | `max(0, 550,907.04 − 2,592,700)` | `0.00` |
| *Bundskat* Base | `550,907.04 − 54,100.00 (personfradrag)` | `496,807.04` |
| **Bundskat (12.01%)** | `496,807.04 × 0.1201` | **`59,666.53`** |
| *Beskæftigelsesfradrag* (12.75%, cap 63,300) | `min(598,812.00 × 0.1275, 63,300)` | `63,300.00` |
| *Jobfradrag* (4.5% > 235,200, cap 3,100) | `min((598,812.00 − 235,200) × 0.045, 3,100)` | `3,100.00` |
| *Kommuneskat* Base (*skattepligtig indkomst*) | `550,907.04 − 54,100.00 − 63,300.00 − 3,100.00` | `430,407.04` |
| **Kommuneskat (25.049% avg)** | `430,407.04 × 0.25049` *(at 25.05%: `107,816.96`)* | **`107,812.66`** |
| **Total A-skat (avg muni, excl. church)** | `59,666.53 + 107,812.66` | **`167,479.19`** |
| **Net Take-Home Salary (avg muni)** | `600,000.00 − 1,188.00 − 47,904.96 − 167,479.19` | **`383,427.85`** |
| *Effective employee deduction rate* | `(1,188.00 + 47,904.96 + 167,479.19) / 600,000.00` | *`36.10%`* |

- **Copenhagen (`23.39%`) comparison:** *Kommuneskat* = **`DKK 100,672.21`**, A-skat = **`DKK 160,338.74`**, Net salary = **`DKK 390,568.30`** (`34.91%` effective deduction).
- **Optional *Kirkeskat* (if *Folkekirken* member):** Avg member (`0.867%`) = **`DKK 3,731.63`**; Copenhagen (`0.80%`) = **`DKK 3,443.26`**.

*(Note: Individual payroll rounding truncates monthly withholdings to whole DKK in TastSelv/*eIndkomst*; final settlement reconciles on the *årsopgørelse*.)*

#### Step E — 100% Dividend Distribution (*Aktieindkomst* 27% / 42%)
| Line Item | Calculation | Amount (DKK) |
| --- | --- | ---: |
| Gross Dividend Distributed | 100% of ApS PAT | `782,200.38` |
| Tier 1 Tax (27%) | `79,400.00 × 0.27` | `(21,438.00)` |
| Tier 2 Tax (42%) | `(782,200.38 − 79,400.00) × 0.42 = 702,800.38 × 0.42` | `(295,176.16)` |
| **Total *Aktieindkomstskat*** | Effective on dividend: **`40.48%`** | **`(316,614.16)`** |
| *WHT withheld at distribution (27%)* | `782,200.38 × 0.27` | *`211,194.10`* |
| *Balance settled on Årsopgørelse* | `316,614.16 − 211,194.10` | *`105,420.06`* |
| **Net Cash Dividend to Shareholder** | `782,200.38 − 316,614.16` | **`465,586.22`** |
| **Combined CIT + Dividend Tax on DKK 1,002,821.00 Profit** | `(220,620.62 + 316,614.16) / 1,002,821.00` | **`537,234.78` (`53.57%`)** |

#### Step F — Total Owner-Founder Cash Summary (Single ApS)
| Metric (excluding Moms pass-through & AES) | Avg Muni (`25.049%`) | Copenhagen (`23.39%`) |
| --- | ---: | ---: |
| Total pre-tax economic value extracted (`600,000 + 4,924 + 1,002,821`) | `1,607,745.00` | `1,607,745.00` |
| Total net cash to founder (`Net Salary + Net Dividend`) | **`849,014.07`** | **`856,154.52`** |
| Total taxes & statutory levies (`CIT + ER levies + ATP + AM + A-skat + Div tax`) | `758,730.93` (`47.19%`) | `751,590.48` (`46.75%`) |

*(Optimization note: If a married couple shares ownership, the 27% bracket doubles to **DKK 158,800**, saving `DKK 11,910.00` (`79,400 × 15%`) in dividend tax. Retaining excess profit in the ApS defers the 40.48% dividend layer.)*

---

## 5. Official Sources & Verification Date

**Verified:** `2026-12-20`

### Primary Government & Statutory Sources
- **Skattestyrelsen (Danish Tax Agency):** [skat.dk](https://skat.dk) · Legal Guidance (*Den juridiske vejledning*): [info.skat.dk](https://info.skat.dk)
- **Skatteministeriet (Ministry of Taxation) — 2026 Rates & Tax Reform:** [skm.dk](https://www.skm.dk) · Tax Agency portal: [sktst.dk](https://sktst.dk)
- **VAT / *Moms* Registration, Rates, Deadlines & Corrections:**
  - [skat.dk — Get started on VAT](https://skat.dk/en-us/businesses/vat/get-started-on-vat)
  - [skat.dk — How to do your business VAT accounts](https://skat.dk/en-us/businesses/vat/vat-what-to-do/how-to-do-your-business-vat-accounts)
  - [skat.dk — Deadlines, filing VAT returns and paying VAT](https://skat.dk/en-us/businesses/vat/deadlines-filing-vat-returns-and-paying-vat)
  - [skat.dk — How to change your VAT return or VAT payment](https://skat.dk/en-us/businesses/vat/vat-what-to-do/how-to-change-your-vat-return-or-vat-payment)
- **Payroll, *eIndkomst*, AM-bidrag & *Samlet Betaling*:**
  - [skat.dk — First employee (*ansæt din første medarbejder*)](https://skat.dk/erhverv/ansatte-og-loen/ansat-din-foerste-medarbejder)
  - [skat.dk — Reporting pay in e-income](https://skat.dk/en-us/businesses/employees-and-pay/reporting-pay-e-income/reporting-pay-in-e-income)
  - [skat.dk — Paying A-tax and labour market contributions (AM-bidrag)](https://skat.dk/en-us/businesses/employees-and-pay/reporting-pay-e-income/paying-a-tax-and-labour-market-contributions-am-bidrag?oid=2279605)
  - [skat.dk — Labour market contribution (individuals, 2026 age-18 rule)](https://skat.dk/en-us/individuals/labour-market-contribution)
  - [virk.dk — ATP & Samlet Betaling](https://virk.dk)
  - [lifeindenmark.borger.dk — Holiday allowance](https://lifeindenmark.borger.dk/working/holiday-allowance-ny/holiday-allowance)
  - [lifeindenmark.borger.dk — Sickness benefits for a salary earner](https://lifeindenmark.borger.dk/working/work-rights/leave-of-absence/sickness-benefits/sickness-benefits-for-a-salary-earner)
- **Bookkeeping Act, Annual Reports, SAF-T DK & E-Invoicing:**
  - [retsinformation.dk — Bookkeeping Act (*Bogføringsloven*, LBK 700/2022)](https://www.retsinformation.dk/eli/lta/2022/700)
  - [erhvervsstyrelsen.dk — Bookkeeping Act implementation guidance](https://erhvervsstyrelsen.dk/vejledning-bogfoeringsloven)
  - [nemhandel.dk — OIOUBL / Peppol BIS / NemHandel BIS 4 roadmap](https://nemhandel.dk)
- **Property Taxes & Valuations:**
  - [vurderingsportalen.dk — 2024+ property assessment & tax rebate](https://vurderingsportalen.dk)
- **Intrastat & Official FX:**
  - [dst.dk — Danmarks Statistik Intrastat](https://www.dst.dk)
  - [nationalbanken.dk — Daily Exchange Rates XML](https://www.nationalbanken.dk/api/currencyratesxml)
  - [nationalbanken.dk — Historical Exchange Rates XML](https://www.nationalbanken.dk/api/currencyratesxmlhistory?lang=en)
- **Debt / Pillar Two Payment Administration:**
  - [gaeldst.dk — *Minimumsbeskatningsloven* payment timing](https://gaeldst.dk)

### Key Watch Items for Early 2027
1. **Crypto *lagerbeskatning* bill:** Expected to be introduced in the *Folketing* in **February 2027** following the October 2026 legislative program deferral.
2. **DAC8 / CARF first reporting deadline:** **31 January 2027** for FY 2026 crypto transactions.
3. **Automatic NemHandel registration:** Takes effect **1 March 2027** for businesses using registered digital bookkeeping systems.
4. **R&D Cash Credit (*LL § 8 X*) cap increase (enacted):** Rises from **DKK 25M → DKK 35M** (max cash payout **DKK 7.7M**) for FY 2027.
5. **Sibling inheritance tax (*Boafgift*):** Drops from ~36.25% to **15%** for deaths occurring on or after **1 January 2027**.

---

## Independent Grok 4.7 Review Verification (2026-12-20)

All findings from the independent Grok 4.7 adversarial review have been incorporated and reconciled in this dossier:
- **R&D (LL § 8 B(4) & § 8 X):** Corrected 2026 super-deduction to **114%** (116% in 2027, 120% in 2028+) up to DKK 1,088.8M, with **110%** only above the cap; marked the 2027 LL § 8 X **DKK 35M** cap (**DKK 7.7M** max cash) as enacted law.
- **VAT (ML § 71e & filing shifts):** Switched registration test to **calendar year** DKK 50,000 (artists' own works DKK 350,000); added June monthly due **17 Aug** and Q2/Q3 due **3rd**.
- **1-employee demo (AUB 1st-employee deduction):** Zeroed AUB (`DKK 0.00`) and reconciled the full chain (ER levies **DKK 4,924.00**, EBT **DKK 1,002,821.00**, CIT **DKK 220,620.62**, PAT **DKK 782,200.38**, *Aktieindkomstskat* **DKK 316,614.16**, Net dividend **DKK 465,586.22**, Founder cash **DKK 849,014.07** avg / **DKK 856,154.52** CPH).
- **Transaction & property rules:** Fixed *Tinglysningsafgift* rounding (percentage duty rounded up to next DKK 100 before adding fixed fee; chattel/IP stays DKK 1,850 + 1.5%) and exact *Ejendomsværdiskat* valuation (**DKK 11,258,750**).
- **Citations, payroll & crypto:** Fixed `SSL § 12(2)` → **`SEL § 12(2)`**, exact EBITDA safe harbour **DKK 22,313,400** (**SEL § 11 C**), *Mellemskat* capital-income limb (>DKK 55k / DKK 110k), ATP A-sats part-time/hourly tiers, **LG** split alongside **Fib**, and stablecoins vs. unbacked crypto tax classification.
