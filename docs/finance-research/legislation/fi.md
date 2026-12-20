# Finland (FI) — 2026 Commercial & Personal Financial & Tax Legislation Dossier

> **Verification Date:** 2026-12-20
> **Tax Year Covered:** 2026 (with enacted 2027 reforms explicitly flagged)
> **Scope:** Nessie CFO & Finance statutory reference and implementation specification
> **Companion Country Skills:** [SKILL.md](../../platform-skills/finance-accounting-fi/SKILL.md) · [employment.md](../../platform-skills/finance-accounting-fi/employment.md)

---

## Key 2026 & Enacted 2027 Reforms at a Glance

Several headline rates and thresholds changed effective **1 January 2026**, and major corporate reforms were enacted in November 2026 for **1 January 2027**:

| Measure | Prior Rule (≤ 2025) | 2026 Rule (Effective 1 Jan 2026) | Enacted 2027 Rule (Effective 1 Jan 2027) |
| --- | --- | --- | --- |
| **Corporate Income Tax (*Yhteisövero*)** | 20.0% | **20.0%** | **18.0%** (HE 151/2026, signed 27 Nov 2026; applies to FYs **ending** in 2027) |
| **Non-resident WHT (dividends / interest / royalties)** | 20.0% *(inv. shares 15.0%)* | **20.0%** *(inv. shares 15.0%)* | **18.0%** *(investment shares **13.5%**; tracks CIT rate)* |
| **Business Tax Loss Carryforward** | 10 years | **25 years** (corporate entities & business partnerships from tax year 2026; *toiminimi*/agri/forestry stay 10 yrs) | **25 years** (pre-2026 losses stay 10 yrs) |
| **Reduced VAT (ALV) Rate** | 14.0% | **13.5%** *(now also includes Yle broadcasting)* | 13.5% |
| **VAT Small Business Threshold** | €15,000 (≤ 2024) | **€20,000** *(started 1 Jan 2025; *alarajahuojennus* repealed from 2025)* + EU SME €100k | €20,000 |
| **Intrastat EU Arrivals** | Mandatory above threshold | **Discontinued** (customs uses EU mirror microdata) | Discontinued (Dispatches threshold: €800,000) |
| **Top State Income Tax Rate** | ~44% (top combined ~57%) | **37.50%** > €52,100 (top combined ~52%, Act 1140/2025) | Check annual budget act |
| **Yle Broadcasting Tax Cap** | €163 (≤ 2024) | **€160** *(started 1 Jan 2025; 2.5% over €15,150)* | Check annual indexation |
| **Employee TyEL Pension Rate** | 7.15% (17–52, 63–67) / 8.65% (53–62) | **7.30% flat (all ages)** — age tiers abolished | Annual pension agreement |
| **YEL Pension Rate** | 24.10% / 25.60% (age-tiered) | **24.40% flat (all ages)**; **19.032%** (`0.244 × 0.78`) w/ 22% new-ent. discount *(+0.23% daily-allowance financing share)* | Annual confirmation |
| **Entrepreneur Deduction (*Yrittäjävähennys*)** | 5.0% | **5.0%** | **5.5%** |
| **Key Employee (*Avainhenkilö*) Flat Tax** | 32% | **25%** (max 84 mos; returning citizens max 60 mos) | 25% |
| **Inheritance / Gift Tax-Free Thresholds** | €20,000 / €4,999 (3 yrs) | **€30,000** / **€7,500** (3 yrs) | €30,000 / €7,500 |

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Attribute | Value / Detail |
| --- | --- |
| **Country Name** | Republic of Finland (*Suomen tasavalta* / *Republiken Finland*) |
| **ISO 3166-1 Codes** | Alpha-2: `FI` · Alpha-3: `FIN` · Numeric: `246` |
| **Currency** | Euro (`EUR`, `€`, ISO 4217 numeric `978`) |
| **Tax / Calendar Year** | Individuals: calendar year (`1 Jan – 31 Dec`). Companies: accounting period (*tilikausi*), normally 12 months (max 18 months on formation/change); calendar year most common. |
| **Tax Authority** | Finnish Tax Administration — **Verohallinto** ([vero.fi](https://www.vero.fi/en/)) |
| **Primary Tax Portal** | **OmaVero / MyTax** ([omavero.fi](https://www.vero.fi/en/e-file/mytax/)); batch/XML/CSV software portal: **Ilmoitin.fi** ([ilmoitin.fi](https://www.ilmoitin.fi/)) & M2M **ApitamoPKI** |
| **Payroll & Earnings Register** | **Tulorekisteri** / Incomes Register ([vero.fi/en/incomes-register](https://www.vero.fi/en/incomes-register/)) |
| **Trade Register & Filings** | Finnish Patent and Registration Office — **PRH** (*Patentti- ja rekisterihallitus*, [prh.fi](https://www.prh.fi/en/)) & joint portal [ytj.fi](https://www.ytj.fi/en/) |
| **Customs Authority** | Finnish Customs — **Tulli** ([tulli.fi](https://tulli.fi/en/)) |
| **Legal Gazette / Statute DB** | **Finlex** ([finlex.fi](https://www.finlex.fi/)) |

### Statutory Identifiers & Validation Regexes

| Identifier | Finnish Name | Format & Validation Regex | Checksum / Derivation |
| --- | --- | --- | --- |
| **Business ID** | *Y-tunnus* (*Yritys- ja yhteisötunnus*) | `NNNNNNN-C` <br> `^\d{7}-\d$` | **Modulo 11** on digits `d1..d7` with weights **`[7, 9, 10, 5, 8, 4, 2]`**. Remainder `0` → `C=0`; remainder `1` → invalid/unissued; else `C = 11 - remainder`. Example: Nokia Oyj `0112038-9` (`sum=57`, `57 mod 11 = 2`, `11-2 = 9`). |
| **VAT Number** | *ALV-numero* | `FINNNNNNNC` <br> `^FI\d{8}$` | Prefix `FI` + 8 digits of valid *Y-tunnus* with hyphen removed. Example: `FI01120389`. |
| **Personal Identity Code** | *Henkilötunnus (HETU)* | `DDMMYY[Marker]NNNC` <br> `^\d{6}[-+ABCDEFYXWVU]\d{3}[\dA-Z]$` | Post-**1 Jan 2023 DVV reform** century markers: <br>• `1800–1899`: `+` <br>• `1900–1999`: `-`, `Y`, `X`, `W`, `V`, `U` <br>• `2000–2099`: `A`, `B`, `C`, `D`, `E`, `F` <br>Individual number `NNN`: `002–899` regular (`900–999` temporary). Check char `C`: `(int(DDMMYY + NNN) mod 31)` indexed into `0123456789ABCDEFHJKLMNPRSTUVWXY` (excludes `G`, `I`, `O`, `Q`). *(Strictly verify calendar date validity in code.)* |
| **Peppol / E-Invoice ID** | *Verkkolaskuosoite* | `0216:0037<8-digit Y-tunnus>` (or OVT `0037<8-digit><optional 5-digit suffix>`) | Finnish State Treasury is the national Peppol Authority; `0216` scheme maps directly to *Y-tunnus* (no hyphen). |

### Special Fiscal Territory — Åland Islands (*Ahvenanmaa*)

- **Status:** Åland is part of Finland and the **EU Customs Union**, but is **OUTSIDE the EU VAT and excise duty territory** (VAT Directive **Art. 6(1)(d)**).
- **Åland Personal State Tax Scale (2026):** **0% / 6.36% / 17.61% / 20.61% / 24.86%** (same bracket edges as mainland; municipal taxes replace the 12.64% state base layer; **no Yle-vero**).
- **Tax Border Consequences:**
  - Moving goods between mainland Finland (or any other EU Member State) and Åland crosses a fiscal **tax border** (*veroraja*) and is treated as an **export / import**, NOT an intra-EU supply or acquisition.
  - Sales of goods from mainland Finland to Åland are zero-rated exports (0% VAT with proof of dispatch/export), and the recipient handles import procedures.
  - Imports from Åland into mainland Finland require a **national tax border declaration** with **Tulli** (even for small B2B/B2C shipments). VAT-registered importers self-assess and report import VAT in OmaVero (supported by customs release decisions).
  - Do **not** include Åland goods trade on the EU VAT Recapitulative Statement or Intrastat.
  - Separate local rules also apply to certain services connected to Åland; verify place-of-supply against [Vero Åland guidance](https://www.vero.fi/en/businesses-and-corporations/taxes-and-charges/vat/international-commerce/aland-islands-tax-border-and-importing-goods/).

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporate Income Tax (*Yhteisövero*)

- **Headline Rate:**
  - **2026:** **20.0% flat** on taxable income of limited liability companies (*Oy*, *Oyj*), cooperatives, and foreign entities' Finnish permanent establishments.
  - **Enacted 2027:** **18.0% flat** effective **1 January 2027** (Government Proposal **HE 151/2026**, passed by Parliament in November 2026, signed into law by the President on **27 November 2026**). **Key date rule:** Finland's tax year is the calendar year in which the accounting period **ENDS** — therefore a split accounting period **1 Jul 2026 – 30 Jun 2027** is tax year **2027** and is taxed at **18.0%**!
- **Filing & Payment:**
  - **Form 6B** (*Elinkeinotoiminnan veroilmoitus* for *Oy*/cooperatives) submitted electronically via **OmaVero** (or Ilmoitin.fi) **within 4 months of the end of the calendar month in which the financial year ends**. For a calendar-year FY ending 31 Dec 2026, due **30 April 2027**.
  - Advance taxes (*ennakkovero*) are paid monthly/periodically based on estimated profit; final tax balance is settled following assessment.
- **Tax Loss Carryforward:**
  - **Extended from 10 years to 25 years** (enacted under HE 151/2026) for **corporate entities and business partnerships** (*Oy*, *Oyj*, cooperatives, *Ay*, *Ky*) starting from **tax year 2026 onwards**. **Natural persons (*toiminimi*) and agriculture/forestry remain on the 10-year window.** Losses incurred in **2025 and earlier** remain subject to the legacy **10-year** expiry.
  - No loss carryback. Change-of-ownership restriction applies if >50% of shares change hands directly/indirectly (waivable by Vero dispensation).
- **R&D Additional Deductions (Combined Regime):**
  - **General Additional Deduction (permanent):** **50%** of qualifying internal R&D wage expenses and purchased R&D services. Range: **€5,000 min – €500,000 max** per tax year.
  - **Extra Additional Deduction (permanent):** An additional **45%** on the *increase* in qualifying R&D expenses compared to the preceding tax year. Cap: **€500,000 max** per tax year.
  - *(Note: A separate temporary **150%** additional deduction for R&D subcontracting with research organisations remains available for tax years **2021–2027**, capped at €500,000.)*
- **Group Contribution (*Konserniavustus*, Act 825/1986):**
  - Finland has no consolidated corporate tax return; profits/losses shift between group entities via deductible/taxable group contributions.
  - Conditions: **≥ 90% direct or indirect common ownership** held for the **entire financial year**; **matching FYE dates**; both entities taxed under Business Income Tax Act (*EVL*); recorded in statutory financial statements and declared symmetrically in the Group Companies schedule of **Form 6B**.
- **ATAD Interest Deduction Limitation (*EVL § 18a*):**
  - **De minimis threshold:** Net interest expenses fully deductible up to **€500,000** per tax year. If exceeded by even €1, *all* net interest becomes subject to the limitation.
  - **Third-party safe harbour:** Net interest owed to unrelated third parties is deductible up to **€3,000,000** even when total net interest exceeds €500,000.
  - **Percentage cap:** **25% of tax EBITD** (taxable profit/loss + net interest + tax depreciation + net group contributions). Excess non-deductible interest carries forward **indefinitely**.
  - **Exemptions:** Standalone entities (no group/associated entities/foreign PE) and consolidated **balance-sheet equity-ratio escape clause**.
- **OECD Pillar Two Global Minimum Tax (*Vähimmäisverolaki*):**
  - **15% minimum effective tax rate** for MNE/large domestic groups with consolidated annual revenue **≥ €750 million** in at least 2 of the preceding 4 fiscal years.
  - Enforces **QDMTT** (domestic top-up tax), **IIR**, and **UTPR**, with mandatory GloBE Information Return (GIR) filings.

### 2.2 Value Added Tax (*Arvonlisävero*, ALV)

| VAT Rate | Status (2026) | Typical Supplies |
| --- | --- | --- |
| **25.5%** | Standard (since 1 Sep 2024) | Most goods & services, SaaS, consulting, electronics, clothing, alcohol/tobacco (incl. **restaurant alcohol & tobacco**), construction, cosmetics. |
| **13.5%** | Reduced (cut from **14.0%** on **1 Jan 2026**) | Foodstuffs, restaurant/catering services (**excl. alcohol & tobacco → 25.5%**), animal feed, books, medicines, **sanitary protection, baby diapers**, passenger transport, hotel/accommodation, **sports facilities**, **performers' fees**, cultural/entertainment/sporting event admissions, and **public broadcasting services (Yle — moved from 10% → 13.5% on 1 Jan 2026)**. |
| **10.0%** | Super-reduced | **Newspapers & magazines only** (print & digital). |
| **0.0%** | Zero-rated (with input credit) | Exports outside the EU (incl. goods to **Åland Islands**), intra-EU B2B supplies of goods/services (reverse charge), international transport, exempt investment gold. |
| **Exempt** | Outside VAT / no input credit | Healthcare & medical services, financial & insurance services, basic education, residential real estate sales/leasing (opt-in exists for commercial leasing). |

- **Registration & EU SME Threshold:**
  - **Domestic threshold:** **€20,000 per calendar year** (raised from €15,000 on 1 Jan 2025; measured on calendar-year turnover, not rolling 12 months). **Small-business VAT relief (*alarajahuojennus*) was repealed effective 1 Jan 2025.** Once exceeded, registration and VAT liability start from the **exact date** the €20,000 threshold is breached (no longer retroactive to €0).
  - **EU SME Cross-Border Scheme:** Eligible Finnish small businesses may supply VAT-exempt in other participating EU Member States (and vice versa) provided total EU-wide annual turnover does not exceed **€100,000** and the local Member State threshold is respected.
- **Tax Periods & OmaVero Deadlines:**
  - **Monthly** (default): return & payment due on the **12th of the second following month** (e.g., Jan 2026 due 12 Mar 2026; shifted to next business day on weekends/public holidays).
  - **Quarterly** (eligible if annual turnover ≤ **€100,000**): due on the **12th of the second month after the quarter**.
  - **Annual** (eligible if annual turnover ≤ **€30,000**): due on the **last day of February** of the following year (e.g., FY 2026 due 28 Feb 2027, next business day if weekend).
  - Nil returns are mandatory for ordinary VAT-registered businesses.
  - **Error corrections:** Normally require a full replacement return for the original period. Minor errors changing tax by **at most €500** may be adjusted in a subsequent period under Vero's simplified timing rule.
- **EU VAT Recapitulative Statement (*ALV-yhteenvetoilmoitus*):**
  - Electronic and **monthly**, due by the **20th of the month following the supply**, even if the business files domestic VAT quarterly/annually.
- **Intrastat (2026 Update — Tulli):**
  - **Arrivals (EU imports): Discontinued from statistical year 2026** (final return was Dec 2025, due 16 Jan 2026). Finnish Customs compiles import statistics from EU Member States' export microdata.
  - **Dispatches (EU exports):** Mandatory monthly reporting if annual dispatches exceed **€800,000**.
- **Foreign-Currency VAT Conversion (VAT Act §§ 15, 16, 80a):**
  - Convert foreign-currency invoice amounts to EUR using the latest exchange rate published by a **commercial bank** or the **European Central Bank (ECB)** valid at the time the VAT liability arises (delivery/service date, or invoice/payment date under the applicable timing basis). For non-EU customs imports, use **Tulli's** confirmed monthly customs exchange rate.
- **Payment-Basis (Cash Accounting) VAT:** Available optionally for businesses with annual turnover ≤ **€500,000**; retain settlement date and allocation on every line.

### 2.3 Withholding Taxes (Non-Residents, *Lähdevero*)

| Payment Type | Statutory Domestic Rate (2026) | Enacted 2027 | Treaty / EU Relief |
| --- | --- | --- | --- |
| **Dividends — Foreign Corporate Entity** | **20.0%** | **18.0%** *(investment shares **15% → 13.5%**)* | **0%** under **EU Parent-Subsidiary Directive** (≥ 10% direct holding) or equivalent EU/EEA tax-exemption rule; treaty rates typically **0%–15%**. |
| **Dividends — Foreign Individual** | **30.0%** | 30.0% | Treaty rates typically **15%** (0%–15% depending on DTA). |
| **Dividends — Nominee-Registered Shares (unknown owner)** | **35.0%** | 35.0% | Relief at source available via authorised intermediary/custodian (Trace/AI model); else reclaim. |
| **Royalties** | **20.0%** (corporate) / 30.0% (individual) | **18.0%** (corp) | **0%** under **EU Interest & Royalties Directive** (≥ 25% associated holding); treaties frequently reduce to **0%, 5%, or 10%**. |
| **Interest (general non-resident / statutory WHT)** | Generally **0%** exempt *(where non-exempt corp WHT: **20.0%**)* | **0%** exempt *(corp WHT: **18.0%**)* | Statutory exemption for most arm's-length cross-border interest (bonds/loans/bank deposits); non-exempt corporate interest/royalties/dividends track CIT 20%→18% in 2027. |

### 2.4 Local & Transaction Taxes

- **Transfer Tax (*Varainsiirtovero*):** Paid by the **buyer** via OmaVero (deadline: within **2 months** of signing the purchase agreement for shares/securities; 6 months for real estate prior to title registration):
  - **Real estate** (land, buildings, houses): **3.0%**
  - **Housing company shares (*asunto-osake*) & real estate company shares (*kiinteistöosake*)**: **1.5%** of the **debt-free price** (*velaton hinta*, incl. allocable company loan)
  - **Other unlisted securities** (e.g., *Oy* shares outside a stock exchange): **1.5%** *(exchange-traded securities are exempt)*
  - *(Note: The historic first-time buyer transfer tax exemption was repealed for contracts signed from 2024 onwards.)*
- **Property Tax (*Kiinteistövero*):** Annual municipal tax levied on owners of land and buildings based on taxable value (*verotusarvo*). Set annually by municipalities within statutory ranges:
  - General land rate: typically **1.30%–2.00%**
  - Permanent residential buildings: typically **0.41%–1.00%**
  - Unbuilt residential plots: up to **2.00%–6.00%**
  - Paid in instalments (typically Aug–Feb) per Vero's spring tax assessment decision.

### 2.5 Statutory Accounting, Audit & Retention

- **Governing Statute:** Finnish Accounting Act (*Kirjanpitolaki*, **1336/1997**), amended by **Act 605/2024** implementing **EU Delegated Directive (EU) 2023/2775** (applicable to financial years starting on/after **1 Jan 2025**).

| Size Category (*Kirjanpitolaki* Ch. 1) | Balance Sheet Total | Net Turnover | Avg. Employees | Threshold Rule (2 consecutive FYs) |
| --- | --- | --- | --- | --- |
| **Micro-undertaking** (*Mikroyritys*) | ≤ €450,000 | ≤ €900,000 | ≤ 10 | Exceeds **at most 1** limit |
| **Small undertaking** (*Pienyritys*) | ≤ €7,500,000 | ≤ €15,000,000 | ≤ 50 | Exceeds **at most 1** limit |
| **Medium-sized** (*Keskikokoinen*) | Between small & large | Between small & large | Between small & large | Exceeds small, max 1 large limit |
| **Large undertaking** (*Suuryritys*) | **> €25,000,000** | **> €50,000,000** | **> 250** | Exceeds **at least 2** limits |

- **Statutory Audit Exemption (*Tilintarkastuslaki* § 2.2 — distinct from EU size categories):** An *Oy* is exempt from appointing a statutory auditor if **at most 1** of the following 3 limits is exceeded in *both* the current and preceding FY:
  - Balance sheet total: **€100,000**
  - Net turnover: **€200,000**
  - Average employees: **3**
  - *(Holding companies, public companies, and articles/minority-shareholder mandates remain subject to audit regardless.)*
- **PRH Financial Statements Filing (*Tilinpäätös*):**
  - **Deadline:** Within **8 months** of FYE (AGM adopts within **6 months**; file via [ytj.fi](https://www.ytj.fi/en/) within 2 months of AGM; e.g., FY 2026 due **31 August 2027**). Applies even to dormant companies.
  - **Late fees:** **€150** (≤ 2 mos late), **€300** (2–4 mos), **€600** (> 4 mos); doubled for repeat offences or *Oyj*.
  - **Digital format:** Electronic filing via ytj.fi (free on time); PRH supports/transitions structured **iXBRL / XBRL** digital financial statements mapped to Finnish taxonomy tags.
- **Statutory Retention (*Kirjanpitolaki* Ch. 2 § 10):**
  - **10 years** from FYE: annual financial statements, ledgers/books, chart of accounts, list of books & materials.
  - **6 years** from the end of the **calendar year** in which the FY ended: vouchers (*tositteet*), invoices, transaction correspondence, and supporting records.

### 2.6 E-Invoicing & Electronic Tax Filing

- **B2G & B2B Legal Framework — Act 241/2019 (*Laki hankintayksiköiden ja elinkeinonharjoittajien sähköisestä laskutuksesta*):**
  - Finland uses a **"right to demand"** model (no universal clearance mandate).
  - **B2G:** Mandatory structured e-invoicing to Finnish state/contracting authorities (Peppol BIS Billing 3.0 / Finvoice 3.0 / TEAPPSXML 3.0; State Treasury is Peppol Authority).
  - **B2B (Section 4):** Any buyer whose financial-year turnover exceeds **€10,000** has the legal right to demand a structured **EN 16931**-compliant e-invoice. PDF/email attachments **do not qualify**.
  - **Supported structured formats:** **Finvoice 3.0**, **TEAPPSXML 3.0**, **Peppol BIS Billing 3.0**.
- **Tax Filing Exports:**
  - Interactive filing & periodic VAT/CIT returns: **OmaVero**.
  - Batch software filing & schema validation (*TaMo* checks): **Ilmoitin.fi** (and M2M **ApitamoPKI**).
  - Formats: **UTF-8 XML** (schema-validated per *tietuekuvaus*, used for Form 6B, CRS/DAC2, CbCR, DAC8/CARF) and **semicolon-delimited (`;`) UTF-8 CSV** (comma is the decimal separator in Finland; Vero also publishes `.xlsm` templates for specific flows).

---

## 3. Personal Taxes

### 3.1 Tax Residency

- **Unlimited Tax Liability (Worldwide Income):** Triggered if the individual has a **permanent home** (*vakituinen asunto*) in Finland, **OR** stays in Finland continuously for **more than 6 months** (temporary trips abroad do not break continuity).
- **Three-Year Rule (*Kolmen vuoden sääntö*) for Finnish Citizens:** Departing Finnish nationals remain tax residents for the **exit year plus the following 3 calendar years** unless they prove to Vero that no essential ties remain (available home, family in Finland, Finnish real property other than summer cottage, Kela coverage, active Finnish business/work). Foreign nationals generally exit residency immediately upon departure.
- **Six-Month Foreign Work Rule:** Finnish residents working abroad continuously for ≥ 6 months may exempt foreign wage income under strict visit-day caps (≤ 6 days/month in Finland on average).

### 3.2 Personal Income Tax (PIT — 2026)

#### Progressive State Income Tax Scale (*Valtion tuloveroasteikko*, Act 1140/2025)

| Taxable Earned Income (€) | Tax at Lower Limit (€) | Marginal Rate on Excess (%) |
| --- | --- | --- |
| **0 – 22,000** | €0.00 | **12.64%** |
| **22,000 – 32,600** | €2,780.80 | **19.00%** |
| **32,600 – 40,100** | €4,794.80 | **30.25%** |
| **40,100 – 52,100** | €7,063.55 | **33.25%** |
| **Over 52,100** | €11,053.55 | **37.50%** |

> **2026 Top Marginal Tax Cap:** The 2026 state top rate of **37.50%** (paired with municipal tax, health, and social contributions) brings Finland's highest combined marginal rate on earned income down to roughly **~52%** (from ~57% previously).

#### Municipal, Church & Yle Taxes (2026)

- **Municipal Tax (*Kunnallisvero*):** Flat rate on taxable earned income set per municipality.
  - **2026 Range:** **4.70%** (Kauniainen) to **10.90%** (highest municipalities).
  - **2026 Weighted Mainland Average:** **7.57%** (Helsinki: **5.30%**).
- **Church Tax (*Kirkollisvero*):** Members of the Evangelical Lutheran or Orthodox churches only (as of 1 Jan). Typically **1.00%–2.00%** (national average ~**1.38%–1.40%**; Helsinki Evangelical Lutheran: **1.00%**, Orthodox ~**1.80%**). Non-members pay **0%**.
- **Yle Broadcasting Tax (*Yle-vero*):** **2.5%** of net earned + capital income exceeding **€15,150**, capped at **€160/year** for 2026 *(reached at €21,550 net income; prior cap was €163)*.

#### Key Earned-Income Deductions & Credits (2026)

- **Income-Production Deduction (*Tulonhankkimisvähennys*):** Automatic **€750** flat deduction from wage income (higher actual expenses claimable).
- **Mandatory Employee Social Contributions:** TyEL (7.30%), Unemployment Insurance (0.89%), and Daily Allowance (0.88%) are **deductible** from gross earned income (*sairaanhoitomaksu* 1.10% is NOT deductible).
- **Basic Deduction (*Perusvähennys*):** Max **€4,265** (from net earned income after other deductions); phased out by **18%** on excess over €4,265 (zero above **~€27,959**).
- **Earned Income Tax Credit (*Työtulovähennys*):** **18%** of qualifying work income, max **€3,430** (**€4,630** if aged 65+ before 2026; **2027 enacted caps: €3,660 / €4,860 65+**). Reduced by **2.00%** of net earned income (*puhdas ansiotulo*) exceeding **€35,000** **up to €50,550 only** — the taper stops at €50,550 (max reduction **€311**, leaving a permanent **€3,119** credit floor at higher incomes). Child boost: **+€105 per underage child** (doubled for single parents). Applied against state tax first, then proportionally against municipal tax, **health-care contribution (*sairaanhoitomaksu*)**, and church tax *(not daily allowance)*.
- **Pre-Filled Tax Return (*Esitäytetty veroilmoitus*):** Released in **OmaVero** in **March**; individual correction/submission deadlines fall in **April–May** (no action needed if pre-filled data is complete and accurate).

### 3.3 Self-Employed (*Toiminimi / Yksityinen elinkeinonharjoittaja*)

- **Tax Return:** Form 5 (*Elinkeinotoiminnan veroilmoitus*) submitted via OmaVero in **April** (usually early April).
- **Entrepreneur Deduction (*Yrittäjävähennys*):** Automatic **5.0%** deduction of net business profit (after prior-year losses) for **2026** (**5.5%** enacted for **2027**). Also applies to general/limited partnership (*Ay*/*Ky*) partners; excludes *Oy*.
- **Capital/Earned Income Split:** After the 5% deduction, profit up to **20%** of net business assets (optional election: 10% or 0%) is taxed as **capital income** (30%/34%); remainder is taxed as **earned income** (progressive PIT).
- **YEL Pension Insurance (*Yrittäjän eläkevakuutus*, 2026):**
  - **Rate:** **24.40%** flat of confirmed YEL income (age-based tiers abolished for 2026).
  - **New Entrepreneur Discount:** **22%** reduction for the first **48 months (4 years)** → effective rate **19.032%** (`0.244 × 0.78`).
  - **Daily-Allowance Financing Share (self-employed):** YEL-insured entrepreneurs also pay an additional **+0.23%** daily-allowance (*päivärahamaksu*) financing share on top of the standard rate when insured earned income reaches the threshold.
  - **Compulsory Minimum Threshold:** **€9,423.09 / year** (~€785/month).
  - **Deductibility:** 100% tax-deductible (personally or by spouse/company).

### 3.4 Employment & Social Security Contributions (2026)

> Note: Finland has **no national statutory minimum wage**; minimums derive from generally binding collective agreements (*työehtosopimus / TES*). Regular hours max 8 h/day, 40 h/week.

| Contribution | Employer Share (2026) | Employee Share (2026) | Notes / Thresholds |
| --- | --- | --- | --- |
| **TyEL Pension** (ages 17–68) | **17.10% avg** *(unadjusted small-contract base: 17.55%; total contract rate: 24.85%)* | **7.30% flat (all ages)** | Age-based employee tiers abolished in 2026. Temporary employer total rate: **25.85%** (no permanent staff & payroll < €10,272 / 6 mos). |
| **Unemployment Insurance** (*Työttömyysvakuutus*, ages 18–64) | **0.31%** up to **€2,509,500** payroll; **1.23%** above | **0.89%** *(part-owner: 0.39%)* | Collected by Employment Fund (*Työllisyysrahasto*); part-owner employer rate is 0.31%. |
| **Health / Sickness Insurance** (*Sairausvakuutusmaksu*) | **1.91%** | **1.10%** health care + **0.88%** daily allowance = **1.98%** | Daily allowance is **0.00%** if annual wage/earned income < **€17,255**. |
| **Workers' Compensation** (*Työtapaturma- ja ammattitautivakuutus*) | **~0.48% avg** (risk/industry dependent) | — | Mandatory private policy. |
| **Group Life Insurance** (*Ryhmähenkivakuutus*) | **~0.053% avg** | — | Bundled with workers' compensation policy. |
| **Total Typical Payroll Load** | **~19.85%** *(range ~19.4%–21%+)* | **~10.17%** *(incl. 1.98% health; **8.19%** excl. both health care 1.10% & daily allowance 0.88%)* | Health care (1.10%) + daily allowance (0.88%) collected via tax-card withholding. |

- **Tulorekisteri (Incomes Register) Reporting Deadlines:**
  - **Earnings Payment Report** (pay, tax withheld, pension/insurance codes): within **5 calendar days** of each payment date.
  - **Employer's Separate Monthly Report** (*Työnantajan erillisilmoitus*, incl. employer health insurance contribution total & nil months for regular employers): by the **5th day of the following month**.
  - **Corrections:** Replacement report referencing original record ID (certain key ID/date changes require cancellation + new report).

### 3.5 Investments, Unlisted Dividends, CGT & Crypto

- **Capital Income Tax (*Pääomatulovero*):** **30%** on taxable capital income up to **€30,000 / year**; **34%** on excess over €30,000.
- **Listed Company Dividends:** **85%** taxable capital income / **15%** tax-exempt (effective **25.5%** / **28.9%**).
- **Unlisted Company (*Oy*) Dividends:** Based on **8% of the share's mathematical value** (*matemaattinen arvo*, prior FY net assets per share):
  - **≤ 8% yield, total dividends ≤ €150,000/yr:** **25%** taxable capital income / **75%** tax-exempt → effective rate **7.50%** (at 30% CIT/cap bracket) or **8.50%** (at 34%). Company withholds **7.5%** at source.
  - **≤ 8% yield, portion > €150,000/yr:** **85%** taxable capital income / **15%** tax-exempt (company withholds **28%** on excess).
  - **> 8% yield:** **75%** taxable **earned income** (progressive PIT) / **25%** tax-exempt.
- **Equity Savings Account (*Osakesäästötili*, OST):** Maximum deposit cap **€100,000** (raised from €50,000). Dividends and trades compound tax-deferred; **30% / 34%** capital tax triggered proportionally on net gains **upon withdrawal**.
- **Capital Gains Tax (CGT) & Crypto (DAC8 / CARF):**
  - Taxed as capital income (**30%** up to €30,000 / **34%** above). Default **FIFO** cost basis; alternative deemed acquisition cost (*hankintameno-olettama*): 20% (held < 10 yrs) or 40% (held ≥ 10 yrs).
  - **DAC8 / CARF (effective 1 Jan 2026):** Crypto-asset service providers collect user identity and transaction data from 2026 onwards; first annual CARF/DAC8 reports to Vero are due in **2027**. Crypto remains taxable under existing capital income rules.
- **Primary Residence Exemption (*Oman asunnon verovapaa myynti*):** 100% CGT-exempt if owned **≥ 2 years** AND used continuously as the owner's or family's permanent home for **≥ 2 years** during ownership.

### 3.6 Wealth, Inheritance & Gift Tax (2026 Reform)

- **Net Wealth Tax:** **None** (abolished in 2006).
- **Inheritance & Gift Tax (*Perintö- ja lahjavero*, effective 1 Jan 2026):**
  - **Tax-free thresholds raised on 1 Jan 2026:**
    - **Inheritance tax:** **< €30,000** tax-free (raised from €20,000). If share ≥ €30,000, tax applies to the **full value**. Key estate deductions: **spouse deduction (*puolisovähennys*) €90,000** and **minor-child deduction (*alaikäisyysvähennys*) €60,000**.
    - **Gift tax:** **< €7,500** per donor/recipient in any **3-year rolling window** tax-free (raised from €4,999). If total ≥ €7,500, tax applies to the **full value**.
  - **Tax Class I:** Spouse, direct descendants/ascendants, stepchildren/stepparents. **Tax Class II:** Siblings, other relatives, non-relatives.

**2026 Inheritance Tax Scale (*Perintöveroasteikko*):**

| Share of Inheritance (€) | Class I Base Tax (€) | Class I Excess (%) | Class II Base Tax (€) | Class II Excess (%) |
| --- | --- | --- | --- | --- |
| **30,000 – 40,000** | €100 | **7%** | €100 | **19%** |
| **40,000 – 60,000** | €800 | **10%** | €2,000 | **25%** |
| **60,000 – 200,000** | €2,800 | **13%** | €7,000 | **29%** |
| **200,000 – 1,000,000** | €21,000 | **16%** | €47,600 | **31%** |
| **Over 1,000,000** | €149,000 | **19%** | €295,600 | **33%** |

**2026 Gift Tax Scale (*Lahjaveroasteikko*):**

| Gift Value (3-yr agg., €) | Class I Base Tax (€) | Class I Excess (%) | Class II Base Tax (€) | Class II Excess (%) |
| --- | --- | --- | --- | --- |
| **7,500 – 25,000** | €100 | **8%** | €100 | **19%** |
| **25,000 – 55,000** | €1,500 | **10%** | €3,425 | **25%** |
| **55,000 – 200,000** | €4,500 | **12%** | €10,925 | **29%** |
| **200,000 – 1,000,000** | €21,900 | **15%** | €52,975 | **31%** |
| **Over 1,000,000** | €141,900 | **17%** | €300,975 | **33%** |

### 3.7 Expat / Key Employee Regime (*Avainhenkilölaki*)

- **2026 Flat Tax-at-Source Rate:** **25.0%** (cut from **32.0%** effective **1 January 2026**). Replaces state, municipal, church, and Yle taxes on qualifying salary; normal social security applies separately if covered in Finland.
- **Maximum Duration:** **84 months (7 years)** for qualifying foreign key employees; up to **60 months (5 years)** for qualifying returning Finnish citizens.
- **Eligibility Requirements:**
  - Becomes a Finnish tax resident at the start of employment.
  - Not a Finnish tax resident during the preceding **5 calendar years**.
  - Minimum cash salary **€5,800 / month** (excluding fringe benefits).
  - Work requires special expertise (statutory exception for higher-education teachers/researchers).
  - Application filed with Vero **within 90 days** of starting work.

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 `FiCountryFinanceHandler` Parameter Table

| Key / Parameter | 2026 Value | Notes / 2027 Hook |
| --- | --- | --- |
| `countryCode` | `"FI"` | ISO 3166-1 alpha-2 |
| `currency` | `"EUR"` | ECB / commercial bank FX for VAT conversion; Tulli FX for customs imports |
| `specialTaxTerritories` | `["AX"]` (Åland Islands) | Outside EU VAT/excise territory → route goods as export/import (`0%` / Tulli customs) |
| `businessIdRegex` | `/^\d{7}-\d$/` | *Y-tunnus*; validate Mod-11 weights `[7, 9, 10, 5, 8, 4, 2]` (rem `1` = invalid) |
| `vatIdRegex` | `/^FI\d{8}$/` | *ALV-numero*; strip hyphen from valid *Y-tunnus* and prepend `FI` |
| `personalIdRegex` | `/^\d{6}[-+ABCDEFYXWVU]\d{3}[\dA-Z]$/` | *HETU* incl. 2023+ DVV markers; enforce calendar date + Mod-31 check char |
| `citRate` | `0.20` (2026) | Switch to **`0.18`** for **accounting periods ending in tax year `>= 2027`** (e.g. `2026-07-01`–`2027-06-30` → 18%; HE 151/2026) |
| `lossCarryforwardYears` | `25` (corp/partnerships from FY 2026) | Keep `10` on loss buckets tagged `taxYear <= 2025`, and always `10` for *toiminimi*/agri/forestry |
| `vatRates` | `{ standard: 0.255, reduced1: 0.135, reduced2: 0.10, zero: 0.0 }` | Effective `2026-01-01` (`reduced1` covers Yle from 2026; `reduced2` = newspapers/magazines only) |
| `vatThresholdAnnualEur` | `20000` | Calendar year (from 2025; *alarajahuojennus* repealed); EU SME cross-border cap `100000` |
| `vatFilingSchedule` | `monthly` (default), `quarterly` (≤ €100k), `annual` (≤ €30k) | Monthly/quarterly due **12th of M+2**; annual due **last day of Feb Y+1** |
| `euRecapStatementDueDay` | `20` (monthly, M+1) | Mandatory monthly even when domestic VAT is quarterly |
| `intrastatArrivalsEnabled` | `false` (from 2026) | Dispatches threshold: `800000` EUR/yr |
| `form6bDeadlineMonths` | `4` (from end of FYE month) | PRH financial statements: `8` months from FYE |
| `retentionYears` | `{ booksAndStatements: 10, vouchers: 6 }` | Vouchers counted from end of calendar year of FYE |
| `pitStateBrackets2026` | `[[0, 0, 0.1264], [22000, 2780.80, 0.19], [32600, 4794.80, 0.3025], [40100, 7063.55, 0.3325], [52100, 11053.55, 0.375]]` | Act 1140/2025; Åland scale: `[0, 0.0636, 0.1761, 0.2061, 0.2486]` (no Yle-vero) |
| `pitMunicipalAvg2026` | `0.0757` (range `0.047–0.109`; Helsinki `0.053`) | Configurable per municipality code |
| `pitDeductions2026` | `{ incomeProduction: 750, basicMax: 4265, basicTaper: 0.18, earnedCreditRate: 0.18, earnedCreditMax: 3430, earnedCreditMax65Plus: 4630, earnedCreditMax2027: 3660, earnedCreditMax65Plus2027: 4860, earnedCreditTaperStart: 35000, earnedCreditTaperEnd: 50550, earnedCreditTaperRate: 0.02 }` | Credit floors at `3119` above `50550`; child boost `105` EUR/child (`210` single parent); spills to municipal + *sairaanhoitomaksu* + church |
| `yleTax2026` | `{ threshold: 15150, rate: 0.025, maxEur: 160 }` | €160 cap started 2025 (disabled in Åland) |
| `capitalIncomeTax` | `{ base: 0.30, upper: 0.34, threshold: 30000 }` | OST deposit cap `100000` |
| `unlistedDividendRule` | `{ yieldLimit: 0.08, capEur: 150000, taxableShareUnder: 0.25, whtUnder: 0.075, taxableShareOver: 0.85, whtOver: 0.28, excessEarnedTaxableShare: 0.75 }` | Effective `7.5%` on ≤ 8% yield, ≤ €150k |
| `payrollRates2026` | `{ tyelEmp: 0.073, tyelErAvg: 0.171, tyelErBase: 0.1755, uiEmp: 0.0089, uiErLow: 0.0031, uiErHigh: 0.0123, uiThreshold: 2509500, healthEr: 0.0191, healthCareEmp: 0.011, dailyAllowanceEmp: 0.0088, dailyAllowanceMinWage: 17255, accidentAvg: 0.0048, groupLifeAvg: 0.00053 }` | `tyelEmp` unified all ages in 2026 |
| `yelRates2026` | `{ rate: 0.244, newDiscount: 0.22, newRate: 0.19032, dailyAllowanceAddOn: 0.0023, minIncome: 9423.09 }` | 48-month new entrepreneur discount (`0.244 × 0.78`) |
| `entrepreneurDeduction` | `0.05` (2026) | Switch to **`0.055`** for tax years `>= 2027` |
| `keyEmployeeRegime2026` | `{ rate: 0.25, maxMonthsForeign: 84, maxMonthsReturning: 60, minMonthlyCashEur: 5800 }` | File within 90 days |
| `inheritanceGift2026` | `{ inheritanceMinTaxable: 30000, spouseDeduction: 90000, minorChildDeduction: 60000, giftMinTaxable3Yr: 7500 }` | Full-value cliffs |
| `wht2027` | `{ corporateStandard: 0.18, investmentShares: 0.135 }` | Reduced from `0.20` / `0.15` in 2027 |
| `eInvoiceDialects` | `["finvoice-3.0", "teappsxml-3.0", "peppol-bis-3.0"]` | EN 16931; B2B demand right > €10,000 turnover |
| `taxExportDialects` | `["ilmoitin-xml-utf8", "ilmoitin-csv-semicolon-utf8", "tulorekisteri-xml"]` | Separate report due 5th of M+1; earnings report +5 calendar days |

### 4.2 Complete 2026 Worked Demo Scenario (Finnish *Oy*, Helsinki)

**Assumptions:**
- Entity: Finnish software consultancy *Oy* (calendar FY 2026: `2026-01-01`–`2026-12-31`), **Helsinki** (`kunnallisvero` **5.30%**, no church tax), monthly OmaVero VAT payer, average 2026 TyEL contract employer.
- Revenue (excl. VAT): **€200,000.00** domestic B2B services @ **25.5% ALV**.
- Deductible VAT-able domestic purchases (excl. VAT): **€25,000.00** @ **25.5% ALV** (+ **€10,279.38** non-VAT operating expenses, e.g., depreciation/bank/insurance).
- **1 Employee** (non-owner, age 35, no children, Helsinki): gross annual salary **€54,000.00** (**€4,500.00/mo**).
- Shareholder holds shares with a mathematical value of **€300,000.00** at start of 2026 and distributes an **8% dividend (€24,000.00)** from after-tax profit.

#### A. VAT (ALV) Calculation — OmaVero

| Line | Net Base (€) | Rate | VAT (€) |
| --- | --- | --- | --- |
| Output VAT — Domestic B2B Sales | €200,000.00 | 25.5% | **+€51,000.00** |
| Input VAT — Deductible Domestic Purchases | €25,000.00 | 25.5% | **−€6,375.00** |
| **Net ALV Payable to Vero** | — | — | **€44,625.00** |

*(Invoiced gross sales: €251,000.00. Each monthly period due on the 12th of M+2.)*

#### B. Employer Payroll Cost & Tulorekisteri

| Component | Rate (2026) | Annual (€) | Monthly (€) |
| --- | --- | --- | --- |
| Gross Salary | 100.000% | €54,000.00 | €4,500.00 |
| Employer TyEL (2026 net avg; unadjusted base 17.55% = €9,477.00) | 17.100% | €9,234.00 | €769.50 |
| Employer Health Insurance (*sairausvakuutusmaksu*) | 1.910% | €1,031.40 | €85.95 |
| Employer Unemployment Insurance (< €2,509,500 payroll) | 0.310% | €167.40 | €13.95 |
| Workers' Compensation (*työtapaturmavakuutus*, 2026 avg) | 0.480% | €259.20 | €21.60 |
| Group Life Insurance (*ryhmähenkivakuutus*, 2026 avg) | 0.053% | €28.62 | €2.39 |
| **Total Employer On-Costs** | **19.853%** | **€10,720.62** | **€893.39** |
| **Total Employment Cost to Oy** | **119.853%** | **€64,720.62** | **€5,393.39** |

#### C. Corporate Profit & Income Tax (*Yhteisövero*)

| Line | Amount (€) |
| --- | --- |
| Revenue (excl. VAT) | €200,000.00 |
| Less: Total Employment Cost (gross + on-costs) | −€64,720.62 |
| Less: Other Operating Expenses (€25,000.00 VAT-able + €10,279.38 non-VAT) | −€35,279.38 |
| **Profit Before Corporate Income Tax (PBT)** | **€100,000.00** |
| **Corporate Income Tax (2026: 20.0%)** *(due via Form 6B by 30 Apr 2027)* | **−€20,000.00** |
| **Net Profit After Tax (retained equity increase)** | **€80,000.00** |

*(Enacted 2027 comparison: at **18.0%** CIT, tax on €100,000.00 drops to **€18,000.00**, leaving **€82,000.00**.)*

#### D. Employee Personal Income Tax (PIT) & Net Pay (2026, Helsinki)

| Line | Calculation | Amount (€) |
| --- | --- | --- |
| **Gross Annual Salary** | | **€54,000.00** |
| Employee TyEL (unified 2026 rate) | €54,000.00 × 7.30% | −€3,942.00 |
| Employee Unemployment Insurance | €54,000.00 × 0.89% | −€480.60 |
| Employee Health Daily Allowance (≥ €17,255) | €54,000.00 × 0.88% | −€475.20 |
| **Total Deductible Mandatory Social Contributions** | | **−€4,897.80** |
| Income-Production Deduction (*tulonhankkimisvähennys*) | Standard automatic | −€750.00 |
| **Net / Taxable Earned Income (*puhdas ansiotulo*)** | `€54,000.00 − €4,897.80 − €750.00` | **€48,352.20** |
| Basic Deduction (*perusvähennys*) | Phase-out > €27,959 | €0.00 |
| Gross State Income Tax (bracket €40,100–€52,100) | `€7,063.55 + (€48,352.20 − €40,100.00) × 33.25%` | €9,807.41 |
| Earned Income Tax Credit (*työtulovähennys*) | `min(€54,000 × 18%, €3,430) − (€48,352.20 − €35,000) × 2%` | −€3,162.96 |
| **Net State Income Tax** | `€9,807.41 − €3,162.96` | **€6,644.45** |
| **Municipal Tax — Helsinki (5.30%)** *(note: 7.57% national avg = €3,660.26)* | `€48,352.20 × 5.30%` | **€2,562.67** |
| **Church Tax (non-member)** | `0.00%` | **€0.00** |
| **Health Care Contribution (*sairaanhoitomaksu*, 1.10%)** | `€48,352.20 × 1.10%` | **€531.87** |
| **Yle Broadcasting Tax (2026 cap)** | `min((€48,352.20 − €15,150) × 2.5%, €160)` | **€160.00** |
| **Total Income Tax + Health Care + Yle** *(Vero tax-card total incl. €475.20 daily allowance = €10,374.19)* | | **€9,898.99** |
| **Total All Employee Deductions (Taxes + Social Contributions)** | `€9,898.99 + €4,897.80` (**27.40%**) | **€14,796.79** |
| **Employee Net Take-Home Pay** | `€54,000.00 − €14,796.79` | **€39,203.21** (**€3,266.93/mo**) |

#### E. Unlisted *Oy* Dividend Distribution (7.5% Effective Rate)

| Line | Calculation | Amount (€) |
| --- | --- | --- |
| Share Mathematical Value | Given equity base | €300,000.00 |
| 8% Capital-Income Dividend Threshold | `€300,000.00 × 8%` (≤ €150,000 cap) | €24,000.00 |
| **Gross Dividend Distributed** | Paid out of €80,000 after-tax profit | **€24,000.00** |
| Tax-Exempt Portion (75%) | `€24,000.00 × 75%` | €18,000.00 |
| Taxable Capital Income (25%) | `€24,000.00 × 25%` | €6,000.00 |
| **Personal Capital Tax / Source Withholding (7.5%)** | `€6,000.00 × 30%` (within €30k cap) | **−€1,800.00** |
| **Net Dividend Received by Shareholder** | `€24,000.00 − €1,800.00` | **€22,200.00** |
| **Combined Effective Tax (Pre-Tax Slice €30,000)** | `(€6,000 CIT + €1,800 PIT) / €30,000` | **26.00%** *(2027 at 18% CIT: **24.15%**)* |

---

## 5. Official Sources & Verification Date

**Verified on:** `2026-12-20`

- **Verohallinto (Finnish Tax Administration)**
  - Corporate income tax rate (20% in 2026 / 18% from 2027): [vero.fi — Income tax of limited companies](https://www.vero.fi/en/businesses-and-corporations/taxes-and-charges/income-tax/)
  - R&D additional deductions (50% / 45% / 150%): [vero.fi — Additional deductions for R&D](https://www.vero.fi/en/detailed-guidance/guidance/103940/additional-deductions-for-research-and-development-activities/)
  - Interest deduction limitation (EVL § 18a): [vero.fi — Limitation of interest expense deduction](https://www.vero.fi/en/detailed-guidance/guidance/48466/limitation-of-interest-expense-deduction/)
  - VAT rates (25.5% / 13.5% / 10%): [vero.fi — Rates of VAT](https://www.vero.fi/en/businesses-and-corporations/taxes-and-charges/vat/rates-of-vat/)
  - VAT threshold €20,000 & EU SME scheme: [vero.fi — Small-scale business and VAT](https://www.vero.fi/en/businesses-and-corporations/taxes-and-charges/vat/registration/small-scale-business/)
  - VAT filing, periods & corrections: [vero.fi — When to file and pay VAT](https://www.vero.fi/en/businesses-and-corporations/taxes-and-charges/vat/when-to-file-and-pay/)
  - EU VAT Recapitulative Statement: [vero.fi — EU VAT recapitulative statement](https://www.vero.fi/en/businesses-and-corporations/taxes-and-charges/vat/international-commerce/intra-community-trade/eu-vat-recapitulative-statement/)
  - Åland Islands tax border: [vero.fi — Åland Islands tax border](https://www.vero.fi/en/businesses-and-corporations/taxes-and-charges/vat/international-commerce/aland-islands-tax-border-and-importing-goods/)
  - Foreign-currency VAT conversion: [vero.fi — VAT invoice requirements](https://www.vero.fi/en/detailed-guidance/guidance/48090/vat-invoice-requirements/)
  - Withholding taxes & dividends (non-resident): [vero.fi — Dividends, interest and royalties](https://www.vero.fi/en/businesses-and-corporations/taxes-and-charges/dividends-and-other-profit-distributions/)
  - Unlisted & listed dividends / OST: [vero.fi — Dividends from unlisted companies](https://www.vero.fi/en/individuals/property/investments/dividends/dividends-from-unlisted-companies/) · [vero.fi — Equity savings account](https://www.vero.fi/en/individuals/property/investments/equity-savings-account/)
  - Transfer tax & Property tax: [vero.fi — Transfer tax](https://www.vero.fi/en/individuals/property/buying-a-home/transfer-tax/) · [vero.fi — Real estate tax](https://www.vero.fi/en/individuals/property/real-estate-tax/)
  - Personal income tax, deductions & Yle tax: [vero.fi — Earned income deductions](https://www.vero.fi/en/individuals/tax-cards-and-tax-returns/deductions/) · [vero.fi — Public broadcasting tax](https://www.vero.fi/en/individuals/tax-cards-and-tax-returns/income/public-broadcasting-tax/)
  - Key employee regime (25%, 84 mos): [vero.fi — Taxation of key employees](https://www.vero.fi/en/individuals/tax-cards-and-tax-returns/moving_to_finland/work_in_finland/key-employees/)
  - Inheritance & gift tax (2026 €30k / €7.5k scales): [vero.fi — Inheritance tax](https://www.vero.fi/en/individuals/property/inheritance/) · [vero.fi — Gift tax](https://www.vero.fi/en/individuals/property/gifts/)
  - Entrepreneur deduction (5% / 5.5%): [vero.fi — Entrepreneur deduction](https://www.vero.fi/en/businesses-and-corporations/taxes-and-charges/income-tax/business-partnerships-and-self-employed/entrepreneur-deduction/)
  - Crypto & DAC8 / CARF: [vero.fi — Virtual currencies](https://www.vero.fi/en/individuals/property/investments/virtual-currencies/)
  - Tax residency (6-month & 3-year rule): [vero.fi — Residency and non-residency](https://www.vero.fi/en/individuals/tax-cards-and-tax-returns/moving_to_finland/tax-residency-and-non-residency/)
  - Social insurance contributions & health insurance (2026): [vero.fi — Social insurance contributions](https://vero.fi/en/businesses-and-corporations/taxes-and-charges/being-an-employer/social-insurance-contributions/)
  - Ilmoitin.fi & batch specifications: [ilmoitin.fi](https://www.ilmoitin.fi/) · [vero.fi — Technical guidance & ApitamoPKI](https://www.vero.fi/en/about-us/it-developers/)
- **Tulorekisteri (Incomes Register):** [Deadlines](https://www.vero.fi/en/incomes-register/companies-and-organisations/deadlines-for-reporting/) · [Separate report](https://www.vero.fi/en/incomes-register/companies-and-organisations/employers/earnings-payment-data/separate-report/) · [Correction procedure](https://www.vero.fi/en/incomes-register/companies-and-organisations/correcting-data/replacement-report/)
- **Tulli (Finnish Customs):** [Intrastat 2026 changes & €800,000 dispatch threshold](https://tulli.fi/en/businesses/intrastat) · [Åland tax border declarations](https://tulli.fi/en/businesses/import/importing-from-aland)
- **PRH (Finnish Patent and Registration Office):** [Filing financial statements (8-month rule & late fees)](https://www.prh.fi/en/kaupparekisteri/tilinpaatos.html) · [ytj.fi](https://www.ytj.fi/en/)
- **State Treasury (E-Invoicing / Peppol):** [valtiokonttori.fi — Invoicing the state](https://www.valtiokonttori.fi/en/services/government-e-invoices/invoicing-the-state/)
- **Finlex (Statutes):**
  - [Accounting Act 1336/1997](https://www.finlex.fi/fi/lainsaadanto/1997/1336) (amended by Act 605/2024 for EU 2023/2775 thresholds)
  - [2026 State Income Tax Scale Act 1140/2025](https://www.finlex.fi/)
  - [E-Invoicing Act 241/2019](https://www.finlex.fi/fi/lainsaadanto/2019/241)
  - Government Proposal **HE 151/2026** (enacted 27 Nov 2026: 18% CIT & 25-year loss carryforward)
- **Pension / Municipal Authorities:** [Työeläke.fi (TyEL/YEL 2026)](https://www.tyoelake.fi/en/) · [Varma (YEL 24.40% / €9,423.09)](https://www.varma.fi/en/) · [City of Helsinki 2026 tax rate (5.30%)](https://www.hel.fi/en) · [DVV (HETU 2023+ markers)](https://dvv.fi/en/personal-identity-code)

---

## Independent Grok 4.7 Review Verification (2026-12-20)

All findings from the independent Grok 4.7 adversarial review have been incorporated:
- Corrected VAT classification: Yle public broadcasting moved from `10% → 13.5%` on 1 Jan 2026 (`10%` covers newspapers & magazines only); noted `13.5%` also covers sanitary protection, baby diapers, sports facilities, and performers' fees; restaurant alcohol & tobacco stay `25.5%`.
- Fixed 2027 18% CIT key date: Finland's tax year is the calendar year in which the accounting period **ends** (`1 Jul 2026 – 30 Jun 2027` is taxed at `18%`).
- Clarified 25-year loss carryforward scope: corporate entities & business partnerships from tax year 2026 onward; natural persons (*toiminimi*) and agriculture/forestry remain `10 years`.
- Fixed earned-income credit (*työtulovähennys*) spillover wording: spills to municipal tax, **health-care contribution (*sairaanhoitomaksu*)**, and church tax (not daily allowance).
- Fixed Åland VAT Directive citation to **Article 6(1)(d)** and added Åland personal state scale (`0% / 6.36% / 17.61% / 20.61% / 24.86%`, no Yle-vero).
- Corrected glance-table timing (€20k VAT & €160 Yle cap started in 2025), clarified the `8.19%` employee label (excludes both health care `1.10%` & daily allowance `0.88%`), and stored new-entrepreneur YEL as **`19.032%`** (`0.244 × 0.78`).
- Added 2027 WHT reductions (`20% → 18%` interest/royalties/dividends; investment shares `15% → 13.5%`), IHT spouse (`€90k`) & minor-child (`€60k`) deductions, *alarajahuojennus* repeal (from 2025), YEL `+0.23%` daily-allowance financing share, and 2027 earned-income credit caps (`€3,660` / `€4,860` 65+).
