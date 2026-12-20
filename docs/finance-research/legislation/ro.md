# Romania (RO) — 2026 Commercial & Personal Financial and Tax Legislation Dossier

> **Research & verification date:** 2026-12-20  
> **Primary scope:** Nessie CFO & Finance specification covering 2026 corporate taxation, VAT, e-invoicing, SAF-T, payroll, personal taxation, social security, wealth/estate rules, and handler implementation parameters.  
> **Note on existing skill docs:** Builds on and reconciles with [finance-accounting-ro/SKILL.md](../../platform-skills/finance-accounting-ro/SKILL.md) and [finance-accounting-ro/employment.md](../../platform-skills/finance-accounting-ro/employment.md) (reviewed 2026-12-07).

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Parameter | Value | Notes |
| --- | --- | --- |
| **ISO 3166-1 alpha-2 / alpha-3** | `RO` / `ROU` | EU Member State; not in Eurozone |
| **Currency** | `RON` (Romanian Leu, numeric `946`) | 1 RON = 100 bani; accounting books strictly in RON |
| **Official FX Source** | BNR (*Banca Națională a României*) | Published each banking day ~13:00 EET/EEST at `https://curs.bnr.ro/nbrfxrates.xml` |
| **Calendar / Fiscal Year** | 1 January – 31 December | Custom fiscal year allowed for CIT payers upon ANAF notification (Art. 16 Fiscal Code) |
| **Tax Authority** | **ANAF** (*Agenția Națională de Administrare Fiscală*) | Portal & SPV (*Spațiul Privat Virtual*) at `anaf.ro` |
| **Company Registry** | **ONRC** (*Oficiul Național al Registrului Comerțului*) | Electronic registration & unified numbering (`onrc.ro`) |
| **Labour Inspectorate** | **Inspecția Muncii** | Contract register **REGES-ONLINE** (replaced REVISAL from 1 Jan 2026) |
| **Ministry / Official Gazette** | **Ministerul Finanțelor (MF)** / **Monitorul Oficial** | Primary Fiscal Code: Law 227/2015, heavily amended by OUG 156/2024, Law 141/2025, **OG 22/2025**, Law 239/2025, OUG 89/2025, OUG 8/2026, Law 88/2026, Law 161/2026 |
| **Major 2026 Reference FX** | `1 EUR = 5.0985 RON` (31 Dec 2025 BNR) | Used for €100k micro-enterprise cap (~RON 509,850); 2025 annual avg `5.0415 RON/EUR` used for €25k PFA *normă de venit* cap (~RON 126,038) |

### Statutory Identifier Formats & Validation Rules

| Identifier | Description | Exact Regex | Validation / Checksum Algorithm |
| --- | --- | --- | --- |
| **CUI / CIF (Domestic)** | *Cod Unic de Înregistrare* / *Cod de Identificare Fiscală* (2–10 digits) | `^\d{2,10}$` | Modulo-11 right-aligned against weights `7, 5, 3, 2, 1, 7, 5, 3, 2` on digits excluding the final check digit. `r = (sum * 10) % 11`; if `r === 10` then check digit is `0`, else `r`. |
| **EU VAT ID (RO)** | VAT-registered entity prefix `RO` + CUI/CIF | `^RO\d{2,10}$` | Strip `RO`, apply CUI Modulo-11 check digit above. |
| **CNP** | *Cod Numeric Personal* — 13-digit personal ID (`S YY MM DD JJ NNN C`) | `^[1-9]\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(0[1-9]|[1-4]\d|5[0-2]|99)(00[1-9]|0[1-9]\d|[1-9]\d\d)\d$` | First 12 digits × weights `2, 7, 9, 1, 4, 6, 3, 5, 8, 2, 7, 9`. `r = sum % 11`; if `r === 10` then check digit `C = 1`, else `C = r`. |
| **ONRC (Legacy)** | Traditional Trade Register number (pre-July 2024) | `^[JFC]\d{1,2}\/\d+\/\d{4}$` | Still appears on historical records and entities not yet updated; e.g., `J40/1234/2015`. |
| **ONRC (2024+ Unified)** | New slash-free unified format `YAAAAXXXXXXJJC` | `^[JFC]\d{4}\d{6}\d{2}\d$` | `Y` ∈ `{J, F, C}` (legal entity / PFA / coop), `AAAA` = 4-digit year, `XXXXXX` = 6-digit seq, `JJ` = county (`00` for post-26 Jul 2024 registrations), `C` = 1-digit check. Assigned upon incorporation or CAEN Rev. 3 updates (INS Order 377/2024). |
| **ONRC (Combined)** | Accepts both current and legacy formats | `^(?:[JFC]\d{4}\d{6}\d{2}\d|[JFC]\d{1,2}\/\d+\/\d{4})$` | Use in ingestion parsers. |
| **IBAN (RO)** | Romanian bank account (24 chars) | `^RO\d{2}[A-Z]{4}[A-Z0-9]{16}$` | Standard ISO 13616 MOD-97-10. |

---

## 2. Commercial & Corporate Taxes (2026)

### 2.1 Corporate Income Tax (CIT — *Impozit pe profit*) & Micro-Enterprise Regime

| Regime / Rule | 2026 Parameter | Legal Basis & Operational Notes |
| --- | --- | --- |
| **Standard CIT rate** | **16%** on taxable profit | Title II, Law 227/2015. Quarterly payments/D100 by 25th of month following Q1–Q3; annual settlement via **Form D101** by **25 June** of the following year (calendar-year filers). |
| **IMCA (Minimum Turnover Tax)** | **0.5%** (reduced from 1% for 2026) | Applies to taxpayers (excl. credit institutions & oil/gas, which have separate turnover taxes) with prior-year turnover **> €50,000,000** when 16% CIT < IMCA. **Adjusted base formula (Art. 18¹ Fiscal Code):** `IMCA = 0.5% × (VT − Vs − I − A)` (total revenues minus exempt/subsidies/inventory/work-in-progress `Vs`, qualifying ongoing/new investments `I`, and tax depreciation `A`). Rate cut **1% → 0.5%** for 2026 by **OUG 89/2025**; legislated **sunset/repeal on 1 January 2027**. |
| **Micro-Enterprise Regime** | **1% flat rate**; **€100,000** cap (~RON 509,850 at 31 Dec 2025 BNR rate `5.0985`) | Cap stepped down `€500k (2024) → €250k (2025) → €100k (from 1 Jan 2026)`. **OUG 89/2025 abolished the 3% tier** and sector-specific rates effective 1 Jan 2026 — **single 1% rate** applies to all qualifying micro-enterprises. |
| **Micro eligibility conditions** | **≥ 1 full-time employee** (or equivalent mandate); private capital; linked-entity cap; timely financial statements | **Mandatory employee condition** (not a discount). Newly incorporated entities have a grace period (up to **90 days** under OUG 8/2026 amendments). **Art. 47 linked-entity control check** aggregates turnover of linked entities (>25% common ownership/control) toward the €100k cap; **OUG 89/2025 also cumulates shareholder independent-activity (PFA/II/IF) revenues** when testing the ceiling. Exceeding €100k switches the entity to **16% CIT starting from the *quarter* of crossing** (irrevocable). Excludes banking, insurance, capital markets, gambling, oil & gas. |
| **SRL Minimum Share Capital & Dividend Gates (Law 239/2025)** | **RON 500** new SRL / **RON 5,000** if prior turnover `> RON 400,000` | Statutory **20% legal reserve cap (Art. 183 Law 31/1990)** equals **RON 1,000** for a RON 5,000 SRL (not legacy RON 40). **Dividend distribution gates:** must first cover carried-forward losses and fund legal/statutory reserves; **net assets must remain `≥ 50%` of share capital**; **no shareholder loans may be granted while distributing quarterly/interim dividends** (**RON 10,000–200,000 fine** for breaches). |
| **Pillar Two (Global Minimum Tax / QDMTT)** | **15%** effective minimum tax | **Law 431/2023** transposing EU Directive 2022/2523 for groups with ≥ €750M consolidated revenue in 2 of the preceding 4 fiscal years. QDMTT return/payment due **15 months** post FY-end (18 months for transitional year); local entity notification Form N408 / OPANAF 1729/2025. |
| **Tax loss carryforward** | **5 consecutive years**, **70% annual cap** | Losses incurred from 2024 onward (Art. 31 Fiscal Code) recovered FIFO, capped at **70% of annual taxable profit** (prior 7-year / 100% rule applies only to pre-2024 losses under transitional rules). |
| **Annual CIT return (D101)** | **25 June** following the fiscal year | Temporary deadline extension codified for 2025/2026 calendar-year filers (25th of 6th month post FY-end for custom fiscal years). |

### 2.2 Value Added Tax (TVA)

Major overhaul enacted by **Law 141/2025** (effective **1 August 2025**) and **OG 22/2025** (*Ordonanța Guvernului*, effective **1 September 2025**):

| Parameter | 2026 Rule | Prior Rule / Change |
| --- | --- | --- |
| **Standard VAT rate** | **21%** | Raised from **19%** on 1 Aug 2025 (Law 141/2025). Applies to general goods/services, IT/consulting, alcohol, sugary drinks (≥10g sugar/100g), PV panels, heat pumps, and **ordinary new housing**. |
| **Single Reduced VAT rate** | **11%** *(+ conditional **9%** dwelling transition)* | Replaced both **9% and 5%** tiers on 1 Aug 2025 (Law 141/2025). Covers basic foodstuffs, human medicines, books/newspapers/magazines, water/sewerage, agricultural inputs, firewood/district heating, hotel/restaurant/catering (excl. alcohol & sugary drinks). **Transitional 9% housing rate:** conditional on `≤ 120 m²`, value `≤ RON 600,000`, and advance agreement signed by **1 Aug 2025** — extended through **30 Sep 2026** by **Law 161/2026** (ordinary new housing is 21%). |
| **Registration threshold** | **RON 395,000** annual turnover | Raised from **RON 300,000** on 1 Sep 2025 (**OG 22/2025** transposing **EU Directive 2020/285 SME scheme**). Must apply immediately upon breaching RON 395,000. Cross-border EU SME exemption scheme enabled (€100,000 EU-wide cap). |
| **Cash-accounting VAT (*TVA la încasare*) ceiling** | **RON 5,000,000** (from Mar 2026) → **RON 5,500,000** (from 2027) | Raised by **OUG 8/2026**. |
| **D300 (VAT Return)** | Monthly or quarterly by the **25th** of the following month (**21 December** early due date for November!) | Per OPANAF 174/2026 & Fiscal Procedure Code. Quarterly filers making a taxable intra-EU acquisition of goods must switch to monthly (and split the quarter). |
| **RO e-TVA (Pre-filled VAT)** | Automated ANAF pre-fill active; **20-day Compliance Notice (*Notă de conformare*) response obligation & penalties REPEALED from 1 Jan 2026** | **OUG 89/2025** eliminated mandatory 20-day discrepancy replies and associated automatic refund-blocking risk flags. Cash-accounting (*TVA la încasare*) e-TVA suspended until **30 September 2026**. |
| **D390 (VIES / EU Recapitulative)** | Monthly by the **25th** of the following month | Covers intra-EU supplies, acquisitions, triangular transactions, and cross-border B2B services. |
| **D394 (Domestic Sales/Purchases)** | By the **30th** of the month following the reporting period (or last day of February) | Still mandatory alongside e-Factura and D406 to reconcile domestic B2B/B2C supplies under 21% and 11%. |
| **Intrastat (2026)** | **RON 1,000,000** Arrivals / **RON 1,000,000** Dispatches | Separate annual thresholds; monthly filing by the **15th** of the following month. *(Scheduled to double to RON 2,000,000 in 2027.)* |
| **FX Conversion Rule** | **BNR official rate** published the previous banking day | Invoices in EUR/USD/etc. must be booked in RON using BNR FX rate valid on the supply/tax point date (or contractual rule under Art. 290 Fiscal Code). |

### 2.3 Withholding Taxes (WHT)

| Payment Type | 2026 Rate | Reporting & Relief |
| --- | --- | --- |
| **Dividends (residents & non-residents)** | **16%** *(effective 1 Jan 2026)* | Raised `8% (2024) → 10% (2025, OUG 156/2024) → 16% (2026, Law 141/2025)`. Interim 2025 dividend distributions kept 10%; all distributions approved from 1 Jan 2026 onward pay **16%**. |
| **Non-resident interest, royalties, commissions, management/consulting services** | **16%** domestic statutory rate | Art. 223–224 Fiscal Code. Reduced/eliminated under Double Tax Treaties (requires valid Tax Residence Certificate + beneficial ownership). |
| **EU Parent-Subsidiary Directive (Dividends)** | **0%** | ≥ 10% holding for ≥ 1 uninterrupted year in an EU/EEA corporate parent. |
| **EU Interest & Royalties Directive** | **0%** | ≥ 25% holding for ≥ 2 uninterrupted years between associated EU companies. |
| **Uncooperative jurisdictions (artificial transactions)** | **50%** penalty WHT | Applies to payments to states without an exchange-of-information agreement with Romania, solely where transactions lack economic substance. |
| **WHT Filings** | **Form D100** (monthly, **25th** of following month); **Form D207** (annual, **last day of February**) | D207 reports both withheld and exempt non-resident income (requires Romanian NIF for foreign beneficiary). |

### 2.4 Local & Transaction Taxes

| Tax | 2026 Rule | Notes |
| --- | --- | --- |
| **Local Building & Land Tax** | Residential bracket **0.08%–0.2%** (set by local councils) | **Law 239/2025** substantially raised statutory baseline taxable values per m² from 2026 and barred councils from cutting local coefficients below prior-year levels. Paid in 2 instalments (31 Mar & 30 Sep; 10% early-payment discount by 31 Mar). |
| **Special Constructions Tax (*Impozitul pe construcții* / "Taxa pe stâlp")** | **0.5%** net book value (private); **0.25%** (state-administered) | Reinstated in 2025 for Group 1 special constructions not taxed locally as buildings. Declared via **D100** by **25 May**; paid in 2 equal instalments (**30 June** & **31 October**), 10% discount if paid in full by 25 May. **2026 is the final year — Title X repealed 1 January 2027.** |

### 2.5 Statutory Accounting, Audit & Retention

- **Accounting standards:** **OMFP 1802/2014** (Romanian GAAP for most entities) or **IFRS** (listed entities, banks, insurers, designated state/PIE entities). Monthly trial balance (*balanță de verificare*) required under Accounting Law 82/1991 as amended by **OUG 138/2024**.
- **EU Directive 2023/2775 Size Thresholds (transposed by OMF 4164/2024):**
  - **Micro-entities:** Assets ≤ **RON 2,250,000** | Net turnover ≤ **RON 4,500,000** | Avg employees ≤ 10
  - **Small entities:** Assets ≤ **RON 25,000,000** | Net turnover ≤ **RON 50,000,000** | Avg employees ≤ 50
  - **Medium entities:** Assets ≤ **RON 125,000,000** | Net turnover ≤ **RON 250,000,000** | Avg employees ≤ 250
- **Statutory Audit Thresholds (IMPORTANT GAP):** Remains **unchanged** at **Point 563 OMFP 1802/2014**: **Assets > RON 16,000,000**, **Net turnover > RON 32,000,000**, **Avg employees > 50** (exceeding 2 of 3 for **2 consecutive financial years**). Audited entities must also maintain an internal audit function (Law 162/2017 Art. 65(7)).
- **Annual Financial Statements Deadline:** **31 May** of the following year for calendar-year corporate entities (unified deadline under OUG 138/2024).
- **Document Retention:**
  - General accounting registers, supporting documents, and **payroll sheets (*state de salarii*)**: **5 years** measured from **1 July of the year following** the financial year concerned (**Law 36/2023** & **OMF 1447/2023** — reduced from the legacy **50-year** payroll sheet rule, *conditioned on timely D112/D205 submission*).
  - Underlying personnel files/employment dossiers: maintain longer archival per labour/pension law as applicable.

### 2.6 E-Invoicing, CTC & SAF-T

| System | Mandate & Scope (2026) | Format / Deadline / Penalties |
| --- | --- | --- |
| **RO e-Factura** | Mandatory **B2G, B2B, and B2C** (B2C mandatory from 1 Jan 2025; standard fiscal cash-register receipts exempt unless formal invoice requested; **Law 88/2026 exemptions** for CNP-only individuals, farmers, and cultural institutions) | **UBL 2.1 XML (`CIUS-RO:1.0.1`, Schematron `ro16931-ubl-1.0.9`)** and **CII 16B** via ANAF REST API (OAuth2 + SPV digital cert). From **1 January 2026**, transmission deadline is **5 working days** from issue (capped at 5 working days post statutory issuance deadline; updated from 5 calendar days by OUG 89/2025). **Penalties (GEO 120/2021 Art. 13²):** **15% of invoice total** applies specifically to **non-use** of e-Factura (receiving/posting non-e-Factura B2B invoice outside system); **late upload (>5 working days)** triggers **one monthly fine**: **RON 5,000–10,000** (large), **RON 2,500–5,000** (medium), **RON 1,000–2,500** (other taxpayers). |
| **D406 SAF-T (RO)** | Mandatory for **ALL taxpayers** incl. small taxpayers (large: 2022, medium: 2023, **small: 1 Jan 2025**; exclusions apply) | **ANAF SAF-T XML schema** validated by `DUKIntegrator` (OPANAF 1783/2021). Regular monthly/quarterly submission due **last calendar day** of the following month; **Assets section** due with annual financial statements (31 May); **Stocks section** on ANAF request. |
| **RO e-Transport** | High-fiscal-risk goods & international road freight within Romania | Pre-movement **UIT code** generation + active GPS monitoring obligations. |
| **AMEF Fiscal Cash Registers & Mandatory Bank/POS** | OUG 28/1999 real-time linked AMEF cash registers; **Law 239/2025** (1 Jan 2026): **all legal entities must maintain ≥ 1 Romanian bank/Treasury payment account** (60 working days for new entities; RON 3,000–10,000 fine + fiscal inactivity risk). **POS/card payment turnover threshold (RON 50k) ELIMINATED** — all retail/cash-handling operators must accept modern electronic payments (exempt only if 100% bank-transfer). | Continuous monitoring cross-referenced with e-Factura, D406, and e-TVA. |

---

## 3. Personal Taxes (2026)

### 3.1 Tax Residency

Under Law 227/2015, an individual is a Romanian tax resident if **any** criterion applies:
1. Legal **domicile** in Romania;
2. **Centre of vital interests** in Romania (personal/economic ties);
3. Physical presence **≥ 183 days** in any rolling **12-month period** ending in the calendar year concerned;
4. Romanian citizen working abroad as a state official.
- **Compliance Forms:** **Form Z015** (arrival questionnaire — filed within 30 days after reaching 183 days) and **Form Z017** (departure questionnaire — filed 30 days before leaving for > 183 days). Tax residents owe Romanian tax on **worldwide income**.

### 3.2 Personal Income Tax (PIT — *Impozit pe venit*)

- **Standard flat rate:** **10%** across salaries, self-employment, rent, and general income.
- **Sectoral exemptions REPEALED:** IT, construction, agriculture, and food-industry 10% PIT exemptions (and reduced CAS exemptions) were **fully repealed effective 1 January 2025** (**OUG 156/2024**). All sectors now pay standard PIT and full social contributions.
- **Single Tax Return (*Declarația Unică* — Form D212):** Due **25 May** of the year following the income year (e.g., **25 May 2027** for 2026 income). Submitted electronically via SPV.

### 3.3 Self-Employed / PFA (*Persoană Fizică Autorizată*)

Anchored to the **1 January 2026 gross minimum wage of RON 4,050/month** (mid-year minimum wage hike does **not** alter 2026 annual contribution thresholds):

| Parameter | 2026 Rule | Exact RON Figures |
| --- | --- | --- |
| **Taxation System** | **Real system** (*sistem real*): 10% PIT on net income (after deductible expenses + CAS + CASS); **Normă de venit** (fixed-norm): allowed if prior-year gross income ≤ **€25,000** | Converted at **2025 BNR annual average (`5.0415 RON/EUR`)** ≈ **RON 126,038** (OUG 128/2024). Exceeding forces switch to real system in 2026. |
| **CAS (Pension, 25%)** | Optional < 12 min wages; fixed tiers at **12 or 24 min wages** | `< RON 48,600`: optional · `RON 48,600–97,199`: **RON 12,150** · `≥ RON 97,200` (cap): **RON 24,300** |
| **CASS (Health, 10%)** | **10% of actual net income**, floored at **6 min wages**, **capped at 72 min wages** *(raised from 60 → 72 by Law 239/2025!)* | Min base `6 × 4,050 = RON 24,300` → min **RON 2,430** (waived if exempt/employed elsewhere covering ≥6 min wages) · Max base `72 × 4,050 = RON 291,600` → max **RON 29,160** |
| **Filing** | **D212** via SPV | **25 May 2027** (for 2026 income). |

### 3.4 Employment & Social Security (2026)

| Item | 2026 Rate / Amount | Notes |
| --- | --- | --- |
| **Employee CAS (Pension)** | **25%** | On gross monthly salary. |
| **Employee CASS (Health)** | **10%** | On gross monthly salary. |
| **Employee PIT (*Impozit pe venit*)** | **10%** | On `(Gross − CAS − CASS − Personal Deduction)`. Basic personal deduction phases out completely at **min wage + RON 2,000** (RON 6,050 H1 / RON 6,325 H2). |
| **Employer CAM (Work Insurance)** | **2.25%** | On gross monthly salary (total employer payroll cost = `102.25%` of gross). |
| **National Gross Minimum Wage** | **RON 4,050/mo** (Jan–Jun 2026) → **RON 4,325/mo** (Jul–Dec 2026) | **HG 146/2026**. Construction sector floor remains **RON 4,582/mo**. **OUG 29/2026** ended the separate agriculture/food-industry wage floor effective **1 July 2026**. |
| **Minimum-Wage Non-Taxable Amount** | **RON 300/mo** (Jan–Jun, gross ≤ RON 4,300) → **RON 200/mo** (Jul–Dec, gross ≤ RON 4,600) | Conditional tax/contribution exclusion per OUG 89/2025 & ANAF 2026 guidance. |
| **Monthly Payroll Return** | **Form D112** | Due **25th of the following month** (quarterly for qualifying micro-employers). Updated schema/validation effective **July 2026** (includes sick-pay reporting changes; OPANAF 605/2026). |
| **Contract Register** | **REGES-ONLINE** | Replaced REVISAL from **1 January 2026**. Individual employment contract must be registered prior to start date (normally preceding day). |
| **Working Time & Leave** | 8 h/day, 40 h/week; **≥ 20 working days** annual leave | Labour Code Art. 166; pay at least monthly. |

### 3.5 Investments, Capital Gains, Crypto & Rental Income

| Income Category | 2026 Income/CGT Tax | Passive CASS (Health, 10%) |
| --- | --- | --- |
| **Dividends** | **16%** withheld at source *(up from 10% in 2025; Law 141/2025)* | Pooled with other passive income (below) |
| **CGT — Romanian Brokers** (e.g., TradeVille, BTCP) | **3%** held **> 365 days** · **6%** held **≤ 365 days** *(up from 1% / 3%!)* — final WHT, no loss offset | Pooled below |
| **CGT — Foreign Brokers** (e.g., IBKR, T212, Revolut) | **16%** on annual net gain (self-declared D212; losses carried forward 5 yrs) | Pooled below |
| **Cryptocurrency Gains** | **16%** *(up from 10% under Law 239/2025)*; exempt if **< RON 200/txn AND ≤ RON 600/yr** (all-or-nothing). No loss deduction. **EU DAC8** reporting active from 2026 (**first CASP filing due 15 March 2027**, **OUG 71/2025**). | Pooled below |
| **Investment Gold** | **16%** on taxable gains | Verify VAT investment-gold exemption separately |
| **Personal Real-Estate Disposal Tax (Art. 111 Fiscal Code)** | **3%** if held **≤ 3 years** · **1%** if held **> 3 years** (withheld by notary) | Excluded from passive CASS pool |
| **Long-Term Rental Income** | **10%** on **80% of gross** (20% flat expense deduction → **8% effective**; legal-entity tenants withhold at source) | Pooled below |
| **Short-Term Rental** (<30 days / ≤7 rooms, Airbnb/Booking) | **10%** on **70% of gross** (**30% flat expense deduction** under **Law 239/2025** → **7% effective**) | Pooled below |
| **Gov't Bonds (*Fidelis / Tezaur*)** | **0%** (exempt) | **Exempt** from CASS |

> **Passive-Income CASS Pool (Fixed 6 / 12 / 24 Min-Wage Tiers — Ref: RON 4,050):**  
> `< RON 24,300` → **RON 0** · `RON 24,300–48,599` (6×) → **RON 2,430** · `RON 48,600–97,199` (12×) → **RON 4,860** · `≥ RON 97,200` (24× cap) → **RON 9,720** (maximum passive CASS). Separate from PFA independent-activity CASS (cap RON 29,160).

### 3.6 Wealth, Luxury Assets & Inheritance Tax

- **Special Luxury Tax (Law 239/2025 — Form D216):** Rate **tripled from 0.3% to 0.9%** for 2026!
  - Residential buildings owned by individuals with taxable value **> RON 2,500,000** → **0.9%** on the **excess** above RON 2.5M (due 30 September).
  - Motor vehicles registered in Romania (individuals & entities) with purchase price **> RON 375,000** → **0.9%** on the **excess** above RON 375k (due 31 December).
- **Inheritance Tax:** No general estate/inheritance tax. Real estate transferred via succession is **0% tax** if finalised within **2 years** of death; **1%** transfer tax on property value if settled **after 2 years** (plus notary/land-registry fees).

### 3.7 Expat & Cross-Border Rules

- Tax residents (>183 days rolling / vital interests) taxed on worldwide income with DTT foreign tax credit/exemption via **D212**.
- **Digital Nomad Visa** holders: exempt from Romanian PIT/CAS/CASS on remote foreign-employer/foreign-client income **only if** they stay strictly under the tax-residency threshold and meet Law 22/2022 conditions.
- EU/EEA posted workers with valid **A1 certificates** remain exempt from Romanian CAS/CASS/CAM; non-EU workers subject to bilateral social security agreements or full domestic D112 payroll.

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 `RoCountryFinanceHandler` Parameter Table

```typescript
export const RO_FINANCE_2026 = {
  countryCode: 'RO',
  currency: 'RON',
  fxFeedUrl: 'https://curs.bnr.ro/nbrfxrates.xml', // daily ~13:00 EET/EEST, cache 1x/day
  fxRefEurRon2025Close: 5.0985, // 31 Dec 2025 BNR rate (micro cap)
  fxRefEurRon2025Avg: 5.0415,   // 2025 annual avg (PFA norma de venit cap)

  identifiers: {
    cuiRegex: /^\d{2,10}$/,
    euVatRegex: /^RO\d{2,10}$/,
    cuiMod11Weights: [7, 5, 3, 2, 1, 7, 5, 3, 2],
    cnpRegex: /^[1-9]\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(0[1-9]|[1-4]\d|5[0-2]|99)(00[1-9]|0[1-9]\d|[1-9]\d\d)\d$/,
    cnpMod11Weights: [2, 7, 9, 1, 4, 6, 3, 5, 8, 2, 7, 9],
    onrcUnifiedRegex: /^[JFC]\d{4}\d{6}\d{2}\d$/,
    onrcLegacyRegex: /^[JFC]\d{1,2}\/\d+\/\d{4}$/,
    ibanRegex: /^RO\d{2}[A-Z]{4}[A-Z0-9]{16}$/,
  },

  vat: {
    standardRate: 0.21,        // effective 2025-08-01 (Law 141/2025)
    reducedRate: 0.11,         // single reduced tier (replaces 9% & 5%)
    transitionalDwelling9PctUntil: '2026-09-30', // Law 161/2026 (<=120m2, <=RON 600k, pre-Aug 2025 advance)
    zeroExemptRate: 0.0,
    registrationThresholdRon: 395_000, // effective 2025-09-01 (OG 22/2025)
    cashAccountingCeilingMar2026Ron: 5_000_000, // OUG 8/2026
    cashAccountingCeiling2027Ron: 5_500_000,    // OUG 8/2026
    intrastatThresholdRon: 1_000_000,  // per flow (Arrivals / Dispatches)
    eTvaMandatoryReplyRepealed: true,  // effective 2026-01-01 (OUG 89/2025)
    returnDueDay: 25,                  // D300 & D390
    d300NovemberEarlyDueDate: '12-21', // early December due date
    d394DueDay: 30,                    // last day of Feb if shorter
  },

  corporate: {
    citStandardRate: 0.16,
    imcaRate: 0.005,                   // 0.5% for 2026 (sunset 2027-01-01)
    imcaTurnoverThresholdEur: 50_000_000,
    microRate: 0.01,                   // unified 1% (3% abolished 2026-01-01)
    microCapEur: 100_000,              // ~RON 509,850
    microRequiresFullTimeEmployee: true,
    srlMinCapitalNewRon: 500,          // Law 239/2025
    srlMinCapitalOver400kTurnoverRon: 5_000, // Law 239/2025 (20% legal reserve cap = RON 1,000)
    dividendDistributionFineRangeRon: [10_000, 200_000], // Law 239/2025 gates
    pillarTwoRate: 0.15,               // >= EUR 750M consolidated revenue
    lossCarryforwardYears: 5,
    lossAnnualOffsetCap: 0.70,
    d101Deadline: '06-25',
    annualFinancialStatementsDeadline: '05-31',
    specialConstructionTaxRatePrivate: 0.005, // 2026 final year
  },

  withholding: {
    dividendRate: 0.16,                // effective 2026-01-01 (Law 141/2025)
    nonResidentDefaultRate: 0.16,      // interest, royalties, commissions, services
    uncooperativeArtificialRate: 0.50,
    euDirectiveRate: 0.0,
    d100DueDay: 25,
    d207Deadline: '02-28',
  },

  payroll: {
    employeeCasRate: 0.25,
    employeeCassRate: 0.10,
    employeePitRate: 0.10,
    employerCamRate: 0.0225,
    minWageH1Ron: 4_050,               // 2026-01-01 to 2026-06-30
    minWageH2Ron: 4_325,               // 2026-07-01 to 2026-12-31 (HG 146/2026)
    minWageRefForAnnualThresholds: 4_050,
    nonTaxableMinWageH1Ron: 300,       // gross <= 4,300
    nonTaxableMinWageH2Ron: 200,       // gross <= 4,600
    personalDeductionPhaseOutBufferRon: 2_000, // minWage + 2,000
    d112DueDay: 25,
    registerSystem: 'REGES-ONLINE',
  },

  personal: {
    pitFlatRate: 0.10,
    pfaNormaDeVenitCapEur: 25_000,     // ~RON 126,038
    pfaCasTiersMinWages: [12, 24],     // 25% -> 12,150 / 24,300 RON
    pfaCassMinWages: 6,                // 10% actual net, floor 2,430 RON
    pfaCassMaxWages: 72,               // cap 291,600 -> 29,160 RON (Law 239/2025)
    passiveCassTiersMinWages: [6, 12, 24], // 2,430 / 4,860 / 9,720 RON cap
    brokerRoCgtLongTermRate: 0.03,     // > 365 days
    brokerRoCgtShortTermRate: 0.06,    // <= 365 days
    brokerForeignCgtRate: 0.16,
    cryptoRate: 0.16,
    cryptoExemptPerTxnRon: 200,
    cryptoExemptAnnualRon: 600,
    dac8FirstCaspFiling: '2027-03-15', // OUG 71/2025
    investmentGoldRate: 0.16,
    realEstateNotaryTaxUnder3Yrs: 0.03, // Art. 111 Fiscal Code
    realEstateNotaryTaxOver3Yrs: 0.01,  // Art. 111 Fiscal Code
    rentalLongTermDeduction: 0.20,
    rentalShortTermDeduction: 0.30,    // Law 239/2025
    luxuryTaxRate: 0.009,              // 0.9% (tripled from 0.3%, Law 239/2025)
    luxuryPropertyThresholdRon: 2_500_000,
    luxuryCarThresholdRon: 375_000,
    d212Deadline: '05-25',
  },

  digitalCompliance: {
    eFacturaFormat: 'UBL 2.1 (CIUS-RO:1.0.1 / ro16931-ubl-1.0.9) & CII 16B',
    eFacturaCustomizationId:
      'urn:cen.eu:en16931:2017#compliant#urn:efactura.mfinante.ro:CIUS-RO:1.0.1',
    eFacturaDeadlineWorkingDays: 5,    // updated from 5 calendar days on 2026-01-01
    eFacturaExemptionsLaw88_2026: ['cnp-only-individuals', 'farmers', 'cultural-institutions'],
    eFacturaScopes: ['B2G', 'B2B', 'B2C'],
    safTForm: 'D406',
    safTDueDay: 'last-day-of-following-month',
    retentionYearsGeneral: 5,          // from 1 July following FY-end
    retentionYearsPayrollSheets: 5,    // Law 36/2023 (requires timely D112/D205)
  },
} as const;
```

### 4.2 Export Dialects Required in Nessie Finance

1. **RO e-Factura UBL 2.1 XML (`CIUS-RO:1.0.1`)**:
   - Emit `<cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:efactura.mfinante.ro:CIUS-RO:1.0.1</cbc:CustomizationID>`.
   - Tax category codes: `S` (`21%` standard, `11%` reduced), `AE` (reverse charge), `E` / `O` (exempt/out-of-scope with mandatory `TaxExemptionReasonCode`).
   - Track submission state machine: `draft → queued → uploaded (index_incarcare) → validated_sealed (download_id XML) | rejected` with a **5 working-day** Romanian business-day SLA timer (excluding weekends & Romanian public holidays).
   - OAuth2 certificate integration against `https://logincert.anaf.ro/` and SPV upload/download endpoints.
2. **D406 SAF-T (RO) XML Export**:
   - Populate `Header`, `MasterFiles` (`GeneralLedgerAccounts`, `Customer`, `Supplier`, `TaxTable`, `UOMTable`, `Products`, `Owners`), `GeneralLedgerEntries` (matching monthly *Balanța de verificare* debit/credit totals), and `SourceDocuments` (`SalesInvoices`, `PurchaseInvoices`, `Payments`).
   - Separate annual `Assets` run (aligned to 31 May) and on-demand `PhysicalStock` run.
   - Pre-validate against ANAF XSD schema + emit summary reconciliation CSV matching `ro-balanta-de-verificare-working-paper.csv`.
3. **BNR FX Importer**:
   - Scheduled 1×/day sync after 13:15 EET/EEST from `https://curs.bnr.ro/nbrfxrates.xml` (respect TLS 1.2+ and avoid polling bursts to prevent IP blocking). Store `currency`, `multiplier`, `rate`, `publishingDate`.

---

### 4.3 Complete 2026 Worked Demo Scenario (Romanian S.R.L.)

**Assumptions:**
- Entity: Romanian **S.R.L.**, VAT-registered (normal regime), **100% owned** by a single Romanian tax-resident individual who is also the **1 full-time employee** (main workplace, no dependents).
- Illustrative domestic B2B taxable revenue (ex-VAT): **RON 700,000.00** *(assumes a **full-year 16% CIT payer** — e.g., prior-year turnover > €100k ≈ RON 509,850, ineligible for 1% micro-enterprise. Note: an existing micro-enterprise crossing €100k mid-year switches to 16% CIT from the **quarter** of breach rather than retroactively for the full year.)*
- Deductible supplier expenses (ex-VAT, all 21% TVA-deductible): **RON 52,760.00**.
- Full-time employee gross salary: **RON 12,000.00 / month** (**RON 144,000.00 / year**).
- Total deductible expenses: `52,760.00 + 147,240.00 (total payroll cost)` = **RON 200,000.00**.
- Pre-tax profit (*profit brut / impozabil*): `700,000.00 − 200,000.00` = **RON 500,000.00**.
- Full post-CIT profit distributed as dividends in 2026 *(footnote: under **Law 239/2025**, SRL share capital is **RON 5,000** where prior turnover > RON 400,000 — **RON 500** for new SRLs — making the statutory 5% legal reserve capped at 20% of share capital under Art. 183 Law 31/1990 equal to **RON 1,000**, assumed already fully funded prior to 2026 and omitted from core line items for clarity; dividend gates require covering losses/reserves, net assets ≥ 50% of capital, and no shareholder loans while paying quarterly dividends)*.

#### Step A — TVA (21% Standard Rate, Law 141/2025)

| Line Item | Base (RON) | Rate | TVA (RON) |
| --- | ---: | ---: | ---: |
| Output TVA (domestic B2B sales) | 700,000.00 | 21% | 147,000.00 |
| Input TVA (deductible supplier invoices) | 52,760.00 | 21% | (11,079.60) |
| **Net TVA payable to ANAF (D300)** | — | — | **135,920.40** |

#### Step B — Monthly & Annual Payroll (Form D112, Due 25th)

| Payroll Component | Rate | Monthly (RON) | Annual × 12 (RON) | Paid By |
| --- | ---: | ---: | ---: | --- |
| Gross salary (*salariu brut*) | — | 12,000.00 | 144,000.00 | Company |
| Employee CAS (Pension) | 25% of gross | (3,000.00) | (36,000.00) | Employee (withheld) |
| Employee CASS (Health) | 10% of gross | (1,200.00) | (14,400.00) | Employee (withheld) |
| Personal deduction (*deducere personală*) | Gross > min wage + 2,000 | 0.00 | 0.00 | — |
| **Taxable income base** | `Gross − CAS − CASS` | **7,800.00** | **93,600.00** | — |
| Employee PIT (*impozit pe venit*) | 10% of taxable base | (780.00) | (9,360.00) | Employee (withheld) |
| **Net salary (*salariu net*)** | `12,000 − 4,980` | **7,020.00** | **84,240.00** | → Employee |
| Employer CAM (Work Insurance) | 2.25% of gross | 270.00 | 3,240.00 | Company (extra cost) |
| **Total Employer Payroll Cost** | `102.25% of gross` | **12,270.00** | **147,240.00** | Deductible expense |

#### Step C — Corporate Income Tax (CIT 16%, Form D101 Due 25 June)

| Line Item | Amount (RON) |
| --- | ---: |
| Pre-tax taxable profit | 500,000.00 |
| **CIT (16%)** (`500,000 × 0.16`) | **(80,000.00)** |
| **Net profit distributable as gross dividend** | **420,000.00** |

#### Step D — Dividend Distribution (16% WHT, D100) & Shareholder Passive CASS (D212)

| Line Item | Calculation | Amount (RON) |
| --- | --- | ---: |
| Gross dividend distributed | 100% of post-CIT profit | 420,000.00 |
| **Dividend WHT (16%)** — Form D100 (due 25th of next mo) | `420,000 × 0.16` | **(67,200.00)** |
| **Net dividend received** | `420,000 − 67,200` | **352,800.00** |
| Passive CASS threshold test (ref min wage **RON 4,050**) | `352,800 ≥ 24 × 4,050 (97,200)` → **Tier 3 cap** | Base = 97,200.00 |
| **Passive CASS (10% of 24 min wages)** — D212 due 25 May 2027 | `97,200 × 0.10` | **(9,720.00)** |
| **Final net cash from dividend** | `352,800 − 9,720` | **343,080.00** |

#### Step E — Full Tax Wedge Summary (Owner-Employee Combined)

| Metric | Amount (RON) | % of Pre-Tax Pool |
| --- | ---: | ---: |
| **Total company value pool** (`147,240 payroll + 500,000 profit`) | **647,240.00** | **100.00%** |
| Payroll taxes & contributions (`CAS 36,000 + CASS 14,400 + PIT 9,360 + CAM 3,240`) | 63,000.00 | 9.73% |
| Corporate Income Tax (16%) | 80,000.00 | 12.36% |
| Dividend WHT (16%) | 67,200.00 | 10.38% |
| Shareholder Passive CASS (24 min wages cap) | 9,720.00 | 1.50% |
| **Total Direct Taxes & Social Contributions** | **219,920.00** | **33.98%** |
| **Total Net Cash to Owner-Employee** (`84,240 net salary + 343,080 net dividend`) | **427,320.00** | **66.02%** |

> **Verification check:** `427,320.00 + 219,920.00 = 647,240.00 RON`. Profit-only dividend effective tax burden (excl. payroll): `(80,000 + 67,200 + 9,720) / 500,000 = 31.38%` (without CASS: `1 − 0.84 × 0.84 = 29.44%`).

---

## 5. Official Sources & Verification Date

**Verification Date:** `2026-12-20`

| Authority / Domain | Official URL | Coverage |
| --- | --- | --- |
| **ANAF — RO e-Factura** | https://www.anaf.ro/anaf/internet/ANAF/servicii_online/factura_electronica/ | UBL 2.1 / CIUS-RO 1.0.1 specs, B2B/B2C/B2G |
| **ANAF — e-Factura 5 Working Days (2026)** | https://static.anaf.ro/static/3/Galati/20260202132103_termen%20transmitere%20factura%20electronica.pdf | 5 working-day transmission deadline |
| **ANAF — OAuth / SPV Cert Portal** | https://logincert.anaf.ro/ | REST API certificate authentication |
| **ANAF — D406 SAF-T Portal & Validator** | https://static.anaf.ro/static/10/Anaf/Informatii_R/saf_t.htm | XSD schemas, `DUKIntegrator`, FAQs |
| **ANAF — D406 Forms & Downloads** | https://static.anaf.ro/static/10/Anaf/Declaratii_R/D406.html | XML/XLS templates & validators |
| **ANAF — D300 Instructions (OPANAF 174/2026)** | https://static.anaf.ro/static/10/Anaf/formulare/D300_OPANAF_174_2026.pdf | 2026 VAT return rules |
| **ANAF — D112 Forms & Schemas** | https://static.anaf.ro/static/10/Anaf/Declaratii_R/112.html | Payroll return incl. July 2026 schema |
| **ANAF — D112 2026 Instructions (OPANAF 605/2026)** | https://static.anaf.ro/static/10/Anaf/legislatie/OPANAF_605_2026.pdf | Payroll reporting & sick-pay changes |
| **ANAF — D212 (Declarația Unică)** | https://static.anaf.ro/static/10/Anaf/Declaratii_R/declaratie_unica.html | PIT, PFA & passive CASS filing |
| **ANAF — Minimum Wage HG 146/2026** | https://static.anaf.ro/static/10/Anaf/legislatie/HG_146_2026.pdf | RON 4,325 gross floor from 1 July 2026 |
| **ANAF — 2026 Non-Taxable Min-Wage Guidance** | https://static.anaf.ro/static/3/Galati/20260123122801_suma%20neimpozabila%20in%202026.pdf | RON 300 / RON 200 exclusions |
| **ANAF — Retention Order OMF 1447/2023 & Law 36/2023** | https://static.anaf.ro/static/10/Anaf/legislatie/OMF_1447_2023.pdf · https://static.anaf.ro/static/10/Anaf/legislatie/L_36_2023.pdf | 5-year retention incl. payroll sheets |
| **ANAF — Monthly Trial Balance (OUG 138/2024)** | https://static.anaf.ro/static/3/Cluj/20250130125754_cj_modif_l82_30ian2025.pdf | Monthly *Balanța de verificare* |
| **Inspecția Muncii — REGES-ONLINE** | https://reges.inspectiamuncii.ro/ajutor/intrebari-frecvente | Replaced REVISAL from 1 Jan 2026 |
| **BNR Official FX XML Feed** | https://curs.bnr.ro/nbrfxrates.xml | Daily official RON FX rates (XSD: `https://curs.bnr.ro/xsd/nbrfxrates.xsd`) |
| **Secondary Legal Reference Digests** | Law 141/2025 (VAT 21%/11%, Div 16%), **OG 22/2025** (RON 395k VAT threshold & EU SME), Law 161/2026 (9% dwelling transition to 30 Sep 2026), Law 239/2025 (Crypto 16%, PFA CASS 72×, short-term rent 30%, luxury 0.9%, SRL capital RON 500/5,000, dividend gates, bank account/POS), OUG 89/2025 (Micro 1%, shareholder cumulation, IMCA 0.5%, e-Factura 5 working days, e-TVA reply repeal), OUG 8/2026 (cash-accounting VAT RON 5M/5.5M), OUG 29/2026 (end of agri/food floor 1 Jul 2026), Law 88/2026 (e-Factura exemptions), OUG 71/2025 (DAC8 15 Mar 2027), OMF 4164/2024 (EU 2023/2775 thresholds), Law 431/2023 (Pillar Two) | Cross-checked via PwC, EY, KPMG, Accace, Teaha, BPV Grigorescu |

---

## Independent Grok 4.7 Review Verification (2026-12-20)

All findings from the independent Grok 4.7 adversarial review have been incorporated and reconciled in this dossier:
- **Citation & Reduced VAT:** Replaced `OUG 22/2025` with **`OG 22/2025`** (*Ordonanța Guvernului*) everywhere; added conditional **9%** dwelling rate (`≤ 120 m²`, `≤ RON 600k`, advance agreement by 1 Aug 2025) extended through **30 Sep 2026** by **Law 161/2026** (ordinary new housing is 21%).
- **e-Factura Penalties & Specs (GEO 120/2021 Art. 13²):** Distinguished **15% of invoice total** (non-use) from **monthly late-upload fines** (>5 working days: RON 5k–10k large / 2.5k–5k medium / 1k–2.5k others); added Schematron **`ro16931-ubl-1.0.9`**, **CII 16B**, and **Law 88/2026** exemptions (CNP/farmers/cultural).
- **SRL Capital, Dividend Gates & Micro Breach:** Updated SRL minimum capital (**RON 500** new / **RON 5,000** prior turnover `> RON 400k`, Art. 183 20% legal reserve cap = **RON 1,000**), added **Law 239/2025** dividend distribution gates (cover losses/reserves, net assets ≥50%, no shareholder loans with quarterly dividends, RON 10k–200k fine), clarified micro-to-CIT breach applies from the **quarter** of crossing €100k (demo assumes full-year CIT payer), and added **OUG 89/2025** shareholder independent-activity cumulation & **Art. 47** linked-entity control check.
- **Additional Tax & Compliance Rules:** Added **IMCA adjusted base formula** (`0.5% × (VT − Vs − I − A)`), personal real-estate notary disposal tax (**Art. 111**: 3% ≤3 yrs / 1% >3 yrs), **DAC8** first CASP filing (**15 March 2027**, **OUG 71/2025**), **OUG 8/2026** cash-accounting ceiling (RON 5M Mar 2026 / RON 5.5M 2027), **D300 21 December** early due date, **investment gold 16%**, and **OUG 29/2026** end of agri/food wage floor (1 Jul 2026).
