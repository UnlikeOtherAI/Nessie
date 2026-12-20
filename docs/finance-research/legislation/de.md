# Germany (DE) — 2026 Commercial & Personal Financial and Tax Legislation Dossier

**Jurisdiction:** Federal Republic of Germany (`DE`)
**Currency:** Euro (`EUR`, ISO 4217 numeric `978`)
**Verification Date:** `2026-12-20`
**Scope:** Statutory tax, accounting, payroll, e-invoicing, reporting, and personal finance rules in force for calendar year **2026** (plus enacted 2027–2032 transitions), cross-checked against existing Nessie platform skills (`docs/platform-skills/finance-accounting-de/SKILL.md` and `employment.md`) and official German federal sources (BMF, BZSt, ELSTER, Gesetze-im-Internet, BGBl.).

> **Key 2026 Enacted Legislative Highlights**
> - **Tax Relief & Tariff (`SteFeG`, BGBl. 2024 I Nr. 449):** 2026 Grundfreibetrag **€12,348** (€24,696 joint), updated § 32a EStG brackets, SolZ exemption **€20,350** (€40,700 joint), Kindergeld **€259/mo**, Kinderfreibetrag **€9,756** combined (incl. BEA).
> - **Corporate Investment Programme (`Investitionssofortprogramm`, BGBl. 2025 I Nr. 161):** Declining-balance depreciation ("Investitions-Booster" up to 3× straight-line, max 30% p.a.) for movable assets acquired 1 Jul 2025–31 Dec 2027; **Forschungszulage** cap raised to **€12M** with **20% overhead flat rate** and **€100/hr** own-work rate from 1 Jan 2026; **Körperschaftsteuer** phased cut from 15% to 10% enacted for **2028–2032** (1% per year).
> - **Gastronomy VAT:** Permanent **7%** reduced VAT rate on **restaurant food** (dine-in, take-away, delivery) restored **1 Jan 2026**; beverages remain **19%**.
> - **Crypto Reporting (`KStTG` / DAC8):** Effective **1 Jan 2026**; CASPs collect customer & transaction data throughout 2026 for first BZSt filing by **31 Jul 2027** (self-certification deadline **1 Jan 2027**; fines up to **€50,000**).
> - **Labour & Payroll 2026:** Statutory minimum wage **€13.90/hr**; Minijob threshold **€603/mo**; Midijob **€603.01–€2,000.00/mo** (`Faktor F = 0.6619`); unified national BBGs (no West/East split since 2025); average GKV Zusatzbeitrag **2.9%**.
> - **Retention (`BEG IV`, effective 1 Jan 2025):** Booking vouchers & VAT invoices reduced from 10 to **8 years**; books, inventories, financial statements remain **10 years**; correspondence remains **6 years**.
> - **B2B E-Invoicing Transition:** Receipt mandatory since **1 Jan 2025**; issuance mandatory from **1 Jan 2027** if 2026 turnover > €800,000, and **1 Jan 2028** for all remaining domestic B2B issuers (excl. Kleinunternehmer & invoices ≤ €250).

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Attribute | Value / Detail |
| --- | --- |
| **ISO 3166-1 / 4217** | `DE` / `EUR` |
| **Standard Tax Year** | Calendar year (`1 Jan – 31 Dec`). Corporations may elect a deviating fiscal year (*abweichendes Wirtschaftsjahr*, § 4a EStG / § 7 Abs. 4 KStG) with tax-office approval where applicable. |
| **Federal Tax Ministry** | Bundesministerium der Finanzen (**BMF**) — [bundesfinanzministerium.de](https://www.bundesfinanzministerium.de/) |
| **Local Tax Assessment Offices** | **Finanzämter** (administered by the 16 *Bundesländer*) — primary assessment for ESt, KSt, USt, GewSt base (*Messbetrag*), LSt. |
| **Federal Central Tax Office** | Bundeszentralamt für Steuern (**BZSt**) — [bzst.de](https://www.bzst.de/) — issues `USt-IdNr.`, `W-IdNr.`, `IdNr.`, handles ZM, DAC7/DAC8, § 50a/§ 50d WHT refunds, CbCR, Pillar Two. |
| **Electronic Filing Portal** | **ELSTER** (`Mein ELSTER` / ERiC API) — [elster.de](https://www.elster.de/) |
| **Statutory Registers / Publication** | **Handelsregister** (*Amtsgericht*, HRA/HRB) via [handelsregister.de](https://www.handelsregister.de/); **Unternehmensregister** / **Bundesanzeiger** ([unternehmensregister.de](https://www.unternehmensregister.de/), [bundesanzeiger.de](https://www.bundesanzeiger.de/)) for financial statement filing. |
| **Social Insurance & Labour Registry** | **Betriebsnummern-Service** (Bundesagentur für Arbeit) & **Deutsche Rentenversicherung (DRV)**; Minijob-Zentrale for marginal employment. |

### Statutory Identifiers & Validation Regexes

| Identifier | Legal Basis | Format Notes | Regex (Strict / Normalised) |
| --- | --- | --- | --- |
| **USt-IdNr.** (EU VAT ID) | § 27a UStG | `DE` + 9 digits (last digit = mod-11 check digit per ISO 7064, Mod 11,10). | `^DE\d{9}$` |
| **W-IdNr.** (Economic ID, phased in from Nov 2024) | § 139c AO | `DE` + 9 digits + `-` + 5-digit business suffix (e.g. `DE123456789-00001`). Assigned automatically by BZSt to economically active entities/individuals. | `^DE\d{9}-\d{5}$` |
| **Steuernummer** (Local Tax Number) | AO / Landesrecht | Format varies by *Bundesland* (10–11 digits, e.g. `12/345/67890` or `123/456/78901`). Standardised **ELSTER Steuernummer** is **13 digits** (`FFBB0UUUUPPPP`, where `FF` = state/office prefix). | Unified 13-digit ELSTER: `^\d{13}$`<br>Display (formatted): `^\d{2,5}[/\s-]?\d{2,5}[/\s-]?\d{2,5}$` |
| **Steuer-ID / IdNr.** (Personal Tax ID) | § 139b AO | Lifetime 11-digit number for natural persons (first digit `1–9`, ISO 7064 Mod 11,10 check digit; among first 10 digits, exactly one digit appears 2× or 3× and the rest ≤1×). | `^[1-9]\d{10}$` |
| **Handelsregister-Nr.** (Commercial Register) | HGB / HRV / MoPeG | Register section (`HRA` = partnerships/sole merchants, `HRB` = corporations GmbH/UG/AG, `GnR` = cooperatives, `GsR` = *Gesellschaftsregister* for registered GbR/eGbR, `PR` = partnerships of professionals, `VR` = associations) + space + numeric + optional `B`/`M` suffix (historic Berlin/Munich). Usually paired with *Amtsgericht* city. | `^(HRA|HRB|GnR|GsR|PR|VR)\s?\d{1,6}\s?[A-Z]?$` |
| **Betriebsnummer** (Employer Establishment ID) | § 18i SGB IV | 8-digit establishment number issued by Bundesagentur für Arbeit (used in DEÜV & SV reporting; last digit is check digit). | `^\d{8}$` |

### Territorial VAT Exclusions (§ 1 Abs. 2 UStG)

The following German territories are **excluded from the German VAT territory** (*Drittlandsgebiet* for VAT purposes — supplies there are generally treated as exports/imports rather than domestic taxable supplies):
- **Büsingen am Hochrhein** (municipality surrounded by Swiss customs territory — Swiss customs/MWST rules apply)
- **Insel Helgoland** (North Sea island — outside both EU customs territory and EU VAT territory)
- Also note **free ports** (*Freihäfen* / Bremerhaven, Cuxhaven, etc.) remain part of domestic VAT territory for consumption but have special customs/bonded warehousing rules.

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporate Income Tax (*Körperschaftsteuer* — KSt) & Trade Tax (*Gewerbesteuer* — GewSt)

| Parameter | 2026 Statutory Rule | Legal Basis / Notes |
| --- | --- | --- |
| **Körperschaftsteuer (KSt)** | **15.00%** | § 23 Abs. 1 KStG. Flat rate on taxable corporate income (*zu versteuerndes Einkommen*). |
| **Solidaritätszuschlag (SolZ) on KSt** | **5.50%** of KSt (= **0.825%** of profit) | § 4 SolzG. No exemption threshold for corporations. |
| **Effective KSt + SolZ** | **15.825%** | `15% × 1.055`. |
| **Enacted Future KSt Reduction (2028–2032)** | **2028:** 14% · **2029:** 13% · **2030:** 12% · **2031:** 11% · **2032+:** 10% | *Gesetz für ein steuerliches Investitionssofortprogramm* (BGBl. 2025 I Nr. 161, § 23 Abs. 1 KStG). Combined KSt+SolZ falls from 15.825% (2026–2027) to **10.55%** by 2032. |
| **Gewerbesteuer (GewSt) Formula** | `Gewinn (± Hinzurechnungen/Kürzungen, rounded down to €100) × 3.5% × Hebesatz` | § 11 & § 16 GewStG. Not deductible as a business expense for KSt or GewSt (§ 4 Abs. 5b EStG). |
| **Municipal Hebesatz Range** | Minimum **200%** in 2026 (**280% minimum from 2027**, BGBl. 2026 I Nr. 197; § 16 Abs. 4 GewStG); typical urban range **380%–490%**; extreme outliers up to **~900%+** (e.g. Dierfeld 900%, low-tax enclaves like Grünwald ~240%, Monheim ~250%). | Reference major cities (2026): **Berlin 410%** (`14.35%`), **Munich 490%** (`17.15%`), **Frankfurt am Main 460%** (`16.10%`), **Hamburg 470%** (`16.45%`). |
| **Combined Corporate Tax (KSt + SolZ + GewSt)** | **~22.8% – ~47.3%** overall; **~29.8% – ~33.0%** in major German cities. | Example: Berlin (410%) = **30.175%**; Munich (490%) = **32.975%**. |
| **Trade Tax Add-Backs / Deductions** | **25%** add-back on financing costs exceeding **€200,000** (§ 8 Nr. 1 GewStG: 100% debt interest, 20% movable rent/lease, 50% immovable rent/lease, 25% royalties). | Deductions include 1.2% of property unit value (*erweiterte Kürzung* available for pure real-estate holding companies). |
| **Loss Carryback (*Verlustrücktrag*)** | Up to **€1,000,000** (single) / **€2,000,000** (joint) to **2 preceding years** (KSt/ESt only; **no carryback** for GewSt). | § 10d Abs. 1 EStG / § 8 Abs. 1 KStG. Temporarily expanded pandemic limits (€10M/€20M) expired after 2023. |
| **Loss Carryforward & Mindestbesteuerung** | Indefinite carryforward. Full offset up to **€1,000,000**, plus **70%** (2024–2027, incl. **2026**) / **60%** (from **2028**) of excess taxable income for KSt & ESt. **GewSt** remains **€1,000,000 + 60%** in all years (incl. 2026). | § 10d Abs. 2 EStG (*Wachstumschancengesetz*), § 10a GewStG. Note **change-of-control forfeiture** (§ 8c KStG) if >50% of shares transfer within 5 years (unless *Fortführungsgebundener Verlustvortrag* § 8d KStG applies or built-in gains exist). |
| **Interest Barrier (*Zinsschranke*)** | Net interest expense deductible up to **30% of tax EBITDA**. **Cliff threshold (*Freigrenze*): €3,000,000** — if net interest is **`< €3,000,000`**, the 30% EBITDA cap does not apply; **at `≥ €3,000,000`**, the cap applies to the **entire** net interest expense (not an allowance). Escape & standalone clauses also apply. | § 4h Abs. 2 S. 1 Buchst. a EStG / § 8a KStG. Disallowed interest & unused EBITDA carry forward (EBITDA: 5 years; interest: indefinite). |
| **Participation Exemption (§ 8b KStG)** | **Dividends:** **95%** exempt (5% non-deductible deemed expense = ~1.5% effective tax) **if shareholding ≥ 10%** at beginning of calendar year (KSt) and **≥ 15%** for GewSt (§ 9 Nr. 2a/7 GewStG). **Capital gains on shares:** **95%** exempt **regardless of holding %** (KSt & GewSt). | § 8b Abs. 1, 2, 4, 5 KStG. Note: losses on shares are non-deductible (§ 8b Abs. 3 KStG). |
| **Accelerated Depreciation ("Investitions-Booster")** | Temporary declining-balance depreciation (*degressive AfA*) up to **3× linear rate, max 30% p.a.** for movable fixed assets acquired **1 Jul 2025 – 31 Dec 2027**. **§ 7 Abs. 2a EStG EV AfA:** **75% / 10% / 5% / 5% / 3% / 2%** (Years 1–6), **no pro-rata** in acquisition year, **no § 7g Abs. 5 Sonder-AfA combination**; **§ 6 Abs. 1 Nr. 4 EStG EV list-price cap** for 0.25% monthly private-use rule: **€100,000** gross. | *Investitionssofortprogramm* (BGBl. 2025 I Nr. 161), § 7 Abs. 2 & Abs. 2a EStG, § 6 Abs. 1 Nr. 4 EStG. |
| **R&D Tax Credit (*Forschungszulage*, FZulG)** | **2026 limits:** Eligible base cap **€12,000,000/yr** (up from €10M in 2024–2025). Credit rate: **25%** standard / **35% for SMEs** (max **€4.2M/yr** credit for SMEs). **Contract R&D** (EU/EWR): **70%** of invoice eligible. **Own-work rate** (sole traders/partners): **€100/hr** (max 40 hrs/wk). **Overhead flat rate:** **20%** on eligible direct costs for projects **starting after 31 Dec 2025**, calculated **inside the €12M cap** (**excl. sole-trader/partner *Eigenleistungen***). | FZulG as amended by *Wachstumschancengesetz* & *Investitionssofortprogramm*. Refundable cash credit even in loss years (offset against KSt/ESt). Requires BSFZ certificate. |
| **Pillar Two Global Minimum Tax (`MinStG`)** | **15%** effective minimum tax for multinational & large domestic groups with consolidated revenue **≥ €750M** in ≥2 of 4 preceding fiscal years (QDMTT, IIR from 2024, **UTPR** from 2025/2026). | *Mindeststeuergesetz* (MinStG, EU Dir. 2022/2523). Filing due 15 months after FY end (18 months for first transition year). |

#### Corporate Tax Prepayments & Filing Deadlines

| Obligation | Prepayments / Payment Dates | Annual Return Deadline (ELSTER) |
| --- | --- | --- |
| **Körperschaftsteuer (KSt)** | **10 Mar, 10 Jun, 10 Sep, 10 Dec** (§ 31 KStG / § 37 EStG) | **31 Jul** of following year (unrepresented; **TY 2026 due Monday 2 August 2027** per § 108 Abs. 3 AO, since 31 July 2027 is Saturday). With tax advisor (§ 149 Abs. 3 AO): **last day of Feb** of T+2 *(TY 2024 final pandemic transition was **30 Apr 2026**; TY 2025 due **1 Mar 2027** since 28 Feb 2027 is Sunday; TY 2026 due **29 Feb 2028**)*. |
| **Gewerbesteuer (GewSt)** | **15 Feb, 15 May, 15 Aug, 15 Nov** (§ 19 GewStG) | Same ELSTER deadlines as KSt (**Monday 2 Aug 2027** unrepresented for TY 2026 / **29 Feb 2028** with advisor). |

---

### 2.2 Value Added Tax (*Umsatzsteuer* — USt)

#### 2026 VAT Rates

| Rate | Scope / Key Categories |
| --- | --- |
| **19% (Standard)** | General goods and services, software/SaaS, consulting, **all beverages** (including take-away coffee, soft drinks, beer, wine; *exception: milk-mix drinks ≥75% milk stay **7%***). |
| **7% (Reduced)** | Staple foods, milk-mix drinks **≥75% milk**, books/e-books/newspapers, public transport (incl. long-distance rail), cultural events/museums, hotel stays, **restaurant & catering food** (*permanently restored 7% from 1 Jan 2026 for dine-in, take-away, and delivery; other drinks remain 19%*, § 12 Abs. 2 Nr. 15 UStG). |
| **0% (Zero-rated / *Nullsteuersatz*)** | Supply & installation of qualifying **photovoltaic (solar) systems** ≤30 kWp or on residential/public buildings (§ 12 Abs. 3 UStG) — retains full input VAT deduction; also exports outside EU (§ 4 Nr. 1a UStG) and intra-EU supplies (§ 4 Nr. 1b UStG) with valid `USt-IdNr.` and proof of dispatch (*Gelangensbestätigung*). |
| **Exempt (no input VAT deduction)** | Banking/financial services, insurance, medical/healthcare, residential long-term leasing (§ 4 Nr. 12 UStG — B2B commercial lease option available), education (§ 4 Nr. 21 UStG). |

#### Key VAT Thresholds & Schemes (2026)

| Scheme / Obligation | 2026 Threshold / Rule | Legal Basis |
| --- | --- | --- |
| **Kleinunternehmerregelung (Domestic Small Business)** | Prior-year net turnover **≤ €25,000** **AND** current-year net turnover **≤ €100,000**. **Hard real-time cutoff:** exceeding €100,000 in-year immediately ends exemption from that very transaction onward. No VAT charged; no input VAT deducted. | § 19 UStG (reformed 1 Jan 2025 under JStG 2024; net turnover basis). |
| **EU Cross-Border SME Scheme** | EU-wide annual turnover **≤ €100,000** (+ domestic threshold of the target Member State). Administered via BZSt with `-EX` suffix ID (`DE...-EX`). | § 19a UStG (EU Dir. 2020/285, from 1 Jan 2025). |
| **Ist-Versteuerung (Cash Accounting)** | Prior-year total turnover **≤ €800,000** (or *Freiberufler*, or entities exempt from HGB/AO double-entry bookkeeping). VAT due upon cash receipt rather than invoice issuance. | § 20 UStG (raised from €600k by *Wachstumschancengesetz*). |
| **USt-Voranmeldung (UStVA) Periodicity** | Prior-year VAT liability **> €9,000:** **Monthly**<br>**€2,000.01 – €9,000:** **Quarterly** (default)<br>**≤ €2,000:** Tax office may **exempt** from UStVA (annual return only).<br>**Startups (Years 1–2):** Monthly default relaxed under transitional rule (quarterly if expected annual VAT ≤ €9,000; monthly if > €9,000, or if VAT refund/fraud risk). | § 18 Abs. 2 UStG (raised from €7,500 / €1,000 effective 2025). |
| **UStVA Filing & Payment Deadline** | **10th day** after the reporting period (month/quarter). | § 18 Abs. 1 UStG. |
| **Dauerfristverlängerung (Permanent Extension)** | **+1 month** filing & payment extension. Monthly filers pay **Sondervorauszahlung = 1/11** of prior-year total UStVA payments (due 10 Feb each year, credited in Dec UStVA). Quarterly filers pay **no** special advance. | § 18 Abs. 6 UStG / §§ 46–48 UStDV. |
| **Zusammenfassende Meldung (ZM)** | Mandatory for intra-EU B2B goods supplies, triangulation, and reverse-charge services (§ 3a(2) UStG — reported in **UStVA Kennzahl 21**). **Monthly** (by 25th of following month) if intra-EU goods > **€50,000/qtr**; otherwise **quarterly** (services-only may file quarterly). | § 18a UStG (BZSt). |
| **Intrastat (Destatis)** | Separate thresholds per flow direction:<br>**Arrivals (*Eingang*):** **€3,000,000/yr**<br>**Dispatches (*Versendung*):** **€1,000,000/yr**<br>Due by the **10th working day** of the following month via IDEV / `eSTATISTIK.core`. | AStatG / Destatis. |
| **FX Conversion for VAT** | Generally **BMF monthly average exchange rates** (*Umsatzsteuer-Umrechnungskurse*). Daily bank/ECB reference rates require explicit tax office approval under § 16 Abs. 6 UStG (and must be documented). | § 16 Abs. 6 UStG. |
| **OSS (One-Stop Shop)** | EU B2C distance-sales threshold **€10,000** (EU-wide total). Optional filing via BZSt (`BOP`). | § 18j UStG. |
| **VAT Reverse Charge (§ 13b UStG)** | Applies to cross-border B2B services received, domestic construction services, mobile phones/chips/metals >€5,000, certain real-estate transfers, and emissions allowances. | § 13b UStG. |

---

### 2.3 Withholding Taxes (*Quellensteuern*)

| Payment Type | Statutory Rate (Incl. SolZ) | Exemptions / Treaty Relief |
| --- | --- | --- |
| **Dividends (*Kapitalertragsteuer*, KapESt)** | **25.00% + 5.5% SolZ = 26.375%** | Corporate recipients holding ≥10% (KSt) / EU Parent-Subsidiary Directive (PSD, ≥10%, 12-month holding): **0%** via BZSt exemption certificate (*Freistellungsbescheinigung*), or refund for corporate non-residents down to 15.825% under § 44a(9) EStG where applicable. |
| **Interest (general bank/bond)** | 0% on standard corporate loans / non-convertible bonds to non-residents; **26.375%** on profit-participating loans, convertible bonds, or German bank interest (*Abgeltungsteuer* for residents). | EU Interest & Royalties Directive (IRD, ≥25% associated company). |
| **Royalties, IP, Artistic/Sports & Board Fees (§ 50a EStG)** | **15.00% + 5.5% SolZ = 15.825%** (30% + SolZ = **31.65%** for supervisory board fees). | EU IRD / DTT relief via BZSt electronic portal (`BZSt Online-Portal`, Form R-1 / exemption certificate prior to payment). Quarterly declaration due 10th day after quarter end. |
| **Construction WHT (*Bauabzugsteuer*, § 48 EStG)** | **15%** on gross construction invoices unless supplier presents a valid *Freistellungsbescheinigung*. | De minimis €5,000/yr (€15,000 for VAT-exempt landlords). |
| **Anti-Treaty-Shopping Rule (§ 50d Abs. 3 EStG)** | Denies WHT relief where a foreign entity lacks sufficient economic substance/activity, unless its shareholders would independently qualify for equivalent treaty/EU relief or stock-exchange/principal-purpose exception applies. | Strengthened under AbzStEntModG (2021); applied strictly by BZSt in 2026. |

---

### 2.4 Local, Business & Transaction Taxes

#### Real Estate Transfer Tax (*Grunderwerbsteuer* — GrESt) by Bundesland (2026)

| Bundesland | Rate | Bundesland | Rate |
| --- | ---: | --- | ---: |
| **Bayern (Bavaria)** | **3.5%** | **Berlin** | **6.0%** |
| **Baden-Württemberg** | **5.0%** | **Hessen** *(note: Hessengeld subsidy for first-time buyers)* | **6.0%** |
| **Niedersachsen (Lower Saxony)** | **5.0%** | **Mecklenburg-Vorpommern** | **6.0%** |
| **Rheinland-Pfalz** | **5.0%** | **Brandenburg** | **6.5%** |
| **Sachsen-Anhalt** | **5.0%** | **Nordrhein-Westfalen (NRW)** | **6.5%** |
| **Thüringen** | **5.0%** | **Saarland** | **6.5%** |
| **Bremen** *(raised 1 Jul 2025)* | **5.5%** | **Schleswig-Holstein** | **6.5%** |
| **Hamburg** | **5.5%** | **Sachsen (Saxony)** | **5.5%** |

*Share-deal rule (§ 1 Abs. 2a/2b/3 GrEStG):* Transfer of **≥90%** of interests/shares in a real-estate-owning partnership or corporation within **10 years** triggers GrESt.

#### Property Tax (*Grundsteuer*) — 2025/2026 Reform
Effective **1 January 2025**, the Federal Constitutional Court-mandated reform replaced historic 1964/1935 unit values (*Einheitswerte*) with 2022 valuation dates (*Hauptfeststellungsstichtag 01.01.2022*):
- **Federal Model (*Bundesmodell*, 11 states incl. Berlin, NRW, RLP, BB, SH, ST, MV, TH, HB, SL, SN):** Based on land area, *Bodenrichtwert*, property type, rent tier, and building age. *(BFH affirmed core constitutionality of the Federal Model in December 2025, though valuation-outlier objections continue.)*
- **5 State-Specific Models (Öffnungsklausel):**
  - **Baden-Württemberg:** Modified land-value model (*Bodenwertmodell*).
  - **Bayern:** Pure area model (*Flächenmodell* — land + floor area, value-independent).
  - **Hessen:** Area-factor model (*Flächen-Faktor-Modell*).
  - **Niedersachsen:** Area-location model (*Flächen-Lage-Modell*).
  - **Hamburg:** Residential-location model (*Wohnlagenmodell*).
- **Payment dates:** Typically quarterly (**15 Feb, 15 May, 15 Aug, 15 Nov**), or annual (**1 Jul**) if elected.

---

### 2.5 Statutory Accounting, Financial Reporting & Audit

- **GAAP:** **HGB** (German Commercial Code) mandatory for statutory individual accounts and tax tie-in (*Maßgeblichkeitsprinzip*). **IFRS** mandatory only for consolidated accounts of capital-market-oriented entities (§ 315e HGB); optional for other consolidated accounts (and informational IFRS only alongside HGB individual accounts).
- **Standard Charts of Accounts (*Kontenrahmen*):** **SKR03** (process-oriented, common for SMEs/services/startups) and **SKR04** (balance-sheet/financial-statement-oriented, aligned with § 266/§ 275 HGB — standard for corporations).

#### HGB Size Classes (§§ 267, 267a HGB — +25% Inflation Adjustment, EU Dir. 2023/2775)

Applies for fiscal years beginning on or after **1 Jan 2024** (2-of-3 criteria crossed on **two consecutive balance sheet dates**):

| Size Class | Balance Sheet Total (EUR) | Net Turnover / 12 mo (EUR) | Avg. Employees | Statutory Audit (§ 316 HGB) | Publication (*Unternehmensregister*) |
| --- | ---: | ---: | ---: | --- | --- |
| **Micro (*Kleinstkapitalgesellschaft*, § 267a)** | ≤ **450,000** | ≤ **900,000** | ≤ **10** | No | Deposit only (*Hinterlegung*, abridged balance sheet, no notes required). |
| **Small (*Kleine*, § 267 Abs. 1)** | ≤ **7,500,000** | ≤ **15,000,000** | ≤ **50** | No | Abridged balance sheet & notes (no P&L disclosure). |
| **Medium (*Mittelgroße*, § 267 Abs. 2)** | ≤ **25,000,000** | ≤ **50,000,000** | ≤ **250** | **Yes** | Full P&L (condensed gross profit permitted), balance sheet, notes, management report. |
| **Large (*Große*, § 267 Abs. 3)** | > **25,000,000** | > **50,000,000** | > **250** | **Yes** | Full publication of all statements & auditor's report. |

- **Disclosure Deadline:** **12 months** after fiscal year end (**4 months** for capital-market-oriented companies) to the **Unternehmensregister** (electronic XML/XBRL submission; penalties up to €25,000+ via *Bundesamt für Justiz*).
- **E-Bilanz (§ 5b EStG):** Electronic transmission of tax balance sheet & P&L in **XBRL** via ELSTER. Mandatory **Taxonomy Version 6.9** for fiscal years beginning after **31 Dec 2025** (i.e. **FY 2026**; includes WZ2025 / NACE 2.1 codes and `W-IdNr.` GCD fields). **Taxonomy Version 6.10** (published 1 Apr 2026) is **optional for FY 2026** and applies mandatorily for FYs beginning after **31 Dec 2026** (**FY 2027**). Uncondensed account-level trial balance proof (*unverdichteter Kontennachweis*) required where mapped.

#### Retention Periods (GoBD, § 147 AO, § 14b UStG, BEG IV from 1 Jan 2025)

| Record Category | Period | Legal Basis / Starting Point |
| --- | :---: | --- |
| **Books, journals, annual financial statements, opening balances, inventories, management reports, GoBD *Verfahrensdokumentation*** | **10 years** | **§ 147 Abs. 1 Nr. 1 AO** (and customs documents **Nr. 4a**; end of calendar year of last entry/preparation). |
| **Booking vouchers (*Buchungsbelege*) & VAT invoices (issued & received)** | **8 years** | **§ 147 Abs. 1 Nr. 4 AO** & § 14b Abs. 1 UStG (*reduced from 10 yrs by BEG IV effective 1 Jan 2025*). Note: preserve **original XML** for e-invoices; special 10-yr periods persist for real-estate § 15a UStG adjustments and suspended tax audits (§ 171 AO). |
| **Commercial letters (*Handels-/Geschäftsbriefe*), other tax-relevant docs, & wage accounts (*Lohnkonten*)** | **6 years** | **§ 147 Abs. 1 Nr. 2, Nr. 3, and Nr. 5 AO** (received/sent commercial letters & other tax-relevant docs); § 41 Abs. 1 EStG (through 6th calendar year after last wage entry). |

---

### 2.6 E-Invoicing, CTC, Audit Files & Fiscalization

#### Domestic B2B E-Invoicing Rollout (§ 14 & § 27 Abs. 38 UStG)

> Germany does **not** yet operate mandatory real-time CTC clearance to the tax authority in 2026 (aligned later with EU **ViDA** timeline). Structured e-invoice exchange is strictly B2B seller-to-buyer, separate from ELSTER returns.

| Milestone | Date | Rule |
| --- | --- | --- |
| **Mandatory Receipt** | **1 Jan 2025** | **All** domestic businesses (incl. Kleinunternehmer) must be able to receive EN 16931 e-invoices (an email inbox suffices legally). |
| **Transition Phase 1 (2025–2026)** | **Through 31 Dec 2026** | All issuers may still issue paper invoices, or non-structured PDF/electronic invoices with **recipient consent**. |
| **Issuance Mandate — Large Issuers** | **1 Jan 2027** | Issuers with **2026 total turnover > €800,000** must issue EN 16931 e-invoices for in-scope domestic B2B supplies. |
| **Transition Phase 2 (2027)** | **Through 31 Dec 2027** | Issuers with 2026 turnover **≤ €800,000** and legacy **EDI** formats (non-EN 16931) may continue with recipient consent. |
| **Full Issuance Mandate** | **1 Jan 2028** | Universal mandatory EN 16931 e-invoicing for all in-scope domestic B2B supplies (incl. EDI migration). |
| **Permanent Exemptions** | Ongoing | **Kleinunternehmer** (§ 19 UStG) issuers; **small-value invoices ≤ €250 gross** (§ 33 UStDV); **transport tickets** (§ 34 UStDV); **VAT-exempt supplies** under § 4 Nr. 8–29 UStG. |

- **Accepted Formats (EN 16931):**
  - **XRechnung** (pure XML — UBL 2.1 or UN/CEFACT CII; mandatory for German public-sector B2G with `Leitweg-ID`).
  - **ZUGFeRD** (hybrid PDF/A-3 + embedded `factur-x.xml`, v2.0.1+ / v2.3+ using profile **`EN16931`**, **`COMFORT`**, **`EXTENDED`**, or **`XRECHNUNG`** — *NOT* `MINIMUM`, `BASIC-WL`, or **`BASIC`**, which are **not EN 16931** and legally count only as "sonstige Rechnungen").
  - Plain PDF/TIFF/JPEG are **not** e-invoices.
- **Audit Files & Accounting Exchange:**
  - **DATEV EXTF** (industry de facto accountant-handoff CSV dialect; spec details in Section 4).
  - **GoBD / GDPdU (`Z3` data access):** Machine-readable export with XML index (`index.xml`) for tax audits (*Betriebsprüfung*).
  - **KassenSichV & TSE (`§ 146a AO`):** Certified **Technische Sicherheitseinrichtung (TSE)** mandatory for electronic cash registers/POS; standardized export via **DSFinV-K**. **Mandatory ELSTER POS registration** (*Mitteilung nach § 146a Abs. 4 AO*) launched **1 Jan 2025** (legacy systems due **31 Jul 2025**; new systems/decommissionings/TSE swaps due within **1 month**).

---

## 3. Personal Taxes (Individuals, Sole Traders, Directors, Investors, Expats)

### 3.1 Tax Residency & Exit Tax

- **Unlimited Tax Liability (*unbeschränkte Steuerpflicht*, § 1 EStG):** Triggered by a **domicile (*Wohnsitz*, § 8 AO)** in Germany or **habitual abode (*gewöhnlicher Aufenthalt*, § 9 AO)** exceeding **6 consecutive months** (short interruptions ignored). Taxed on worldwide income.
- **Exit Tax (*Wegzugsbesteuerung*, § 6 AStG):** Applies on departure from Germany (after 7 of the last 12 years of unlimited liability) for individuals holding **≥ 1%** in any corporation (domestic or foreign) within the past 5 years. Deemed disposal at fair market value; **7-year instalment deferral** available on application (generally with collateral; EU/EWR returns within 7 years/12 years extendable cancel tax).
- **Investment Fund Exit Tax (§ 19 Abs. 3 InvStG, from 1 Jan 2025):** Extended exit tax covers privately held **investment fund / ETF shares** where the taxpayer held **≥ 1%** of the fund in the past 5 years **OR** acquisition cost of that **single fund is ≥ €500,000** at exit (not aggregated across separate funds).

### 3.2 Personal Income Tax (*Einkommensteuer* — ESt 2026)

#### § 32a Abs. 1 EStG Exact Statutory Tariff Formula (Tax Year 2026)

Let $x$ = taxable income (*zu versteuerndes Einkommen*, rounded **down** to full EUR). Resulting ESt is rounded **down** to full EUR. *(Joint-filing Ehegattensplitting: halve combined $x$, apply formula, double result — brackets double exactly.)*

| Zone | Single Taxable Income $x$ (EUR) | Joint Splitting $2x$ (EUR) | Marginal Rate | Exact Statutory Formula |
| --- | --- | --- | --- | --- |
| **0 (Nullzone / Grundfreibetrag)** | `0 – 12,348` | `0 – 24,696` | **0%** | `0` |
| **1 (Progressionszone 1)** | `12,349 – 17,799` | `24,698 – 35,598` | **14% → ~24%** | `(914.51 × y + 1,400) × y`, where `y = (x − 12,348) / 10,000` |
| **2 (Progressionszone 2)** | `17,800 – 69,878` | `35,600 – 139,756` | **~24% → 42%** | `(173.10 × z + 2,397) × z + 1,034.87`, where `z = (x − 17,799) / 10,000` |
| **3 (Proportionalzone 1 / Spitzensteuersatz)** | `69,879 – 277,825` | `139,758 – 555,650` | **42%** | `0.42 × x − 11,135.63` |
| **4 (Proportionalzone 2 / Reichensteuer)** | `≥ 277,826` | `≥ 555,652` | **45%** | `0.45 × x − 19,470.38` |

*Boundary continuity verified:* `ESt(12,348)=0`, `ESt(17,799)=1,034`, `ESt(17,800)=1,035`, `ESt(69,878)=18,213`, `ESt(69,879)=18,213`, `ESt(277,825)=105,550`, `ESt(277,826)=105,551`.

#### Key 2026 Personal Surcharges, Allowances & Tax Classes

| Item | 2026 Value / Rule |
| --- | --- |
| **Solidaritätszuschlag (SolZ)** | **5.5%** of assessed ESt, **ONLY above** exemption threshold (*Freigrenze*): **€20,350** ESt (single) / **€40,700** ESt (joint). **Mitigation zone (*Milderungszone*):** capped at **11.9%** of `(ESt − €20,350)` — full 5.5% rate reached at ESt ≈ **€37,838.28** (single) / **€75,676.56** (joint). *(Does NOT apply to flat Abgeltungsteuer — SolZ always applies from €0 above SPB.)* |
| **Kirchensteuer (KiSt)** | **8%** of ESt in **Bavaria (BY)** & **Baden-Württemberg (BW)**; **9%** in the other 14 Bundesländer (members of recognised churches only). Deductible as *Sonderausgabe* (§ 10 Abs. 1 Nr. 4 EStG). |
| **Arbeitnehmer-Pauschbetrag** | **€1,230/yr** (standard employee deduction, § 9a EStG). |
| **Sonderausgaben-Pauschbetrag** | **€36/yr** (single) / **€72/yr** (joint). |
| **Kindergeld (2026)** | **€259 / month** per child (€3,108/yr). |
| **Kinderfreibetrag (2026)** | **€9,756/yr** combined per child (**€6,828** subsistence + **€2,928** BEA; €3,414 + €1,464 per parent). Automatic *Günstigerprüfung* vs Kindergeld. |
| **Steuerklassen (Wage Tax Classes)** | **I** (single/divorced/widowed), **II** (single parent, €4,260 relief + €240/extra child), **III** (married higher earner, paired w/ V), **IV** (married equal earners / optional `IV mit Faktor`), **V** (married lower earner, paired w/ III), **VI** (second & subsequent jobs). *(Note: Class III/V abolished reform deferred — Classes I–VI remain active in 2026.)* |
| **Filing Deadlines (ELSTER)** | **31 Jul** of following year (unrepresented; **TY 2026 due Monday 2 August 2027** per § 108 Abs. 3 AO, since 31 July 2027 is Saturday); **last day of Feb T+2** with tax advisor (TY 2025 → **1 Mar 2027**; TY 2026 → **29 Feb 2028**). Voluntary returns (*Antragsveranlagung*): **4 years** after tax year end. Prepayments: **10 Mar, 10 Jun, 10 Sep, 10 Dec**. |

### 3.3 Self-Employed: *Freiberufler* vs *Gewerbetreibende*

| Feature | *Freiberufler* (Liberal Professions, § 18 EStG) | *Gewerbetreibende* (Commercial Traders, § 15 EStG) |
| --- | --- | --- |
| **Accounting Method** | **EÜR** (cash-basis, § 4 Abs. 3 EStG) **regardless of turnover** (double-entry optional). | **EÜR** if below § 141 AO thresholds; **mandatory Bilanzierung** (double-entry) if turnover **> €800,000** **OR** profit **> €80,000** (raised by *Wachstumschancengesetz*). Registered merchants (*e.K./OHG/KG/GmbH*) always do HGB double-entry. |
| **Trade Tax (GewSt)** | **Exempt** (no *Gewerbeanmeldung*, no GewSt). | Subject to GewSt **above €24,500** annual allowance (§ 11 Abs. 1 GewStG). Personal ESt credit = **4.0 × Steuermessbetrag** (§ 35 EStG, offsetting GewSt fully up to Hebesatz **400%**; effective KiSt/SolZ interaction applies). |
| **Health Insurance** | Free choice between voluntary **GKV** or private **PKV** (no employer share). | Same (voluntary GKV or PKV). |
| **Pension / KSK** | Generally exempt from statutory RV except *verkammert* professions (*Versorgungswerke*: doctors, lawyers, architects, engineers), teachers, midwives, and artists/publicists via **Künstlersozialkasse (KSK)**. **KSK employer-side levy (*Künstlersozialabgabe*):** **4.9%** (2026, down from 5.0% in 2023–2025) **→ 5.0% (2027)**, paid by client businesses commissioning creative freelancers. | Exempt unless *Handwerker* (master craftsmen mandatory for 18 years) or "solo self-employed with one main client" (*arbeitnehmerähnliche Selbstständige*, § 2 S. 1 Nr. 9 SGB VI). |

*Retained-earnings election (**§ 34a EStG**, *Thesaurierungsbegünstigung*):* Optional flat tax on retained profits of sole traders/partnerships follows a phased path **28.25% → 27% → 26% → 25%** (plus SolZ; recapture tax applies upon later withdrawal).

### 3.4 Employment & Social Security (2026 — Unified West/East)

Since **1 January 2025**, Germany uses **unified nationwide** social security ceilings (*Beitragsbemessungsgrenzen* — no East/West split).

- **Statutory Minimum Wage (*Mindestlohn*, 2026):** **€13.90 / hour** gross (from 1 Jan 2026; sector-specific binding rates may be higher).
- **Statutory Minimum Annual Leave:** **20 days** (5-day week) / 24 working days (6-day week), *BUrlG*. Working-time cap: 8 hrs/day (10 hrs averaged back to 8 hrs, *ArbZG § 3*).
- **Sick Pay Continuation (*EFZG § 3*):** Up to **6 weeks** at 100% pay after 4 weeks of employment.

#### 2026 Social Security Rates & Ceilings

| Branch | Total Rate | Employer Share | Employee Share | 2026 Monthly Cap (BBG) | 2026 Annual Cap (BBG) |
| --- | :---: | :---: | :---: | ---: | ---: |
| **Pension (RV)** | **18.60%** | **9.30%** | **9.30%** | **€8,450.00** | **€101,400.00** |
| **Unemployment (AV)** | **2.60%** | **1.30%** | **1.30%** | **€8,450.00** | **€101,400.00** |
| **Health (GKV Base)** | **14.60%** | **7.30%** | **7.30%** | **€5,812.50** | **€69,750.00** |
| **GKV Zusatzbeitrag (2026 avg)** | **2.90%** *(fund-specific ~2.18%–4.3%+)* | **1.45%** | **1.45%** | **€5,812.50** | **€69,750.00** |
| **Long-Term Care (PV — standard)** | **3.60%** *(base)* | **1.80%** *(Saxony: **1.30%**)* | **1.80%** *(Saxony: **2.30%**)* | **€5,812.50** | **€69,750.00** |
| *— PV childless surcharge (age ≥23)* | *+0.60%* | *0.00%* | *+0.60% (total 2.40%)* | *€5,812.50* | *€69,750.00* |
| *— PV multi-child discount (under 25)* | *−0.25% per child (2nd–5th)* | *0.00%* | *−0.25% (2ch), −0.50% (3ch), −0.75% (4ch), −1.00% (5+ch)* | *€5,812.50* | *€69,750.00* |
| **Insolvency Levy (U3)** | **0.15%** | **0.15%** | **0.00%** | RV/AV base | €101,400.00 |
| **U1 (sick pay) / U2 (maternity) / BG** | Fund-/sector-specific | 100% Employer | 0.00% | KV/PV or BG base | — |
| **Standard Totals (non-Saxony, 1 child, avg ZB)** | **42.30%** *(+0.15% U3)* | **21.15%** *(+0.15% U3 = 21.30%)* | **21.15%** *(childless ≥23: **21.75%**)* | — | — |

- **PKV Opt-Out Threshold (*Jahresarbeitsentgeltgrenze*, JAEG 2026):** General **€77,400/yr** (€6,450.00/mo); special pre-2003 PKV grandfathering **€69,750/yr** (€5,812.50/mo).
- **Minijob (*Geringfügigkeitsgrenze*, 2026):** **€603.00 / month** (€7,236/yr), dynamically indexed to €13.90 minimum wage.
  - Commercial employer levies (~**31.17%** total to *Minijob-Zentrale*): **15%** RV + **13%** KV + **2%** Pauschsteuer + **0.8%** U1 + **0.22%** U2 + **0.15%** U3.
  - Employee: **3.6%** RV (opt-out available to waive RV obligation).
- **Midijob (*Übergangsbereich*, 2026):** **€603.01 – €2,000.00 / month**, **`Faktor F = 0.6619`**. Employee pays sliding-scale reduced SV while earning full pension credits; employer bears standard share (higher near €603, tapering to parity at €2,000).
- **Payroll Compliance Workflow:**
  - **ELStAM:** Electronic tax card retrieval (class, church tax, child allowances).
  - **Lohnsteuer-Anmeldung (LStA):** Due **10th day** after period (monthly if prior-year LSt > €5,000; quarterly €1,080–€5,000; annual ≤ €1,080) via ELSTER, using the official **BMF PAP 2026** (*Programmablaufplan*).
  - **SV-Beitragsnachweis:** Due 5th-last bank working day of the month; payment due **3rd-last bank working day** of the month to each health fund (*Einzugsstelle*).
  - **DEÜV:** Separate employment start/end/annual notifications (end reported with next payroll / max 6 weeks; immediate notification *Sofortmeldung* in high-risk sectors like construction, hospitality, logistics).

### 3.5 Investments, Capital Gains, Dividends, Interest, Rental & Crypto

| Asset / Income | 2026 Tax Treatment | Key Allowances & Reporting |
| --- | --- | --- |
| **Dividends, Interest, Equity/Bond/ETF Gains (private)** | **Abgeltungsteuer:** **25.00% + 5.5% SolZ = 26.375%** (+ KiSt slightly reduced via deductibility: effective **27.82%** at 8% KiSt, **27.99%** at 9% KiSt). *Günstigerprüfung* available if marginal ESt < 25%. | **Sparer-Pauschbetrag:** **€1,000** (single) / **€2,000** (joint) — *Freistellungsauftrag*. Equity ETF partial exemption (*Teilfreistellung*, InvStG): 30% exempt (mixed 15%, real estate 60%). |
| **Substantial Shareholdings (≥1% or ≥25% Dividends)** | Capital gain on **≥ 1% stake** (within 5 yrs): **Teileinkünfteverfahren (TEV)** — **60%** taxed at progressive ESt (40% exempt, § 17 EStG). Dividends on **≥ 25% stake** (or ≥1% + active role): optional election for **TEV (60%)** under § 32d(2) Nr. 3 EStG (allows deduction of 60% of actual financing costs). | Note: initial 26.375% WHT is still generally withheld and credited on ESt assessment. |
| **Private Real Estate (§ 23 EStG)** | Tax-free if held **> 10 years** (or owner-occupied in year of sale + 2 preceding calendar years). Shorter holding = progressive ESt. *3-Object Rule*: selling >3 properties in 5 years triggers commercial status. | Rental income: progressive ESt (linear building AfA 2% / 3% for post-2022 builds; temporary 5% declining-balance *degressive Wohngebäude-AfA* § 7 Abs. 5a EStG where applicable). |
| **Cryptocurrencies (private, § 23 EStG)** | Tax-free if held **> 1 year** (note: BMF circular confirms staking/lending does **not** extend 1-year holding period to 10 years!). Short-term gains (≤1 yr): progressive ESt. | **€1,000 *Freigrenze*** per calendar year (total private sales gains, incl. FX/gold). Hard cliff: €1,000.00+ = **entire gain** taxable! Staking/mining/airdrop yields = other income (§ 22 Nr. 3 EStG, €256 Freigrenze). |
| **DAC8 / `KStTG` Crypto Transparency** | **Effective 1 Jan 2026.** EU & in-scope non-EU CASPs collect KYC, tax ID, and transaction data for 2026. Customer self-certification deadline: **1 Jan 2027**. | **First annual report to BZSt due 31 Jul 2027** (automatic EU/OECD CARF exchange); administrative fines up to **€50,000** for non-compliance. |

### 3.6 Wealth, Property & Inheritance / Gift Tax

- **Net Wealth Tax (*Vermögensteuer*):** **None** (suspended since 1997; not reinstated in 2026).
- **Inheritance & Gift Tax (*Erbschaft- und Schenkungsteuer*, ErbStG):** Renewed every **10 years** (§ 14 ErbStG).

| Tax Class | Relationship | Personal Allowance (§ 16 ErbStG) | Rate Range (§ 19 ErbStG, progressive steps) |
| --- | --- | ---: | --- |
| **Class I** | Spouse / Registered Partner | **€500,000** | **7%** (≤€75k) · **11%** (≤€300k) · **15%** (≤€600k) · **19%** (≤€6M) · **23%** (≤€13M) · **27%** (≤€26M) · **30%** (>€26M) |
| **Class I** | Children / Stepchildren / Adopted (and grandchildren of deceased child) | **€400,000** | Same Class I scale (**7% – 30%**) |
| **Class I** | Grandchildren (parents living) | **€200,000** | Same Class I scale (**7% – 30%**) |
| **Class I** | Parents / Grandparents (*inheritance only*), Great-grandchildren | **€100,000** | Same Class I scale (**7% – 30%**) |
| **Class II** | Parents/Grandparents (*lifetime gift*), siblings, nieces/nephews, in-laws, divorced spouse | **€20,000** | **15%** (≤€75k) · **20%** (≤€300k) · **25%** (≤€600k) · **30%** (≤€6M) · **35%** (≤€13M) · **40%** (≤€26M) · **43%** (>€26M) |
| **Class III** | Unrelated individuals, unmarried partners, legal entities | **€20,000** | **30%** (≤€6,000,000) · **50%** (>€6,000,000) *(§ 19 Abs. 1 ErbStG)* |

*Härteausgleich (**§ 19 Abs. 3 ErbStG**):* Smoothing cap at each bracket boundary so tax on the excess above the prior threshold cannot exceed **50%** (up to 30% bracket) or **75%** (above 30% bracket).
*Versorgungsfreibetrag (**§ 17 ErbStG**):* Additional survivor allowance on inheritance — **€256,000** for spouse/registered partner (reduced by the capital value of non-taxable pension entitlements); age-scaled for children (e.g. **€52,000** age ≤5 down to **€10,300** age >20–27, likewise reduced by pension capital values).
*Business assets (§§ 13a–13b ErbStG):* 85% (*Regelverschonung*) or 100% (*Optionsverschonung*) relief available for qualifying operating business assets meeting wage-bill and holding-period tests.

### 3.7 Inbound / Expat Rules

- **No blanket expat flat-tax or 30% rebate regime in 2026.** (The draft 2024 *Wachstumsinitiative* 30%-for-3-years inbound specialist tax rebate was **not enacted**.)
- **Double Household Deduction (*Doppelte Haushaltsführung*, § 9 Abs. 1 S. 3 Nr. 5 EStG):** Expats/relocating employees maintaining a primary household outside Germany can deduct **actual accommodation costs in Germany up to €1,000/month** (excl. furnishings), **daily meal allowances** for the first **3 months**, **weekly home-trip travel (€0.30/km first 20 km, €0.38/km from 21st km)**, and qualifying relocation expenses.

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 Structured Parameter Table — `DeCountryFinanceHandler` (2026)

```typescript
export const DE_FINANCE_PARAMS_2026 = {
  jurisdiction: {
    iso: 'DE', currency: 'EUR', taxYear: { start: '01-01', end: '12-31' },
    vatTerritorialExclusions: ['Büsingen am Hochrhein', 'Helgoland'],
    identifiers: {
      ustIdNr: /^DE\d{9}$/, wIdNr: /^DE\d{9}-\d{5}$/, steuerId: /^[1-9]\d{10}$/, // ISO 7064 Mod 11,10
      steuernummerElster13: /^\d{13}$/, handelsregister: /^(HRA|HRB|GnR|GsR|PR|VR)\s?\d{1,6}\s?[A-Z]?$/, betriebsnummer: /^\d{8}$/,
    },
  },
  vat: {
    rates: { standard: 0.19, reduced: 0.07, restaurantFood: 0.07, beverages: 0.19, milkMix75Pct: 0.07, zeroSolarExport: 0.00 },
    kleinunternehmer: { priorYearMaxNet: 25_000, currentYearHardMaxNet: 100_000, euSmeMaxNet: 100_000 },
    istVersteuerungMaxPriorTurnover: 800_000, smallValueInvoiceGrossMax: 250, fxDefaultSource: 'BMF_MONTHLY_AVERAGE',
    ustvaPeriodicity: { monthlyAbovePriorVat: 9_000, exemptAtOrBelowPriorVat: 2_000, dueDay: 10 },
    dauerfristverlaengerung: { extensionMonths: 1, monthlySondervorauszahlungRatio: 1 / 11, due: '02-10' },
    zmMonthlyGoodsThresholdQuarterly: 50_000, intrastat: { arrivals: 3_000_000, dispatches: 1_000_000, dueWorkingDay: 10 },
  },
  corporate: {
    kstRate: 0.15, solzRateOnKst: 0.055, kstFutureSchedule: { 2028: 0.14, 2029: 0.13, 2030: 0.12, 2031: 0.11, 2032: 0.10 },
    gewSt: { steuermesszahl: 0.035, minHebesatz2026: 2.00, minHebesatzFrom2027: 2.80, sample: { berlin: 4.10, munich: 4.90, frankfurt: 4.60, hamburg: 4.70 } },
    lossCarrybackMax: 1_000_000, // 2 yrs back, KSt/ESt only
    lossCarryforward: { freeBase: 1_000_000, kstEstPct2024To2027: 0.70, kstEstPct2028Plus: 0.60, gewStPct: 0.60 },
    zinsschranke: { netInterestCliff: 3_000_000, ebitdaRatio: 0.30 }, // cliff: < €3M disapplies cap; >= €3M applies to ALL net interest
    participationExemption8b: { taxableRatio: 0.05, kstMinStakeDiv: 0.10, gewStMinStakeDiv: 0.15 },
    forschungszulage: { maxBase: 12_000_000, std: 0.25, sme: 0.35, contractRdRatio: 0.70, ownHourlyRate: 100, overheadFlat2026: 0.20 }, // 20% overhead inside €12M cap, excl. sole-trader Eigenleistungen
    pillarTwoMinStg: { revenueThreshold: 750_000_000, minTaxRate: 0.15 },
    wht: { kapEst: 0.25, kapEstInclSolz: 0.26375, royalties50a: 0.15, royalties50aInclSolz: 0.15825 },
    prepayments: { kst: ['03-10', '06-10', '09-10', '12-10'], gewSt: ['02-15', '05-15', '08-15', '11-15'] },
    filingDeadlines: { unrepresented: 'T+1-07-31', unrepresentedTY2026: '2027-08-02', advisorExtension: 'T+2-02-lastday' },
  },
  personal2026: {
    grundfreibetrag: 12_348, // joint: 24,696; apply ESt formula after halving for joint filing
    estBrackets: [
      { max: 12_348, fn: '0' }, { max: 17_799, fn: 'floor((914.51*y+1400)*y)', v: 'y=(x-12348)/10000' },
      { max: 69_878, fn: 'floor((173.10*z+2397)*z+1034.87)', v: 'z=(x-17799)/10000' },
      { max: 277_825, fn: 'floor(0.42*x-11135.63)' }, { max: Infinity, fn: 'floor(0.45*x-19470.38)' },
    ],
    solz: { rate: 0.055, freigrenzeSingle: 20_350, freigrenzeJoint: 40_700, milderungFactor: 0.119 },
    kirchensteuer: { BY: 0.08, BW: 0.08, default: 0.09 },
    allowances: { arbeitnehmer: 1_230, sonderausgaben: [36, 72], sparer: [1_000, 2_000], kindergeldMo: 259, kinderfreibetrag: 9_756 },
    gewStSoleTrader: { allowance: 24_500, estCreditFactor35: 4.0 },
    privateExemptYears: { crypto: 1, realEstate: 10 }, privateSalesFreigrenze: 1_000, doubleHouseholdAccommMo: 1_000,
  },
  payroll2026: {
    minimumWageHr: 13.90, minijobMo: 603.00, midijobMo: [603.01, 2_000.00], midijobFactorF: 0.6619, lstaDueDay: 10,
    bbgRvAv: { mo: 8_450.00, yr: 101_400.00 }, bbgKvPv: { mo: 5_812.50, yr: 69_750.00 }, jaeg: { general: 77_400, special: 69_750 },
    rates: {
      rv: { er: 0.093, ee: 0.093 }, av: { er: 0.013, ee: 0.013 }, kvBase: { er: 0.073, ee: 0.073 }, kvZbAvg: { er: 0.0145, ee: 0.0145 },
      pvBase: { er: 0.018, ee: 0.018, snEr: 0.013, snEe: 0.023 }, pvChildlessEe: 0.006, pvChildDiscountEe: 0.0025, u3Er: 0.0015, kskLevy: 0.049, kskLevy2027: 0.05,
    },
  },
  retentionYears: { booksStatementsInventories: 10, bookingVouchersAndInvoices: 8, businessCorrespondence: 6, wageAccounts: 6 },
  accounting: {
    charts: ['SKR03', 'SKR04'], eBilanzTaxonomy: { 2026: '6.9', 2026Optional: '6.10', 2027: '6.10' }, posForm: 'ELSTER § 146a Abs. 4 AO',
    eInvoice: { formats: ['XRechnung', 'ZUGFeRD EN16931/COMFORT/EXTENDED/XRECHNUNG'], recv: '2025-01-01', issue800k: '2027-01-01', issueAll: '2028-01-01' },
  },
} as const;
```

### 4.2 DATEV EXTF Export Dialect Specification

| Property | Specification |
| --- | --- |
| **Filename Convention** | `EXTF_Buchungsstapel.csv` (must start with `EXTF_` and end `.csv`) |
| **Header Row (Line 1)** | 31 semicolon-separated metadata fields, Format Version **`700`**, Category **`21`** (`"Buchungsstapel"`), format subtype `13` (current standard): e.g. `"EXTF";700;21;"Buchungsstapel";13;20261220120000000;;"RE";;;<Berater>;<Mandant>;20260101;4;20261201;20261231;"Dezember 2026";"NS";1;0;0;"EUR";;;;;;;;;` — key positions: field 8 Herkunft `"RE"`, field 18 `Diktatkürzel` (`"NS"`), field 19 `Buchungstyp` `1`, field 20 `Rechnungslegungszweck` `0`, field 21 `Festschreibung` `0`, **field 22** WKZ `"EUR"`. |
| **Column Header Row (Line 2)** | Exact DATEV German field names (125 columns in v13; key columns: `Umsatz (ohne Soll/Haben-Kz)`, `Soll/Haben-Kennzeichen`, `WKZ Umsatz`, `Konto`, `Gegenkonto (ohne BU-Schlüssel)`, `BU-Schlüssel`, `Belegdatum`, `Belegfeld 1`, `Buchungstext`, `Beleglink`, `EU-Land u. UStID`, `EU-Steuersatz`, `Leistungsdatum`). |
| **Automatikkonten / `BU-Schlüssel`** | Leave `BU-Schlüssel` **blank** on SKR03/SKR04 *Automatikkonten* (automatic VAT accounts) so DATEV applies built-in tax keys; use `40` only to suppress automatic tax deliberately. |
| **Delimiter / Quoting** | Semicolon (`;`); strings enclosed in ASCII double quotes (`"..."`); CRLF line endings preferred. |
| **Decimal Separator** | **Comma (`,`)** — **no thousands separator**, **always positive** amount (`1234,56`). Debit/Credit direction controlled solely by `Soll/Haben-Kennzeichen` (`"S"` = Debit, `"H"` = Credit). |
| **Date Formats** | `Belegdatum` in transaction rows: **`DDMM`** (e.g. `1512` for 15 Dec — year taken from header fiscal year). Header & `Leistungsdatum` / metadata timestamps: **`YYYYMMDD`** (`20261215`). |
| **Character Encoding** | **`CP1252` (Windows-1252 / ANSI)** default for *DATEV Kanzlei-Rechnungswesen* compatibility (avoid UTF-8 without BOM unless explicitly negotiated with the accountant, as umlauts `ä ö ü ß` corrupt). |
| **GoBD Voucher Link** | Populate `Beleglink` (`BEDI "..."` UUID/reference) or attach original e-invoice **XML** + PDF in **DATEV Unternehmen online** / archive folder to maintain § 147 AO machine-readability & audit trail. |

#### XRechnung / ZUGFeRD EN 16931 Mandatory Metadata Checklist
- `BT-1`/`BT-2`/`BT-3`/`BT-5`: Sequential invoice number, issue date (`YYYY-MM-DD`), type code (`380` invoice / `381` credit note), currency (`EUR`).
- `BT-10`: Buyer reference (`Leitweg-ID` mandatory for B2G XRechnung; PO/internal ref for B2B). `BT-72`/`BG-14`: Delivery/supply date (*Leistungsdatum*) or billing period.
- `BT-27`/`BT-30`–`BT-33` & `BT-44`/`BT-48`: Seller legal name, address, `USt-IdNr.` (`DE\d{9}`) or `Steuernummer`, GmbH/HRB/*Amtsgericht*/managing directors; buyer details & EU `USt-IdNr.` (if reverse charge).
- `BT-118`–`BT-121`: VAT category (`S` 19%/7%, `AE` reverse charge, `K` intra-EU exempt, `E` exempt, `Z` zero-rated solar/export), rate, and legal exemption text.

---

### 4.3 Complete 2026 Worked Demo Scenario — `AlpenSoft GmbH` (Berlin, Hebesatz 410%)

> **Entity Profile:** `AlpenSoft GmbH` (Kleinstkapitalgesellschaft, § 267a HGB), Berlin (**Hebesatz 410%** — *Munich 490% shown as contrast*), calendar year **2026**, double-entry HGB (`SKR03` / `SKR04`), regular VAT (*Regelbesteuerung*, Soll-Versteuerung, monthly UStVA).
> **Employee:** 1 unrelated full-time employee, Berlin, single, age 30, childless, Tax Class I, no church tax, GKV at 2026 average Zusatzbeitrag **2.90%**, gross salary **€60,000.00/yr** (€5,000.00/mo — below both KV/PV BBG €5,812.50/mo and RV/AV BBG €8,450.00/mo).
> **Shareholder:** 100% sole natural-person shareholder, Berlin, no church tax (receives full distributable net profit).

#### A. Sales Invoices & Output VAT

| Line | Supply Type & VAT Code | Net (EUR) | VAT Rate | Output VAT (EUR) | Gross (EUR) |
| --- | --- | ---: | :---: | ---: | ---: |
| 1 | Domestic B2B SaaS & consulting (SKR03 `8400` / SKR04 `4400`) | 180,000.00 | 19% | 34,200.00 | 214,200.00 |
| 2 | Domestic technical handbook / e-book print bundle (`8300` / `4300`) | 10,000.00 | 7% | 700.00 | 10,700.00 |
| 3 | EU B2B consulting — Reverse Charge § 3a(2) UStG, ZM-reported (`8336` / `4336`) | 20,000.00 | 0% | 0.00 | 20,000.00 |
| **Total** | **Net Revenue / Output VAT** | **210,000.00** | — | **34,900.00** | **244,900.00** |

#### B. Payroll (Employee Gross €60,000.00/yr = €5,000.00/mo)

| Component | Employer Rate | Employer Annual (EUR) | Employee Rate | Employee Annual (EUR) | Monthly EE (EUR) |
| --- | :---: | ---: | :---: | ---: | ---: |
| **RV (Pension)** | 9.30% | 5,580.00 | 9.30% | 5,580.00 | 465.00 |
| **AV (Unemployment)** | 1.30% | 780.00 | 1.30% | 780.00 | 65.00 |
| **GKV (7.30% + 1.45% ZB)** | 8.75% | 5,250.00 | 8.75% | 5,250.00 | 437.50 |
| **PV (Berlin base + childless surcharge)** | 1.80% | 1,080.00 | 2.40% | 1,440.00 | 120.00 |
| **Subtotal Statutory SV** | **21.15%** | **12,690.00** | **21.75%** | **13,050.00** | **1,087.50** |
| **U3 Insolvenzgeldumlage** *(excl. firm-specific U1/U2/BG)* | 0.15% | 90.00 | — | — | — |
| **Gross Salary** | — | 60,000.00 | — | 60,000.00 | 5,000.00 |
| **Total Employer Payroll Cost** | — | **72,780.00** | — | — | — |

**Employee Annual Income Tax (§ 32a EStG 2026, simplified assessment):**
- Gross €60,000.00 − *Arbeitnehmer-Pauschbetrag* €1,230.00 − *Sonderausgaben-Pauschbetrag* €36.00 − deductible employee SV (§ 10 EStG: RV €5,580.00, GKV basic `7.3%×96%+1.45%=8.458%` = €5,074.80, PV €1,440.00; *AV capped out as KV+PV > €1,900*) = `€46,639.20` → floor **`€46,639`**.
- `z = (46,639 − 17,799) / 10,000 = 2.8840` → `ESt = floor((173.10 × 2.8840 + 2,397) × 2.8840 + 1,034.87)` = **`€9,387.00`** (€782.25/mo avg); `SolZ` = **`€0.00`** (≤ €20,350 Freigrenze).
- **Employee Net Pay:** `€60,000.00 − €13,050.00 − €9,387.00` = **`€37,563.00 / yr`** (**`€3,130.25 / mo`**).

#### C. Operating Costs & Input VAT (*Vorsteuer*)

| Line | Expense Category | Net (EUR) | VAT Rate | Input VAT (EUR) | Gross (EUR) |
| --- | --- | ---: | :---: | ---: | ---: |
| 1 | Total Employer Payroll Cost (from B) | 72,780.00 | Exempt | 0.00 | 72,780.00 |
| 2 | Berlin office lease (§ 4 Nr. 12 UStG, VAT-exempt) | 18,000.00 | 0% | 0.00 | 18,000.00 |
| 3 | Cloud hosting & SaaS tools | 8,000.00 | 19% | 1,520.00 | 9,520.00 |
| 4 | Hardware AfA (non-cash depreciation; **no VAT on AfA**) | 3,000.00 | Outside scope | 0.00 | 3,000.00 |
| 5 | Tax advisor, bookkeeping & legal | 5,220.00 | 19% | 991.80 | 6,211.80 |
| 6 | Insurance, bank fees & non-VAT travel | 3,000.00 | 0% | 0.00 | 3,000.00 |
| **Subtotal** | **P&L Operating Costs** | **110,000.00** | — | **2,511.80** | **112,511.80** |
| *Memo (CapEx)* | *2026 IT equipment purchase invoice (balance sheet, not OpEx)* | *3,000.00* | *19%* | ***570.00*** | *3,570.00* |
| **Total** | **Input VAT (*Vorsteuer*, 2026 invoices)** | — | — | **3,081.80** | — |

#### D. Full-Year VAT Settlement & Pre-Tax Profit

- **Net VAT Payable (*USt-Zahllast*):** `€34,900.00 − €3,081.80` = **`€31,818.20`** *(neutral to P&L)*.
- **Taxable Corporate Profit (*Ergebnis vor Steuern = zvE = Gewerbeertrag*):** `€210,000.00 − €110,000.00` = **`€100,000.00`** *(no add-backs/deductions assumed)*.

#### E. Corporate Taxes (2026) — Berlin (410%) vs Munich Contrast (490%)

| Tax Line | Rate / Formula | Berlin (410%) | Munich Contrast (490%) |
| --- | --- | ---: | ---: |
| **Körperschaftsteuer (KSt)** | `15.00% × €100,000` | **€15,000.00** | €15,000.00 |
| **Solidaritätszuschlag on KSt** | `5.50% × €15,000` | **€825.00** | €825.00 |
| **Gewerbesteuer (GewSt)** | `€100,000 × 3.5% × Hebesatz` | **€14,350.00** *(14.35%)* | €17,150.00 *(17.15%)* |
| **Total Corporate Taxes** | — | **€30,175.00** (**30.175%**) | **€32,975.00** (**32.975%**) |
| **Distributable Net Profit (*Jahresüberschuss*)** | `€100,000 − Corp Tax` | **€69,825.00** | **€67,025.00** |

#### F. Full Dividend Distribution to Sole Individual Shareholder (Berlin)

| Distribution Scenario (No Church Tax) | Gross Dividend | Taxable Base | Personal Tax / WHT | Net Cash to Shareholder | Combined Effective Tax on €100k |
| --- | ---: | ---: | ---: | ---: | ---: |
| **A. Abgeltungsteuer** *(Sparer-Pauschbetrag exhausted elsewhere)* | €69,825.00 | €69,825.00 | KapESt €17,456.25 + SolZ €960.09 = **€18,416.34** | **€51,408.66** | **48.591%** |
| **B. Abgeltungsteuer** *(with unused €1,000 Sparer-Pauschbetrag)* | €69,825.00 | €68,825.00 | KapESt €17,206.25 + SolZ €946.34 = **€18,152.59** | **€51,672.41** | **48.328%** |
| **C. Teileinkünfteverfahren (§ 32d(2) Nr. 3 EStG election, 60%)** *(illustrative: zero other income; less €36 § 10c Sonderausgaben-Pauschbetrag)* | €69,825.00 | **€41,859.00** *(zvE)* | ESt 2026 **`€7,804.00`** + SolZ €0.00 *(initial 26.375% WHT credited via assessment)* | **€62,021.00** | **37.979%** |

---

## 5. Official Sources & Verification Date

**Verified:** `2026-12-20`

- **Income Tax Act (§ 32a EStG 2026 Tariff, § 9a, § 10d, § 17, § 23, § 32d, § 41, § 50a EStG):** [gesetze-im-internet.de/estg](https://www.gesetze-im-internet.de/estg/) · [§ 32a EStG](https://www.gesetze-im-internet.de/estg/__32a.html) · [§ 41 EStG](https://www.gesetze-im-internet.de/estg/__41.html)
- **Steuerfortentwicklungsgesetz (SteFeG):** BGBl. 2024 I Nr. 449 (30 Dec 2024)
- **Gesetz für ein steuerliches Investitionssofortprogramm:** BGBl. 2025 I Nr. 161 (18 Jul 2025) — KSt 2028–2032 cuts, degressive AfA, Forschungszulage 2026
- **BMF 2026 Payroll Calculation Plan (PAP 2026):** [bundesfinanzministerium.de — PAP 2026 PDF](https://www.bundesfinanzministerium.de/Content/DE/Downloads/Steuern/Steuerarten/Lohnsteuer/Programmablaufplan/2025-11-12-PAP-2026-bmf-schreiben.pdf?__blob=publicationFile#page=1)
- **VAT Act (UStG §§ 1, 12, 13b, 14, 14b, 16, 17, 18, 18a, 19, 19a, 20, 27):** [gesetze-im-internet.de/ustg_1980](https://www.gesetze-im-internet.de/ustg_1980/BJNR119530979.html)
- **BMF E-Invoicing FAQ & Retention Guidance:** [bundesfinanzministerium.de — E-Rechnung FAQ](https://www.bundesfinanzministerium.de/Content/DE/FAQ/e-rechnung.html)
- **Fiscal Code (AO §§ 139b, 139c, 141, 146a, 147, 149, 153):** [gesetze-im-internet.de/ao_1977](https://www.gesetze-im-internet.de/ao_1977/) · [§ 147 AO](https://www.gesetze-im-internet.de/ao_1977/__147.html)
- **Corporate Income Tax (KStG), Trade Tax (GewStG), Inheritance Tax (ErbStG), Investment Tax (InvStG):** [gesetze-im-internet.de/kstg_1977](https://www.gesetze-im-internet.de/kstg_1977/) · [gewstg](https://www.gesetze-im-internet.de/gewstg/) · [erbstg_1974](https://www.gesetze-im-internet.de/erbstg_1974/) · [§ 19 ErbStG](https://www.gesetze-im-internet.de/erbstg_1974/__19.html)
- **BZSt (W-IdNr., DAC8 / KStTG, ZM, § 50a/§ 50d):** [bzst.de](https://www.bzst.de/)
- **ELSTER (UStVA, Dauerfristverlängerung, LStA 2026, § 146a(4) POS reporting):** [elster.de — LStA 2026](https://www.elster.de/elsterweb/helpGlobal?themaGlobal=help_lsta_2026) · [ELSTER Employer](https://www.elster.de/eportal/start?themaGlobal=help_arbeitgeber_eop)
- **Social Insurance Rechengrößen 2026 & Reporting:** [bundesregierung.de](https://www.bundesregierung.de/) · [deutsche-rentenversicherung.de](https://www.deutsche-rentenversicherung.de/) · [minijob-zentrale.de](https://www.minijob-zentrale.de/)
- **Statutory Minimum Wage (€13.90/hr from 1 Jan 2026) & Working Time:** [bmas.de — Mindestlohn](https://www.bmas.de/DE/Arbeit/Arbeitsrecht/Mindestlohn/Informationen-zum-Mindestlohn/informationen-zum-mindestlohn-deutsch.html) · [ArbZG § 3](https://www.gesetze-im-internet.de/arbzg/__3.html) · [EntgFG § 3](https://www.gesetze-im-internet.de/entgfg/__3.html)
- **E-Bilanz XBRL Taxonomies (6.9 / 6.10):** [esteuer.de](https://www.esteuer.de/) · [xbrl.org](https://www.xbrl.org/)
- **Intrastat (Destatis):** [destatis.de](https://www.destatis.de/)
- **Existing Nessie DE Platform Skills:** [finance-accounting-de/SKILL.md](../../platform-skills/finance-accounting-de/SKILL.md) · [employment.md](../../platform-skills/finance-accounting-de/employment.md)

---

### Grok 4.7 Review Verification (`2026-12-20`)

Corrections applied following Grok 4.7 statutory review and Python arithmetic re-check:
- **§ 19 Abs. 1 ErbStG Class III:** Corrected bracket step from €13M to **€6,000,000** (30% ≤ €6M, 50% > €6M); added § 19 Abs. 3 *Härteausgleich* and § 17 *Versorgungsfreibetrag*.
- **TY 2026 Unrepresented Filing Deadline:** Updated KSt, GewSt, and ESt deadlines to **Monday 2 August 2027** (§ 108 Abs. 3 AO, as 31 July 2027 is Saturday).
- **§ 147 Abs. 1 AO Citations:** Fixed retention mapping (10 yrs = Nr. 1 / customs Nr. 4a; 8 yrs = vouchers Nr. 4; 6 yrs = Nr. 2, Nr. 3, and Nr. 5).
- **DATEV EXTF Header:** Fixed Herkunft `"RE"` (field 8), `Diktatkürzel` (field 18), `Buchungstyp` `1` (field 19), `Rechnungslegungszweck` `0` (field 20), `Festschreibung` `0` (field 21), and `"EUR"` in **field 22**; added *Automatikkonten* `BU-Schlüssel` note.
- **Zinsschranke (§ 4h Abs. 2 S. 1 Buchst. a EStG):** Clarified **€3,000,000 is a cliff** (`< €3M` disapplies cap), not an allowance.
- **Worked Demo Input VAT & TEV:** Separated non-cash hardware `AfA` (no VAT) from a 2026 IT equipment purchase invoice (€3,000 net, €570 Vorsteuer; P&L €110,000 and total Vorsteuer €3,081.80 reconciled); deducted €36 § 10c *Sonderausgaben-Pauschbetrag* in TEV (`zvE` €41,859, ESt **€7,804**, net **€62,021**, combined **37.979%**).
- **Additional 2026/2027 Notes:** Added § 7(2a) EStG EV AfA (75/10/5/5/3/2%, no pro-rata, no § 7g(5) combo), § 6(1) Nr. 4 EV list-price cap €100,000, GewSt min Hebesatz 280% from 2027 (BGBl. 2026 I Nr. 197), § 34a EStG path (28.25%→27%→26%→25%), Forschungszulage 20% overhead inside €12M cap excl. sole-trader *Eigenleistungen*, KSK 4.9% (2026) → 5.0% (2027), ZUGFeRD `BASIC` excluded from EN 16931, milk-mix drinks ≥75% milk at 7%, UStVA Kennzahl 21, `GsR` in Handelsregister regex, E-Bilanz 6.10 optional for FY 2026, and DAC8 self-cert 1 Jan 2027 / €50,000 fine.
