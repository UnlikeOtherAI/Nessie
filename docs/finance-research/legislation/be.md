# Belgium (BE) — 2026 Commercial & Personal Financial and Tax Legislation Dossier

> **Prepared for:** Nessie CFO & Finance (`BeCountryFinanceHandler`)
> **Verification date:** 20 December 2026 (covers Income Year 2026 / Assessment Year 2027, FY 2026, and enacted 2027–2028 schedules)
> **Key 2025/2026 reform cycle:** Federal "Arizona" coalition government reforms enacted via the **Programme Act of 18 July 2025**, **Law of 18 December 2025** (MB/BS 30 Dec 2025), **RD of 14 February 2026** (VAT, circ. 2026/C/36), **Law of 16 March 2026** (DAC8, MB/BS 1 Apr 2026), **Law of 6 April 2026** (10% Capital Gains Tax, circ. 2026/C/74), **Program Law of 29/30 May 2026** (MB/BS 1 Jun 2026), and **Law of 15 July 2026** (AY 2027 director minimum, marital quotient & indexation).

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Attribute | Value / Detail |
| --- | --- |
| **ISO 3166-1 Country Code** | `BE` (Alpha-3: `BEL`, Numeric: `056`) |
| **Currency** | Euro (`EUR`, `€`, ISO 4217 numeric `978`) |
| **Official Languages** | Dutch (`nl-BE`), French (`fr-BE`), German (`de-BE`) |
| **Tax Year (Personal / PIT)** | Calendar year (`1 January – 31 December 2026` = Income Year 2026 / Assessment Year 2027) |
| **Fiscal Year (Corporate / CIT)** | Statutory 12 months per company articles (commonly calendar year; Assessment Year = year in which FY ends + 1 if FY ends 31 Dec, or same year if FY ends before 31 Dec) |
| **Central Tax Authority** | FPS Finance (*FOD Financiën* / *SPF Finances*) — [finances.belgium.be](https://finances.belgium.be) |
| **Taxpayer Portal** | **MyMinfin** (`myminfin.be`) — unified citizen & corporate portal (Tax-on-web, VAT provision account, e-documents) |
| **VAT Portal** | **Intervat** (`intervat.be` / via MyMinfin) — periodic VAT returns, EU Sales List, Annual Client Listing, EU SME notifications |
| **Corporate Tax Portal** | **Biztax** (`biztax.be`) — CIT (ISoc/VenB), Legal Entities Tax (IPM/RPB), Non-Resident CIT (INR-Soc/BNI-Venn) |
| **Social Security Authority** | **NSSO / RSZ / ONSS** (`socialsecurity.be`) — employees (Dimona, DmfA); **RSVZ / INASTI** (`rsvz.be`) — self-employed social insurance funds |
| **Company Registry & Accounts** | **KBO / BCE** (*Kruispuntbank van Ondernemingen* / *Banque-Carrefour des Entreprises*, FPS Economy) & **National Bank of Belgium (NBB)** Central Balance Sheet Office (`nbb.be` — XBRL annual accounts) |
| **E-Invoicing Authority / Portal** | **BOSA / FPS Finance** — [efacture.belgium.be](https://efacture.belgium.be) (Peppol Authority Belgium) |
| **Statutory Accounting Standard** | **BE GAAP** (Royal Decree of 29 Apr 2019 executing WVV/CSA; statutory chart of accounts **MAR / PCMN**) |
| **EU / EEA / Eurozone** | EU Member State, Eurozone, Schengen Area, Peppol Authority |

### Statutory Identifier Formats & Validation Regexes

| Identifier | Scope | Format | Regex | Checksum Rule |
| --- | --- | --- | --- | --- |
| **VAT Number** (*BTW-nummer / Numéro de TVA*) | VAT-registered entities & sole traders | `BE` + 10 digits (e.g. `BE0417497106` or `BE1000123456`) | `^BE[01]\d{9}$` | Strip `BE`; check digits `[9..10]` = `97 - (int(digits[1..8]) mod 97)` (zero-padded to 2 digits) |
| **KBO / BCE Enterprise Number** (*Ondernemingsnummer / Numéro d'entreprise*) | All Belgian legal entities & businesses | 10 digits, displayed `0NNN.NNN.NNN` or `1NNN.NNN.NNN` | `^[01]\d{9}$` | Same **Modulo 97**: `digits[9..10] == 97 - (int(digits[1..8]) mod 97)` (`0` legacy prefix, `1` new capacity series) |
| **Establishment Unit Number** (*Vestigingseenheid / Unité d'établissement*) | Physical branch/location | 10 digits starting `2`–`8` | `^[2-8]\d{9}$` | Same Modulo 97 rule |
| **NISS / Rijksregisternummer** (*Registre national*) | Natural persons (residents & registered workers) | 11 digits, displayed `YY.MM.DD-SSS.CC` (`SSS` odd = M, even = F) | `^\d{2}(0[0-9]\|1[0-2]\|2[0-9]\|3[0-2]\|4[0-9]\|5[0-2])(0[0-9]\|[12]\d\|3[01])\d{3}\d{2}$` *(allows `00` unknown month/day & BIS months `20–32` / `40–52`)* | **Mod-97 with 2000 rule**: if born before 2000, `CC = 97 - (int(YYMMDDSSS) mod 97)`. If born on/after 1 Jan 2000, prepend `2`: `CC = 97 - (int("2" + YYMMDDSSS) mod 97)`. |
| **Structured Payment Reference** (*OGM / VCS*) | Invoices, VAT & tax payments | 12 digits displayed `+++NNN/NNNN/NNNNN+++` | `^\d{12}$` | Last 2 digits = `first_10 mod 97` (if remainder `0`, check digits are `97`) |
| **IBAN** | Belgian bank accounts | `BE` + 2 check digits + 12 digits (`16` chars) | `^BE\d{14}$` | Standard ISO 13616 / MOD-97-10 |

*(Note: For software systems accepting user input with separators, strip spaces, dots, and hyphens before matching the canonical regexes above.)*

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporate Income Tax (CIT — *Vennootschapsbelasting / Impôt des sociétés*, VenB / ISoc)

#### Tax Rates (FY 2026 / AY 2027)

| Regime | Taxable Profit Slice | Rate | Key Conditions |
| --- | --- | --- | --- |
| **Standard CIT Rate** | All taxable profit | **25.0%** | Default rate for all companies |
| **SME Reduced Rate** | First **€100,000** | **20.0%** | Small company (Art. 1:24 WVV/CSA), non-financial (shares <50% of paid-up capital + taxed reserves + capital gains), not ≥50% held by companies, not an investment company, **and minimum director remuneration met** |
| **SME Excess Profit** | Above **€100,000** | **25.0%** | Standard rate applies to the excess |

#### 2026 / AY 2027 Minimum Director Remuneration Threshold (Law of 15 July 2026)
- **€51,000** for AY 2027 (base **€25,000 × FPS coefficient 2.0592 = €51,480 → rounded to €51,000**; NOT €50,000) — gross annual remuneration charged to FY 2026 results for at least one natural-person company director, or equal to the company's taxable profit if lower.
- **Annual indexation:** Indexed annually going forward.
- **Benefits-in-Kind (BIK) cap:** Flat-rate benefits in kind (*voordelen van alle aard / avantages de toute nature*) may represent **at most 20% of the director remuneration actually granted** (NOT 20% of the €51,000 minimum threshold). Separately, for **employees**, excess flat-rate BIK above the threshold triggers a **7.5% separate assessment** (*afzonderlijke aanslag*).
- **Startup exemption:** Newly incorporated small companies remain exempt from the minimum director remuneration condition for their **first four financial years**.
- **Consequence of breach:** Failing the threshold forfeits the 20% reduced rate entirely (the full taxable base is taxed at 25%).

#### Participation Exemption — DRD / RDT (*DBI-aftrek / Déduction RDT*)
- **Deduction rate:** **100%** of qualifying received dividends (eliminating economic double taxation), subject to:
  - **Subject-to-tax** condition (not low-taxed / tax-haven regimes).
  - **Minimum holding period:** **1 full year** uninterrupted full ownership.
  - **Minimum participation condition:** Either **≥10%** of subsidiary capital **OR** minimum acquisition value of **€2,500,000** *(remains **€2,500,000** — do NOT code €4,000,000)*.
  - **Financial Fixed Asset condition (Programme Act of 18 July 2025):** For **non-small (large) companies**, participations below 10% relying on the **€2,500,000** acquisition-value test must strictly be booked as **financial fixed assets** (*financiële vaste activa / immobilisations financières*) on the balance sheet. Short-term portfolio holdings are excluded from DRD.
  - **DBI-bevek / DRD fund exempt gains:** **5% separate tax** on exempt capital gains realised on DBI-bevek / qualifying DRD SICAV shares (**Law of 18 December 2025**).
  - Unused DRD balances carry forward indefinitely (subject to the €1M + 70% basket limitation on carry-forward tax attributes).

#### Group Contribution & Anti-Abuse Regimes
- **Group contribution (*groepsbijdrage / transfert intra-groupe*, Art. 205/5 WIB92):** Qualifying Belgian companies/establishments with **≥90% direct shareholding for ≥5 uninterrupted years** may transfer current-year taxable profit to offset a group member's current-year tax loss.
- **Cayman Tax (*Kaaimantaks / Taxe Caïman*):** Look-through taxation and reporting regime for Belgian residents (individuals & legal entities) who are founders or beneficiaries of qualifying low-taxed legal constructions (trusts, foundations, foreign entities taxed <15% / EEA <1% under statutory tests).

#### Innovation Income Deduction (IID — *Innovatieaftrek / Déduction pour revenus d'innovation*)
- **Rate:** **85%** deduction on net qualifying IP income (patents, copyrighted software, orphan drugs, plant breeders' rights, data/market exclusivity) computed via the OECD modified nexus fraction.
- **Effective CIT rate:** `25% × (1 − 85%)` = **3.75%** on qualifying net IP income.
- **Carry-forward / credit:** Unused deductions carry forward indefinitely (or may be converted into a non-refundable tax credit). Companies in scope of Pillar Two must model how the 3.75% ETR interacts with the 15% QDMTT floor.

#### Investment Deduction (*Investeringsaftrek / Déduction pour investissement*)
Following the structural overhaul effective **1 January 2025** (applicable throughout 2026), fixed percentages replaced the old annually indexed single rate:

| Track | Rate | Eligibility & Notes |
| --- | --- | --- |
| **Ordinary (Base) Deduction** | **10%** (general) / **20%** (digital investments) | **SMEs & sole proprietors only** (digital covers accounting, CRM, e-invoicing, cybersecurity). Large companies excluded. |
| **Thematic Deduction** | **40%** (SMEs & individuals) / **40%** (large companies, AY 2027; was **30%** in AY 2026) | Energy efficiency, zero-emission transport, environmental & specific digital assets; requires official compliance certificate. |
| **Technology Deduction** | **13.5%** one-shot / **20.5%** spread *(+ R&D tax credit option)* | Patents and eco-friendly R&D assets; taxpayers may elect either the one-shot 13.5%, **20.5% spread deduction** over depreciation, or the refundable R&D **tax credit** option. |
| **Carry-forward** | Unlimited | Prior 1-year carry-forward restriction abolished for unused SME deductions. |

#### Pillar Two — Global Minimum Tax (15%)
- Applies to MNE and large domestic groups with consolidated annual revenue **≥€750 million** in at least 2 of the preceding 4 fiscal years.
- Implements **QDMTT** (Qualified Domestic Minimum Top-up Tax), **IIR** (Income Inclusion Rule), and **UTPR** (Undertaxed Profits Rule) enforcing a **15% minimum ETR**.
- **Filing deadlines (aligned under 2026 law):**
  - **General rule:** Last day of the **15th month** following FYE (e.g., FY 2025 due **31 March 2027**; FY 2026 due **31 March 2028**).
  - **Transitional first year** (FYs beginning on/before 31 Dec 2024): **18 months** after FYE (extended into late 2026 due to administrative/portal relief).
- Belgium's QDMTT captures local top-up tax when incentives such as the 85% IID push Belgian ETR below 15%.

#### Quarterly Advance Payments (VA1–VA4 — *Voorafbetalingen / Versements anticipés*) & Surcharge
For calendar-year companies (FY 2026 / AY 2027):
- **Baseline surcharge for insufficient prepayment:** **6.75%** of final CIT (companies & directors remain subject to the surcharge; note that unincorporated sole proprietors saw the mandatory surcharge abolished from income year 2026).

| Installment | FY 2026 Due Date (funds credited) | Credit / Bonus Rate | Share needed alone to neutralize 6.75% |
| --- | --- | --- | --- |
| **VA1** (Q1) | **10 April 2026** | **9.00%** | 75.00% (`75% × 9.00% = 6.75%`) |
| **VA2** (Q2) | **10 July 2026** | **7.50%** | 90.00% (`90% × 7.50% = 6.75%`) |
| **VA3** (Q3) | **12 October 2026** | **6.00%** | — |
| **VA4** (Q4) | **21 December 2026** | **4.50%** | — |

*(Average of the four credit rates = `(9.00 + 7.50 + 6.00 + 4.50) / 4 = 6.75%` — paying 25% each quarter exactly eliminates the surcharge.)*

#### Corporate Tax Filing (Biztax)
- **Statutory deadline:** Last day of the **7th month** after FYE (for calendar-year companies with FYE 31 Dec 2025, general administrative extensions typically move the Biztax deadline to **mid-October 2026**, e.g. 15 Oct 2026).
- **Mandatory electronic filing:** **Biztax** (XML / portal upload; Form **275.1** for resident CIT).
- **First 3 years:** Newly incorporated small companies are exempt from the advance-payment surcharge for their first three financial years.

---

### 2.2 Value Added Tax (VAT — *BTW / TVA*)

#### 2026 VAT Rates (including 1 March 2026 Arizona Reform)

| Rate | Scope & 2026 Status |
| --- | --- |
| **21%** | Standard rate (general goods & services, consultancy, SaaS, B2B equipment, alcoholic beverages ≥1.2% ABV, **soft drinks & low-alcohol drinks served in restaurants/catering** *(proposed cut to 12% not adopted)*, **phytopharmaceutical products & mixtures effective 1 Mar 2026** per RD 14 Feb 2026 / circ. 2026/C/36) |
| **12%** | Restaurant & catering food services, **short-term furnished accommodation (hotels, motels, campsites, Airbnb/vacation rentals) — increased from 6% to 12% effective 1 March 2026**, social housing, margarine *(phytopharmaceutical products moved to **21%** on 1 Mar 2026)* |
| **6%** | Basic foodstuffs, tap water, medicines, books/newspapers, passenger transport, renovation of private dwellings (>10 yrs), electricity/natural gas (residential). *(Proposed 1 Mar 2026 hikes from 6%→12% for **takeaway food, culture, sports & entertainment** were **withdrawn/postponed** after Council of State objections.)* |
| **0%** | Daily/weekly newspapers (printed & qualifying digital), recycled/recovered waste, qualifying intra-Community supplies (ICS), exports outside the EU, international air/sea transport |
| **Exempt (Art. 44)** | Healthcare, education, financial/insurance services, residential property letting, cultural/social non-profits (no input VAT deduction) |

#### Small Business Exemption & EU SME Scheme
- **Belgian domestic threshold:** Annual Belgian turnover **≤ €25,000** (Art. 56bis VAT Code). No VAT charged, no periodic returns, no input VAT deduction. Excluded sectors include construction works, hospitality subject to GKS, and certain waste/scrap trades.
- **EU SME cross-border scheme:** Effective from 2025/2026, eligible small businesses may also apply VAT exemption in other EU Member States provided **total EU-wide annual turnover ≤ €100,000** and the target state's national threshold (up to €85,000) is respected. Requires prior notification via **Intervat** (EX number issued).
- **Mandatory B2B e-invoicing interaction:** Holding the small-business VAT exemption **alone does not exempt** a Belgian-established enterprise from mandatory domestic B2B structured e-invoicing (Peppol) from 1 January 2026.

#### 2025/2026 VAT Chain Reform (*Nieuwe BTW-ketting / Nouvelle chaîne TVA*)
- **Filing & payment deadlines:**
  - **Monthly filers:** **20th** of the month following the reporting month.
  - **Quarterly filers** (turnover ≤ €2.5m; €250,000 sublimit for energy/IT/mobile/cars; subject to EU supply rules): **25th** of the month following quarter-end (**25 Apr, 25 Jul, 25 Oct, 25 Jan**), extended from the legacy 20th since 1 January 2025. Next working day if weekend/holiday.
  - **Summer holiday extension abolished.**
- **Corrections:** Since 1 Jan 2025, **no corrective periodic return** may be filed after the statutory deadline. Qualifying material errors discovered after the deadline are corrected in the **next periodic return** (with audit trail).
- **Substitute / Replacement Return (*Vervangende aangifte / Déclaration de substitution*):** If a taxpayer fails to file on time, FPS Finance may issue an automatic substitute return based on the highest amount due over the preceding 12 months (minimum €2,100) plus late-filing penalties.
- **VAT Provision Account (1 May 2026):** On **1 May 2026**, the legacy VAT current account (*rekening-courant / compte courant*) was replaced by the **VAT Provision Account** in MyMinfin, with updated structured payment bank accounts (`BE41 6792 ...`).
- **Additional VAT Filings:**
  - **Annual Client Listing (*Jaarlijkse klantenlisting / Listing annuel des clients*):** All Belgian VAT-identified B2B customers with annual net sales **> €250** (including nil listing if exempt under Art. 44 rules do not apply; small businesses also file). Due **31 March** each year via Intervat.
  - **Intra-Community Sales List (EC Sales / IC Listing):** Due **20th** (monthly) or **25th** (quarterly) following period end via Intervat.
  - **Intrastat (NBB OneGate):** Required for EU goods movements exceeding Belgian annual thresholds (Dispatches €1,000,000; Arrivals €1,500,000 — check NBB yearly notices), due **20th** of following month.
- **Foreign Currency Conversion:** Invoicing rules require VAT amounts due or adjusted to be stated in **EUR** using the latest **ECB reference exchange rate** (or monthly Belgian customs rate) applicable on the date VAT becomes chargeable (Royal Decree No. 1).

---

### 2.3 Withholding Taxes (WHT — *Roerende voorheffing / Précompte mobilier*, RV / PM)

| Payment Type | Standard Rate | Reduced / Regime Rate (2026) | Notes |
| --- | --- | --- | --- |
| **Dividends (standard)** | **30%** | Treaty / **EU Parent-Subsidiary Directive** (0% if ≥10% held ≥1 yr) | Personal reclaim on first **€833** of ordinary dividends (**€249.90** max credit in AY 2027, codes 1437/2437) |
| **VVPRbis Dividends** | — | **15%** (paid ≤30 Jun 2026) → **18%** (paid **≥1 Jul 2026**) | Small companies (Art. 1:24 WVV), new cash share contributions post-1 Jul 2013, 3rd FY onwards. Increased by **Program Law of 29/30 May 2026** (MB/BS 1 Jun 2026). Legacy **20% VVPRbis tier abolished** for post-2025 shares. |
| **Liquidation Reserve** *(10% upfront corporate levy)* | — | See table below | **Shortened from 5 yrs → 3 yrs.** Program Law June 2026 effective for distributions from **11 June 2026**. |
| **Interest** | **30%** | 15% qualifying Belgian State Notes/Leterme bonds (check issue); **EU Interest & Royalties Directive** (0% ≥25% assoc.) | First **€1,020/yr** (check AY 2027 indexed cap) on regulated savings accounts exempt; excess taxed at 15% |
| **Royalties** | **30%** | Treaty / EU Interest & Royalties Directive (0%) | Net of statutory lump-sum costs (15% default) |
| **Formal Liquidation Bonus** | **30%** | **0%** on properly constituted liquidation reserves (10% already paid) | **New June 2026 Anti-Phoenix rule:** tax-free status revoked & reclassified as dividend if shareholder/director resumes same/similar business via a new company within **3 years** |

#### Liquidation Reserve Rates (Exact Combined Burden Formula: `(10 + WHT) / 110`)

| Reserve Created In | Waiting Period | Exit WHT Rate | Early Distribution WHT | Total Effective Tax Burden (Post-Wait / Early) |
| --- | --- | --- | --- | --- |
| FYs ending **≤ 30 Dec 2025** (legacy option) | 5 years | **5.0%** | **20.0%** *(if distributed `<5 yrs`)* | **13.64%** (`15 / 110`) / **27.27%** (`30 / 110`) |
| FYs ending **≤ 30 Dec 2025** (2025 interim 3-yr option) | 3 years | **6.5%** | **30.0%** *(if distributed `<3 yrs`)* | **15.00%** (`16.5 / 110`) / **36.36%** (`40 / 110`) |
| FYs ending **≥ 31 Dec 2025** (June 2026 Program Law) | 3 years | **9.8%** | **30.0%** *(if distributed `<3 yrs`)* | **18.00%** (`19.8 / 110`) / **36.36%** (`40 / 110`) |

*(Note: 18.00% harmonizes new liquidation reserves directly with the post-1 July 2026 **18% VVPRbis** rate.)*

---

### 2.4 Local & Transaction Taxes

#### Regional Real Estate Registration Duties (*Verkooprecht / Droits d'enregistrement*)
Applies to existing (non-newbuild) real estate transfers (newbuilds generally pay 21% VAT instead):

| Region | Standard / Investment Rate | Sole Owner-Occupied Primary Residence |
| --- | --- | --- |
| **Flanders** | **12.0%** | **2.0%** (*enige eigen woning*) |
| **Wallonia** | **12.5%** | **3.0%** (enacted reform for sole primary residence) |
| **Brussels-Capital** | **12.5%** | **12.5% with €200,000 abatement** (first €200,000 exempt = €25,000 saving, subject to purchase price ceiling) |

#### Tax on Stock Exchange Transactions (TOB — *Taks op de beursverrichtingen*)
Levied on both buy and sell secondary-market trades by Belgian residents (via Belgian or foreign brokers; foreign brokers require manual TOB filing if not withheld):

| Instrument Category | Rate | Cap per Transaction |
| --- | --- | --- |
| Bonds, government notes, EEA-distributing / non-registered ETFs | **0.12%** | **€1,300** |
| Individual equities / shares (Belgian & foreign) | **0.35%** | **€1,600** |
| Accumulating funds/ETFs with a Belgian-registered compartment | **1.32%** | **€4,000** |

#### Annual Tax on Securities Accounts (ATSA — *Taks op de effectenrekeningen / Taxe sur les comptes-titres*)
- **Threshold:** Average securities account value **> €1,000,000** over reference period (`1 October – 30 September`).
- **2026 RATE DOUBLED:** Increased from **0.15% → 0.30%** by the **Program Law of 29/30 May 2026** (MB/BS 1 June 2026), applying to reference periods ending on or after **1 June 2026**.
- Anti-abuse rules target artificial account splitting and conversion into registered shares.

---

### 2.5 Statutory Accounting, Size Criteria, Audit & Retention

- **Chart of Accounts & GAAP:** **BE GAAP** using mandatory **MAR / PCMN** (*Minimum Algemeen Rekeningenstelsel* / *Plan Comptable Minimum Normalisé*), classes **1–7** (`1` Equity & Long-Term Liabilities, `2` Fixed Assets, `3` Inventory, `4` Receivables & Payables ≤1 yr including VAT `411`/`451`/`4510` & payroll `453`/`454`/`455`, `5` Treasury/Cash, `6` Expenses, `7` Income).
- **EU Delegated Directive 2023/2775 Size Criteria** (transposed into Belgian **WVV / CSA Art. 1:24 & 1:25**, FYs beginning ≥ 1 Jan 2024; cannot exceed **>1 criterion** for 2 consecutive FYs):

| Category | Legal Basis | Balance Sheet Total | Net Turnover (excl. VAT) | Avg. Employees (FTE) | NBB XBRL Model |
| --- | --- | --- | --- | --- | --- |
| **Micro** | Art. 1:25 WVV | **≤ €450,000** | **≤ €900,000** | **≤ 10** | Micro (`MIC`) |
| **Small** | Art. 1:24 WVV | **≤ €6,000,000** | **≤ €11,250,000** | **≤ 50** | Abridged (`ABR`) |
| **Large** | Exceeds >1 Small threshold | **> €6,000,000** | **> €11,250,000** | **> 50** | Full (`F`) |

*(Note:EU Directive 2023/2775 allows Member States to opt up to €5M–€7.5M / €10M–€15M; Belgium specifically enacted **€6,000,000 / €11,250,000** for small companies.)*

- **Statutory Audit (*Commissaris / Commissaire*):** Mandatory for **large** companies (exceeding >1 Small threshold for 2 consecutive FYs), public-interest entities, and certain group parents. Small/micro companies are exempt.
- **NBB Central Balance Sheet Office Filing:**
  - Electronic **XBRL** only (paper abolished). PDF incurs higher fees.
  - **Deadline:** Within **30 days** of approval by the General Meeting and **no later than 7 months after FYE**.
  - **2026 XBRL Filing Fees** (incl. €3.40 CBN/CNC contribution):
    - **Micro (`MIC`):** **€67.00** (PDF: €137.30)
    - **Abridged (`ABR`):** **€89.40** (PDF: €159.50)
    - **Full (`F`):** **€379.50** (PDF: €449.70)
    - Late-filing administrative surcharges apply progressively after the 7th month.
- **Statutory Retention Period — Rollback from 10 Years → 7 Years:**
  - **Law of 18 December 2025** (MB/BS 30 Dec 2025) **retroactively rolled back** the 2022/2023 10-year tax retention rule to **7 years** (effective back to 1 Jan 2023).
  - **Invoices & VAT records** (Art. 60 §3–4 VAT Code): **7 years** from 1 January following invoice date.
  - **Accounting books & direct tax records** (Art. III.86–III.88 Code of Economic Law; Art. 315 WIB92/CIR92): **7 years**.
  - **Exceptions:** **15 years** (or up to **25 years** for certain qualifying property leases) for immovable investment goods subject to VAT revision; retain until final resolution for open audits/disputes.

---

### 2.6 E-Invoicing & Fiscalization

#### Mandatory Domestic B2B Structured E-Invoicing (Effective 1 January 2026)
- **Legal status:** **MANDATORY** since **1 January 2026** for nearly all domestic B2B transactions between VAT-registered enterprises established in Belgium (Royal Decree No. 1 & Royal Decree implementing structured e-invoicing). A 3-month tolerance period ended **31 March 2026**; full penalty enforcement (tiered €1,500 → €3,000 → **€5,000** per offense, with a **3-month spacing rule** before escalating subsequent offenses) applies thereafter. Administrative tolerance for **self-billing** ran to **30 June 2026**.
- **Standard & Network:** **EN 16931** European semantic standard via **Peppol BIS Billing 3.0 (UBL 2.1 XML)** over the decentralized **Peppol 4-corner network** (default). Bilateral alternative syntaxes are permitted only by mutual agreement if EN 16931 compliant. Unstructured **PDFs sent by email are no longer compliant** (PDFs are companion human previews only).
- **Credit notes:** Must follow the same structured Peppol/EN 16931 format and link to the original invoice.
- **Scope exclusions:** B2C transactions, non-established foreign parties, exclusively Art. 44 VAT-exempt businesses, and specific sector exceptions. Small-business VAT exemption (€25,000) alone does **not** remove the obligation.
- **Archiving:** Preserve the **source XML**, credit-note links, recipient Peppol ID, delivery evidence, and readable rendering for 7 years.
- **Upcoming Milestone (2028):** Near real-time **e-reporting** (Peppol 5-corner / CTC-style transmission to FPS Finance) is legislated/targeted for **1 January 2028**.

#### B2C Hospitality Fiscalization — GKS / SCE (*White Cash Register*) & GKS 2.0
- Mandatory for hospitality/catering businesses (restaurants, bars, caterers) generating **≥€25,000** annual on-site catering turnover (excl. VAT, excl. drinks/takeaway per statutory formula).
- **GKS 2.0:** Applies to **new** hospitality businesses from **1 July 2026** (existing operators transition on phased schedules). Features updated Fiscal Data Module (**FDM**), automatic fiscal transmission, FDM-side VAT computation, mandatory QR codes on receipts, and digital receipt options.

---

## 3. Personal Taxes

### 3.1 Tax Residency
- An individual is a **Belgian tax resident** if their **domicile** (permanent home / family life / registration in the National Register) **or** their **seat of wealth** (where personal fortune is managed) is located in Belgium.
- Rebuttable presumption of residency applies when registered in the Belgian National Register (`Rijksregister / Registre national`). Married couples / legal cohabitants have a family domicile determined jointly.
- Residents are taxed on **worldwide income**; non-residents (`INR / BNI`) are taxed only on Belgian-source income.

---

### 3.2 Personal Income Tax (PIT — *Personenbelasting / Impôt des personnes physiques*, PB / IPP)

#### Income Year 2026 (Assessment Year 2027) Progressive Brackets

| Taxable Income Bracket (EUR) | Federal Marginal Rate | Tax at Top of Bracket (Cumulative) |
| --- | --- | --- |
| **€0.00 – €16,720.00** | **25.0%** | €4,180.00 |
| **€16,720.01 – €29,510.00** | **40.0%** | €9,296.00 |
| **€29,510.01 – €51,070.00** | **45.0%** | €18,998.00 |
| **Over €51,070.00** | **50.0%** | — |

#### Key 2026 (AY 2027) Allowances & Flat-Rate Deductions
- **Basic tax-free allowance (*belastingvrije som / quotité exemptée*):** **€11,550.00** (generates a **€2,887.50** tax reduction at 25%).
  - **Art. 134 progressive allowance credit:** Total exempt allowance converts to tax reduction progressively (**25%** on first **€11,750**, **30%** on slice up to **€16,720**, and higher bracket rates thereafter — for €11,550 alone, `€11,550 × 25% = €2,887.50`).
  - Supplements (AY 2027): Disabled taxpayer **+€2,030**; Dependent children: 1 child **+€2,130**, 2 children **+€5,130**, 3 children **+€11,440**, 4 children **+€18,510**, each additional child **+€7,070**; **single-parent supplement +€1,980**; **ordinary extra dependant +€1,980**; **care-dependent parent/sibling (≥66) +€5,950**.
- **Marital quotient (Law of 15 July 2026, AY 2027):** Up to **€11,780** (working-age couples) / **€12,790** (both spouses at pension age), applied to 30% of combined professional income when one spouse earns <30%.
- **Flat-rate professional expenses (*forfaitaire beroepskosten / frais professionnels forfaitaires*):**
  - **Employees & self-employed (profits):** **30%** of gross taxable remuneration (after employee RSZ), capped at **€6,070.00** (AY 2027; up from €5,930 for AY 2026).
  - **Liberal professions (*vrije beroepen / professions libérales*) & helping spouse (5%):** Capped at **€5,340.00** (AY 2027).
  - **Company directors (*bedrijfsleiders / dirigeants*):** **3%**, capped at **€3,200.00**.
- **Municipal Surtax (*Aanvullende gemeentebelasting / Taxe communale additionnelle*):** Charged as a % of federal base tax (*hoofdsom*). Ranges from **0%** (e.g. Knokke-Heist) to **~9%**; Flemish average **~7.22%**, national average **~7.55%** (**7.0%** used as standard modeling assumption).
- **Special Social Security Contribution (*Bijzondere bijdrage sociale zekerheid* — BBSZ / CSSS):** Withheld provisionally via payroll and reconciled on annual PIT assessment; **non-deductible** for PIT; capped at **€731.28/year** maximum.
- **Tax-on-web Filing Deadlines (2026 filing season, for IY 2025):**
  - **Paper return:** **30 June 2026**
  - **Tax-on-web (simple/regular return):** **15 July 2026**
  - **Tax-on-web (complex: self-employed, directors, foreign professional income):** **16 October 2026** (subject to annual administrative extensions)

---

### 3.3 Self-Employed (*Zelfstandigen / Indépendants*)

Regulated by **RSVZ / INASTI** and collected quarterly through accredited social insurance funds (*sociale verzekeringsfondsen*, e.g. Xerius, Liantis, Acerta, Partena, Securex):

| 2026 Net Annual Professional Income Slice | Statutory Rate | Quarterly Contribution |
| --- | --- | --- |
| Minimum assumed base (€17,374.08/yr, main occupation) | 20.50% | **€890.42 / quarter** minimum (excl. admin fee) |
| **€0 – €75,024.54** | **20.50%** | Proportional |
| **€75,024.54 – €110,562.42** | **14.16%** | Proportional |
| **Over €110,562.42** | **0.00%** | **€5,103.05 / quarter** maximum (excl. admin fee) |

- **Management fee (*beheerskosten / frais de gestion*):** **3.05% – 4.25%** added by the chosen fund on top of statutory contributions.
- **Provisional billing & regularization:** Calculated provisionally on indexed net income from **3 years prior** (2023 indexed for 2026), then reconciled ~2 years later once final tax assessments arrive.
- **Mandatory surcharge abolished (2026):** Unincorporated sole proprietors (*eenmanszaken / indépendants en personne physique*) are no longer subject to the mandatory advance-payment tax surcharge from IY 2026 (company directors remain subject to corporate/director rules).

---

### 3.4 Employment, Payroll & Social Security (NSSO / RSZ / ONSS)

| Component | 2026 Rate / Amount | Notes |
| --- | --- | --- |
| **Employee RSZ / ONSS** | **13.07%** | Deducted on gross salary (uncapped; calculated on 108% base for manual workers / *arbeiders*) |
| **Employer RSZ / ONSS** | **25.00% basic + moderation** (**~27%** total w/ sectoral funds) | Private-sector white-collar **19.88% basic + 5.12% wage moderation = 25.00%** (+ sectoral/risk contributions); high-earner basic-rate cap applies above **€86,700/quarter** effective **1 Jan 2026** (employee/special contributions remain uncapped) |
| **Wijninckx Contribution (2nd-Pillar Pensions)** | **12.5%** (2026) | Special employer contribution on excess supplementary pension accruals above the statutory Wijninckx threshold |
| **Holiday Pay (White-Collar)** | 92% of monthly salary (double holiday pay) | Paid directly by employer; manual workers paid via RJV/ONVA holiday fund |
| **Minimum Wage (GGMMI / RMMMG)** | **€2,233.61 / month** (18+, from **1 July 2026**) | Subject to automatic indexation & higher Joint Committee (*Paritair Comité*) scales |
| **Work Bonus (*Werkbonus / Bonus à l'emploi*)** | Social reduction + **Fiscal Work Bonus (from 1 Aug 2026): 33.14% Tranche A / 63% Tranche B** | Offsets employee 13.07% RSZ for lower-wage workers *(NOT 63% across both tranches)* |
| **Payroll Withholding (*Bedrijfsvoorheffing / Précompte professionnel*)** | Progressive FPS Finance 2026 formula *(1 Nov 2026 scale update: **€3,089.63** relief)* | Monthly/quarterly filing & payment within **15 days** after period end |
| **Dimona IN / OUT** | Mandatory electronic | **IN:** before employee starts work. **OUT:** by next working day after termination. |
| **Quarterly DmfA** | Mandatory electronic (NSSO/ONSS) | Due by **end of month following each quarter** (30 Apr, 31 Jul, 31 Oct, 31 Jan) |
| **Annual Individual Tax Slips** | Form **281.10** (employees) / **281.20** (directors) | Filed via Belcotax-on-web (normally by 1 March following income year) |

*(See [finance-accounting-be/employment.md](../../platform-skills/finance-accounting-be/employment.md) for sector scale, manual worker mid-quarter hire, and incapacity nuances.)*

---

### 3.5 Investments, Capital Gains Tax (CGT), Crypto & DAC8

#### Dividends & Interest
- Standard WHT (*roerende voorheffing*): **30%** (final tax; no need to declare if Belgian WHT withheld).
- Ordinary dividend exemption basket (AY 2027): First **€833.00** gross exempt → max **€249.90** reclaimed per taxpayer via Tax-on-web.

#### 2026 General 10% Capital Gains Tax (*Meerwaardebelasting* — Law of 6 April 2026, circ. 2026/C/74, retro. 1 January 2026)
Ending decades of private CGT exemption, Belgium enacted a landmark federal **solidarity contribution / capital gains tax** effective **1 January 2026** on gains accrued **after 31 December 2025** (assets valued at **31 Dec 2025** step-up baseline). All four CGT tiers below (10%, substantial-holding scale, 16.5%, and internal 33%) are levied **WITHOUT municipal surtax**; only **speculative / abnormal trades (33%)** retain municipal surtax:

| Category | Scope | Tax Rate | Exemption & Carry-Forward |
| --- | --- | --- | --- |
| **General Financial Assets (Category C)** | Listed/unlisted shares, bonds, ETFs, investment funds, derivatives, FX, **cryptocurrencies** & digital assets (under normal private management) | **10.0%** flat *(no municipal surtax)* | **€10,000/yr** net realized gains exempt per taxpayer. Unused allowance carries forward up to **€1,000/yr × 5 yrs** → max annual exemption **€15,000**. |
| **Substantial Participation (Category B)** | Direct individual holding **≥20%** of company capital/rights transferred to an **EEA** buyer *(no family pooling)* | Progressive *(no municipal surtax)*:<br>• €1M–€2.5M: **1.25%**<br>• €2.5M–€5M: **2.50%**<br>• €5M–€10M: **5.00%**<br>• >€10M: **10.00%** | **€1,000,000** exemption per **rolling 5-year** period |
| **Substantial Participation (Non-EEA)** | **≥20%** holding in a **Belgian company** transferred to a **non-EEA legal person** | **16.5%** flat *(no municipal surtax)* | **€1,000,000 / rolling 5-year** exemption applies (statutory exclusions otherwise) |
| **Internal Capital Gains** | Sale of shares to a holding company controlled by seller (**Art. 1:14 WVV/CSA control, incl. close family**) | **33.0%** flat *(no municipal surtax)* | Anti-abuse rule |
| **Speculative / Abnormal Trades** | Short-term/leveraged day-trading (incl. crypto outside normal private management) | **33.0%** *(+ municipal surtax)* or progressive up to **50%** if professional | No €10k exemption |

- **Exit charge & legal-entities tax (*RPB/IPM*):** Emigration of a Belgian tax resident triggers a **deemed-disposal exit charge** on accrued post-2025 latent gains (with deferral options for EU/EEA moves under statutory conditions). Non-profit / legal-entities-tax (*RPB/IPM*) entities outside PIT are also brought within specific CGT rules under the Law of 6 April 2026 / circ. 2026/C/74.

- **Crypto-assets:** Disposals (fiat cashout, crypto-to-crypto swaps, payments) trigger taxable gains using **FIFO** cost basis. Holding does not trigger tax. Staking/DeFi yields are generally taxed separately as movable/misc. income (**30%**).
- **DAC8 / CARF Implementation (Law of 16 March 2026, MB/BS 1 April 2026):** Effective **1 January 2026**, Reporting Crypto-Asset Service Providers (RCASPs) must collect user & transaction data for calendar year 2026 and submit XML reports via **MyMinfin** starting in **2027**.

#### Private Real Estate CGT
- **Built property (buildings):** **16.5%** (+ municipal surtax) if sold within **5 years** of purchase; **0%** after 5 years (exempt if primary residence occupied ≥12 months prior to sale).
- **Unbuilt land / plots:** **33%** (+ municipal surtax) if sold within **5 years**; **16.5%** if sold between **5 and 8 years**; **0%** after 8 years.

---

### 3.6 Wealth, Inheritance & Gift Taxes

- **Annual Tax on Securities Accounts (ATSA):** **0.30%** (doubled from 0.15% in June 2026) on average account value **> €1,000,000**.
- **Regional Inheritance Tax — Direct Line / Spouses / Legal Cohabitants (2026):**

| Region | Direct-Line Brackets & Rates |
| --- | --- |
| **Flanders** | €0–€50k: **3%** · €50k–€250k: **9%** · >€250k: **27%** *(separate movable vs. immovable buckets)* |
| **Brussels-Capital** | €0–€50k: **3%** · €50k–€100k: **8%** · €100k–€175k: **9%** · €175k–€250k: **18%** · €250k–€500k: **24%** · >€500k: **30%** |
| **Wallonia (2026)** | €0–€12.5k: **3%** · €12.5k–€25k: **4%** · €25k–€50k: **5%** · €50k–€100k: **7%** · €100k–€150k: **10%** · €150k–€200k: **14%** · €200k–€250k: **18%** · €250k–€500k: **24%** · >€500k: **30%** |

- **Enacted 2028 Walloon Inheritance Reform** (effective **1 January 2028**): Cuts top direct-line rate **30% → 15%**, siblings **65% → 33%**, aunts/uncles/nieces/nephews **70% → 35%**, unrelated parties **80% → 40%**, plus modernized foster/blended-family rules.
- **Registered Movable Gift Tax:** Flat **3%** (direct line / partners) or **7%** (others) in Flanders & Brussels (Wallonia historically **3.3% / 5.5%**). Eliminates inheritance tax completely.
- **Harmonized 5-Year Suspect Period (unregistered bank gifts):**
  - **Wallonia:** 5 years (since Jan 2022)
  - **Flanders:** 5 years (since **1 Jan 2025**, raised from 3 yrs)
  - **Brussels-Capital:** 5 years (since **1 Jan 2026**, raised from 3 yrs)

---

### 3.7 Inbound Expat Regime (BBIB / RSII & BBIO / RSICI — Law of 18 December 2025)

Retroactively effective from **1 January 2025** and fully applied in **2026** (Circular Letter 2026/C/51):

| Parameter | Prior Regime (2022–2024) | 2026 Regime (Law of 18 Dec 2025) |
| --- | --- | --- |
| **Tax-free expense allowance** | 30% of gross remuneration | **35%** of gross remuneration |
| **Annual allowance ceiling** | **€90,000 cap** | **ABOLISHED (uncapped)** |
| **Minimum gross salary (BBIB)** | **€75,000 / year** | **€70,000 / year** |
| **Minimum salary (BBIO researchers)** | None | **None** (diploma/R&D criteria only) |
| **60-month lookback rule** | Non-resident, >150 km from BE border, no BE non-resident prof. income | **Unchanged** |
| **Application window** | 3 months from employment start | **3 months** from employment start |
| **Duration** | 5 years (+3 years extension) | **5 years (+3 years extension)** |

*(Caveat: NSSO/RSZ social security treatment of amounts exceeding the legacy cap may diverge from FPS Finance tax treatment — verify payroll configuration per employee.)*

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 `BeCountryFinanceHandler` Parameter Table

| Parameter Key | Value / Config | Notes |
| --- | --- | --- |
| `countryCode` | `"BE"` | ISO 3166-1 alpha-2 |
| `currency` | `"EUR"` | 2 decimal places; banker's rounding at tax return line level |
| `fiscalYearDefault` | `{ startMonth: 1, startDay: 1, endMonth: 12, endDay: 31 }` | Configurable per company articles |
| `idPatterns.vat` | `/^BE[01]\d{9}$/` + Mod-97 validator | Strip separators/whitespace before check |
| `idPatterns.enterprise` | `/^[01]\d{9}$/` + Mod-97 validator | KBO / BCE |
| `idPatterns.establishment` | `/^[2-8]\d{9}$/` + Mod-97 validator | Branch location ID |
| `idPatterns.nationalId` | `/^\d{2}(0[0-9]\|1[0-2]\|2[0-9]\|3[0-2]\|4[0-9]\|5[0-2])(0[0-9]\|[12]\d\|3[01])\d{5}$/` + Mod-97 (2000 rule prepend `"2"`) | NISS / BIS (`00` & months `20–32`/`40–52`) |
| `idPatterns.paymentRef` | `/^\d{12}$/` + Mod-97 (`0 -> 97`) | OGM / VCS structured reference |
| `vat.rates` | `{ standard: 0.21, intermediate: 0.12, reduced: 0.06, zero: 0.00 }` | Effective 1 Mar 2026: `HOTEL_ACCOMMODATION` → `0.12`; `PHYTOPHARMACEUTICAL` & catering soft drinks → `0.21` |
| `vat.smallBusinessThreshold` | `25000` (BE) / `100000` (EU SME total) | Art. 56bis / EU SME scheme |
| `vat.filingDeadlines` | `{ monthly: 20, quarterly: 25, annualClientListing: "03-31", clientListingMin: 250 }` | Next working day shift; no corrective return post-deadline |
| `vat.provisionAccountActiveFrom` | `"2026-05-01"` | Replaces legacy VAT current account |
| `vat.fxSource` | `"ECB"` | Daily ECB rate on chargeability date |
| `cit.standardRate` | `0.25` | VenB / ISoc |
| `cit.smeReducedRate` | `0.20` | First `100000` EUR |
| `cit.smeMinDirectorRemuneration` | `51000` (BIK cap `0.20` of *granted* pay, startup exempt FY 1–4) | AY 2027 (Law 15 Jul 2026: `25000 × 2.0592 = 51480 → 51000`); employee excess BIK `7.5%` separate assessment |
| `cit.drdAcquisitionThreshold` | `2500000` *(do NOT use 4M)* | Non-small <10% must be financial fixed asset (Act 18 Jul 2025); DBI-bevek gains `5%` separate tax (Law 18 Dec 2025) |
| `cit.groupContribution` | `{ minOwnership: 0.90, minYears: 5 }` | Art. 205/5 WIB92; note Cayman tax look-through |
| `cit.iidDeductionRate` | `0.85` | Effective 3.75% (model Pillar Two QDMTT 15% floor if rev ≥ €750M) |
| `cit.investmentDeduction` | `{ ordinarySme: 0.10, digitalSme: 0.20, thematicSme: 0.40, thematicLargeAy2026: 0.30, thematicLargeAy2027: 0.40, techOneShot: 0.135, techSpread: 0.205 }` | Plus R&D tax credit option; unlimited SME carry-forward |
| `cit.prepaymentSurchargeRate` | `0.0675` | VA1–VA4 credits: `[0.09, 0.075, 0.06, 0.045]` |
| `cit.biztaxDeadlineMonths` | `7` | Portal: Biztax (Form 275.1) |
| `wht.standardRate` | `0.30` | Dividends, interest, royalties |
| `wht.vvprBisRate` | `0.15` (`< 2026-07-01`) / `0.18` (`>= 2026-07-01`) | Program Law 29/30 May 2026 |
| `wht.liquidationReserve` | `{ upfront: 0.10, waitYears: 3, legacy5yExit: 0.05, legacyEarlyUnder5y: 0.20, interim3yExit: 0.065, newExitFromFyEnd20251231: 0.098, earlyUnder3y: 0.30 }` | Combined = `(0.10 + exit) / 1.10`; early `<3y` = `40/110 = 36.36%` |
| `wht.dividendExemptBasket` | `833` (max reclaim `249.90`) | AY 2027 personal dividends |
| `pit.brackets2026` | `[{ max: 16720, rate: 0.25 }, { max: 29510, rate: 0.40 }, { max: 51070, rate: 0.45 }, { max: Infinity, rate: 0.50 }]` | IY 2026 / AY 2027 |
| `pit.taxFreeAllowance2026` | `11550` (Art. 134: `0.25 ≤ 11750`, `0.30 ≤ 16720`) | Extra dep `1980`, single-parent `1980`, care-dep ≥66 `5950` |
| `pit.maritalQuotientAy2027` | `{ workingAge: 11780, bothPensionAge: 12790 }` | Law 15 Jul 2026 |
| `pit.flatExpensesEmployee2026` | `{ rate: 0.30, cap: 6070 }` | Liberal prof. / helping spouse 5% cap: `5340`; director: `{ rate: 0.03, cap: 3200 }` |
| `pit.municipalSurtaxDefault` | `0.07` | Configurable per NIS postal code (0%–9%) |
| `pit.bbszAnnualCap` | `731.28` | Non-deductible special social contribution (scale-based; €40.34/mo on €12,500/qtr) |
| `payroll.employeeRszRate` | `0.1307` | Manual workers on 108% base |
| `payroll.employerRszBaseRate` | `0.25` (`0.1988` basic + `0.0512` moderation; total ~27% w/ sectoral) | Cap basic rate above **€86,700/qtr** (1 Jan 2026); Wijninckx **12.5%** |
| `payroll.fiscalWorkBonusAug2026` | `{ trancheA: 0.3314, trancheB: 0.63 }` | Effective 1 Aug 2026 (NOT 63% across both) |
| `payroll.withholdingScaleNov2026` | `{ relief: 3089.63 }` | Effective 1 Nov 2026 |
| `payroll.minimumWageMonthly` | `2233.61` | Effective 1 Jul 2026 (indexed) |
| `payroll.dimonaRequired` | `true` (IN before start, OUT next working day) | DmfA quarterly end of next month |
| `cgt.financialAssets2026` | `{ rate: 0.10, annualExempt: 10000, carryFwdPerYr: 1000, maxCarryFwdYears: 5, stepUpDate: "2025-12-31", muniSurtax: false }` | No muni surtax on 10%/scale/16.5%/internal 33% (speculative 33% keeps surtax); Art. 1:14 close family; 16.5% BE→non-EEA legal person w/ €1M/5y exempt; exit charge & RPB note |
| `wealth.securitiesAccountTax` | `{ rate: 0.0030, threshold: 1000000 }` | Doubled from 0.15% June 2026 |
| `expat.bbib2026` | `{ allowanceRate: 0.35, cap: null, minSalary: 70000 }` | Retroactive to 1 Jan 2025 |
| `eInvoicing` | `{ mandatoryFrom: "2026-01-01", penaltySpacingMonths: 3, selfBillingToleranceUntil: "2026-06-30", format: "PEPPOL_BIS_3.0_UBL_2.1", standard: "EN16931", network: "PEPPOL_4_CORNER", creditNoteSameFormat: true, b2cHospitality: "GKS_2.0" }` | Store XML + delivery receipt + companion PDF |
| `exportDialects` | `["INTERVAT_XML", "MAR_PCMN_CSV", "NBB_XBRL_BE_GAAP", "PEPPOL_BIS_3.0_UBL", "BELCOTAX_281_XML", "DMFA_XML"]` | Statutory 7-year archive (15/25 yr real estate) |
| `retentionYears` | `{ general: 7, invoices: 7, realEstateVat: 15, qualifyingLease: 25 }` | Law of 18 Dec 2025 rollback |
| `auditThresholds` | `WVV Art. 1:24` (`BS <= 6M`, `Rev <= 11.25M`, `FTE <= 50`) | Exceed >1 for 2 FYs → statutory auditor |

---

### 4.2 Complete 2026 Worked Demo Scenario

**Entity Profile:** `DemoConsult BV/SRL` (SME consulting company, Flanders municipality with **7.0%** *gemeentebelasting*, VAT-registered quarterly filer, Peppol-enabled, calendar FY 2026 / AY 2027).
- **Revenue (net B2B domestic consulting):** **€200,000.00** (+ 21% VAT = **€42,000.00** output VAT; gross billed **€242,000.00** via Peppol BIS 3.0 XML)
- **Operating expenses (net domestic B2B purchases):** **€17,500.00** (+ 21% VAT = **€3,675.00** input VAT; gross **€21,175.00**)
- **Staff:** 1 Belgian resident white-collar employee (PC 200), total gross annual salary **€50,000.00**
  - Employee RSZ (13.07%): `€50,000.00 × 13.07%` = **€6,535.00**
  - Employer RSZ (25.00% basic illustrative rate): `€50,000.00 × 25.00%` = **€12,500.00** *(~€13,500.00 at ~27% incl. sectoral/moderation charges)*
  - Total employer payroll cost: `€50,000.00 + €12,500.00` = **€62,500.00**
- **Pre-tax Accounting / Taxable Profit:** `€200,000.00 − €17,500.00 − €62,500.00` = **€120,000.00** (no disallowed expenses / DNA)

#### Step 1 — VAT (BTW / TVA via Intervat, quarterly by 25th)
| Line | Amount (EUR) |
| --- | ---: |
| Output VAT (21% × €200,000.00) | €42,000.00 |
| Less deductible input VAT (21% × €17,500.00) | −€3,675.00 |
| **Net VAT payable to FPS Finance** | **€38,325.00** |

#### Step 2 — Corporate Income Tax (VenB / ISoc — AY 2027, via Biztax)
> **Applicability:** On the **employee-only** facts above (1 employee, no natural-person director paid ≥€51,000, beyond yr 1–4 startup window), **Case B (25% = €30,000.00)** applies. **Case A (20% slice = €25,000.00)** applies only if a natural-person director is paid **≥€51,000** (AY 2027 minimum, Law 15 Jul 2026) or the company is in its **first 4 financial years** (startup exemption).

| Scenario | Slice 1 (≤€100k) | Slice 2 (€20k excess) | Total ISoc | Effective Rate | After-Tax Profit | Max Surcharge if €0 Prepaid (6.75%) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Case B — Standard 25% *(employee-only facts)*** | €25,000.00 (25%) | €5,000.00 (25%) | **€30,000.00** | **25.00%** | **€90,000.00** | €2,025.00 *(wiped by €22,500 VA1 by 10 Apr 2026)* |
| **Case A — SME 20% Met** *(illustrative: ≥€51k natural-person director pay or startup FY 1–4)* | €20,000.00 (20%) | €5,000.00 (25%) | **€25,000.00** | **20.83%** | **€95,000.00** | €1,687.50 *(wiped by €18,750 VA1 by 10 Apr 2026)* |

#### Step 3 — Employee Personal Income Tax & Net Take-Home (IY 2026 / AY 2027)
| Line | Calculation | Amount (EUR) |
| --- | --- | ---: |
| Gross annual salary | — | €50,000.00 |
| Less employee RSZ (13.07%) | `€50,000.00 × 0.1307` | −€6,535.00 |
| Gross taxable remuneration | — | €43,465.00 |
| Less 2026 flat-rate expenses | `min(30% × €43,465.00 = €13,039.50, €6,070.00)` | −€6,070.00 |
| **Net taxable income** | — | **€37,395.00** |
| Bracket 1 (€0 – €16,720 @ 25%) | `€16,720.00 × 0.25` | €4,180.00 |
| Bracket 2 (€16,720 – €29,510 @ 40%) | `€12,790.00 × 0.40` | €5,116.00 |
| Bracket 3 (€29,510 – €37,395 @ 45%) | `€7,885.00 × 0.45` | €3,548.25 |
| Gross federal base tax | `4,180.00 + 5,116.00 + 3,548.25` | €12,844.25 |
| Less tax-free allowance credit | `€11,550.00 × 0.25` | −€2,887.50 |
| **Net federal PIT (*hoofdsom*)** | — | **€9,956.75** |
| Plus municipal surtax (7.0%) | `€9,956.75 × 0.07` | +€696.97 |
| **Total PIT (federal + municipal)** | — | **€10,653.72** |
| Special Social Security Contribution (BBSZ) | `€40.34/mo × 12` on €50,000 (€12,500/qtr; non-deductible — below €731.28 cap) | €484.08 |
| **Estimated Net Annual Cash to Employee** | `€50,000.00 − €6,535.00 − €10,653.72 − €484.08` | **€32,327.20** *(€2,693.93/mo; 64.65% of gross)* |

#### Step 4 — Shareholder Profit Distribution Comparison (Illustrative Case A: €95,000.00; Employee-Only Case B: €90,000.00)

| Distribution Path | Upfront 10% Levy | Dividend WHT | Total Distribution Tax | Net Cash to Shareholder | Combined CIT + Dist. Rate (on €120k) |
| --- | ---: | ---: | ---: | ---: | ---: |
| **Case B — Standard Dividend (30%)** | €0.00 | €27,000.00 | €27,000.00 | **€63,000.00** *(+€249.90 reclaim on €833)* | **47.50%** |
| **Case B — VVPRbis (18%, paid ≥1 Jul 2026)** | €0.00 | €16,200.00 | €16,200.00 | **€73,800.00** | **38.50%** |
| **Case A — Standard Dividend (30%)** | €0.00 | €28,500.00 | €28,500.00 | **€66,500.00** *(+€249.90 reclaim on €833)* | **44.58%** |
| **Case A — VVPRbis (18%, paid ≥1 Jul 2026)** | €0.00 | €17,100.00 | €17,100.00 | **€77,900.00** | **35.08%** |
| **Case A — New Liquidation Reserve (FYE ≥31 Dec 2025, 3-yr wait)** | €8,636.36 *(on €86,363.64 reserve)* | €8,463.64 *(9.8%)* | €17,100.00 *(18.00%)* | **€77,900.00** *(€86,363.64 if formally liquidated; 30% WHT = 36.36% if `<3 yrs`)* | **35.08%** |
| *(Legacy ref: Case A VVPRbis paid ≤30 Jun 2026, 15%)* | €0.00 | €14,250.00 | €14,250.00 | *€80,750.00* | *32.71%* |

#### Full Cash Reconciliation Check
- **Case B (employee-only facts, 25% CIT + VVPRbis 18%):** OpEx **€17,500.00** + Employee net **€32,327.20** + Shareholder net **€73,800.00** + Gov take (`RSZ emp €6,535.00 + RSZ er €12,500.00 + PIT/muni €10,653.72 + BBSZ €484.08 + ISoc €30,000.00 + WHT €16,200.00` = **€76,372.80**) = **€200,000.00** *(exact, €0.00 variance)*.
- **Case A (illustrative 20% met + VVPRbis 18% / New Liquidation Reserve):** OpEx **€17,500.00** + Employee net **€32,327.20** + Shareholder net **€77,900.00** + Gov take (`RSZ emp €6,535.00 + RSZ er €12,500.00 + PIT/muni €10,653.72 + BBSZ €484.08 + ISoc €25,000.00 + WHT/LR €17,100.00` = **€72,272.80**) = **€200,000.00** *(exact, €0.00 variance; VAT of €38,325.00 is cash-flow neutral pass-through).*

---

## 5. Official Sources & Verification Date

**Verified:** 20 December 2026

- **FPS Finance (*FOD Financiën / SPF Finances*)** — [finances.belgium.be](https://finances.belgium.be)
  - Periodic VAT return & Intervat: [finances.belgium.be — Intervat](https://finances.belgium.be/fr/E-services/Intervat/comment-utiliser-intervat/deposer-declaration-periodique)
  - 2025/2026 VAT chain reform & deadlines: [nouvelle-chaine-tva-20250131.pdf](https://finances.belgium.be/sites/default/files/downloads/nouvelle-chaine-tva-20250131.pdf)
  - Payroll withholding 2026 formula: [precompte_professionnel/calcul](https://finances.belgium.be/fr/entreprises/impot_des_societes/Precomptes/precompte_professionnel/calcul/)
  - 2026 PIT brackets, basic allowance & flat expenses (IY 2026 / AY 2027), advance payments, Biztax, EU SME VAT scheme, CARF/DAC8: [finances.belgium.be](https://finances.belgium.be)
- **Federal E-Invoicing Portal (BOSA / FPS Finance)** — [efacture.belgium.be](https://efacture.belgium.be)
  - Scope & mandatory B2B rules: [pour-qui-la-facturation-electronique-deviendra-t-elle-obligatoire](https://efacture.belgium.be/fr/article/pour-qui-la-facturation-electronique-deviendra-t-elle-obligatoire)
  - Archiving & 7-year retention (guidance 8 Apr 2026): [comment-conserver-des-factures-recues-la-facturation-electronique](https://efacture.belgium.be/fr/article/comment-conserver-des-factures-recues-la-facturation-electronique)
  - Structured credit notes FAQ: [FAQ questions spécifiques](https://efacture.belgium.be/fr/FAQ/questions-specifiques-sur-la-facturation-electronique)
- **Belgian Official Gazette (*Moniteur Belge / Belgisch Staatsblad*) & Justel**
  - Royal Decree No. 1 (VAT invoicing, registers & deadlines): [ELI 1992/12/29/1992003823](https://www.ejustice.just.fgov.be/eli/arrete/1992/12/29/1992003823/justel)
  - Key 2025–2026 Acts: Law of 18 December 2025 (BBIB/BBIO 35% uncapped / €70k min & 7-year retention rollback, MB/BS 30 Dec 2025); Law of 16 March 2026 (DAC8/CARF, MB/BS 1 Apr 2026); Law of 6 April 2026 (10% Capital Gains Tax, retro. 1 Jan 2026); Program Law of 29/30 May 2026 (VVPRbis 18%, Liquidation Reserve 9.8%, ATSA 0.30%, anti-Phoenix rule, MB/BS 1 Jun 2026).
- **NSSO / RSZ / ONSS (Social Security Portal)** — [socialsecurity.be](https://www.socialsecurity.be)
  - Dimona & DmfA declarations: [which-declarations.htm](https://www.socialsecurity.be/site_fr/employer/infos/employers_nsso/which-declarations.htm)
  - DmfA deadlines & amendments: [DMFA instructions](https://www.socialsecurity.be/employer/instructions/dmfa/fr/latest/instructions/socialsecuritycontributions/prescription.html)
- **FPS Employment (*FOD WASO / SPF Emploi*) & National Labour Council**
  - 1 July 2026 Minimum Remuneration (€2,233.61/mo): [emploi.belgique.be](https://emploi.belgique.be/fr/themes/international/detachement/conditions-de-travail-respecter-en-cas-de-detachement-en-1?id=38255) | [cnt-nar.be](https://cnt-nar.be/fr/dossiers-thematiques/salaire-minimum)
- **National Bank of Belgium (NBB) — Central Balance Sheet Office** — [nbb.be](https://www.nbb.be)
  - Annual accounts XBRL filing, WVV Art. 1:24–1:25 thresholds & 2026 filing fees (€67.00 / €89.40 / €379.50).
- **Internal Cross-References**
  - [finance-accounting-be/SKILL.md](../../platform-skills/finance-accounting-be/SKILL.md)
  - [finance-accounting-be/employment.md](../../platform-skills/finance-accounting-be/employment.md)

---

## Independent Grok 4.7 Review Verification (2026-12-20)

All findings from the independent Grok 4.7 adversarial review were verified and incorporated into this dossier:
- **Minimum director pay (AY 2027, Law 15 Jul 2026, FPS coeff 2.0592):** corrected to **€51,000** (`€25,000 × 2.0592 = €51,480 → €51,000`) across §2.1, `cit.smeMinDirectorRemuneration`, and demo; clarified **20% BIK cap** applies to director pay *actually granted* and employee excess flat-rate BIK triggers **7.5% separate assessment**.
- **VAT (RD 14 Feb 2026 / circ. 2026/C/36):** moved phytopharmaceutical products & mixtures to **21%** from 1 Mar 2026; soft drinks / low-alcohol drinks in restaurants/catering stay **21%** (cut to 12% not adopted).
- **CIT incentives & DRD:** thematic investment deduction for large companies **40%** in AY 2027 (was 30% in AY 2026); added **20.5% spread** technology deduction & tax credit option; kept DRD acquisition test at **€2,500,000** (did NOT code €4M) with **Programme Act 18 Jul 2025** financial-fixed-asset condition for non-small companies; added **5% separate tax** on DBI-bevek/DRD fund exempt gains (Law 18 Dec 2025), **group contribution** (90%/5 yrs), and **Cayman tax**.
- **Payroll & PIT (AY 2027):** employer RSZ quarterly cap **€86,700/qtr** from 1 Jan 2026 and white-collar **19.88% + 5.12% = 25.00%**; Wijninckx **12.5%** in 2026; fiscal work bonus from 1 Aug 2026 **33.14% Tranche A / 63% Tranche B**; 1 Nov 2026 withholding scale (**€3,089.63** relief); ordinary extra dependant **€1,980** (€5,950 = care-dependent parent/sibling ≥66), single-parent **€1,980**, liberal professions & helping spouse 5% cap **€5,340**; marital quotient **€11,780** working-age / **€12,790** both pension age; Art. 134 progressive allowance credit (**25% ≤€11,750, 30% to €16,720**).
- **CGT (Law 6 Apr 2026, circ. 2026/C/74) & distributions:** 10%, substantial-holding scale, 16.5% (≥20% Belgian company → non-EEA legal person, €1M/5-yr exempt), and internal 33% (Art. 1:14 control incl. close family) are **without municipal surtax** (speculative 33% keeps surtax); added exit charge & RPB/IPM note; liquidation reserve early distributions (**20% WHT <5 yrs** pre-31 Dec 2025 / **30% WHT <3 yrs** = `40/110 = 36.36%` post-31 Dec 2025 & 3-yr option) and abolition of legacy 20% VVPRbis for post-2025 shares.
- **Identifiers, e-invoicing & demo arithmetic:** updated National number regex for BIS months `20–32`/`40–52` and `00`; added e-invoicing 3-month penalty spacing rule and self-billing tolerance to **30 Jun 2026**; fixed demo BBSZ to **€40.34/mo = €484.08/yr** (net cash **€32,327.20** = **€2,693.93/mo**; `64.65%` of gross) and reconciled **Case B** (employee-only facts: 25% CIT = €30,000, gov take €76,372.80 with 18% VVPRbis) vs illustrative **Case A** (20% met w/ ≥€51k director or yr 1–4 startup: gov take €72,272.80) exactly to **€200,000.00**.
