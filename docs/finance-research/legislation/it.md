# Italy (IT) — 2026 Commercial & Personal Financial and Tax Legislation Dossier

> **Verification date:** 20 December 2026  
> **Scope:** Enacted 2026 statutory rules (including *Legge di Bilancio 2025*, L. n. 207/2024, and *Legge di Bilancio 2026*, L. n. 199/2025, effective 1 January 2026), cross-checked against existing Nessie country skills (`docs/platform-skills/finance-accounting-it/SKILL.md` and `employment.md`, reviewed 7 December 2026). Pending *Legge di Bilancio 2027* proposals awaiting final vote/publication in the *Gazzetta Ufficiale* as of 20 December 2026 are explicitly separated and flagged as **not yet enacted**.  
> **Audience:** Nessie CFO & Finance engineering, product, and compliance teams (`ItCountryFinanceHandler`).  
> **Disclaimer:** Technical engineering and legislative reference — not formal tax or legal advice. Always confirm entity-specific elections, CCNL schedules, and binding rulings (*interpelli*) with an Italian *Dottore Commercialista* or *Consulente del Lavoro*.

---

## Table of Contents

1. [Jurisdiction Identity & Statutory Identifiers](#1-jurisdiction-identity--statutory-identifiers)
2. [Commercial & Corporate Taxes](#2-commercial--corporate-taxes)
   - [2.1 Corporate Income Tax (IRES & IRAP)](#21-corporate-income-tax-ires--irap)
   - [2.2 Value Added Tax (IVA)](#22-value-added-tax-iva)
   - [2.3 Withholding Taxes (Ritenute)](#23-withholding-taxes-ritenute)
   - [2.4 Local, Business & Transaction Taxes](#24-local-business--transaction-taxes)
   - [2.5 Statutory Accounting, Financial Reporting & Audit](#25-statutory-accounting-financial-reporting--audit)
   - [2.6 E-Invoicing, CTC & Fiscalization](#26-e-invoicing-ctc--fiscalization)
3. [Personal Taxes](#3-personal-taxes)
   - [3.1 Tax Residency (D.Lgs. 209/2023)](#31-tax-residency-dlgs-2092023)
   - [3.2 Personal Income Tax (IRPEF 2026)](#32-personal-income-tax-irpef-2026)
   - [3.3 Self-Employed / Partita IVA & Regime Forfettario](#33-self-employed--partita-iva--regime-forfettario)
   - [3.4 Employment, Payroll & Social Security (2026)](#34-employment-payroll--social-security-2026)
   - [3.5 Investments, Capital Gains, Dividends, Interest, Rental & Crypto](#35-investments-capital-gains-dividends-interest-rental--crypto)
   - [3.6 Wealth, Property, Inheritance & Gift Taxes](#36-wealth-property-inheritance--gift-taxes)
   - [3.7 Inbound / Expat Regimes](#37-inbound--expat-regimes)
   - [3.8 Pending 2027 Budget Law Watchlist (Not Yet Enacted)](#38-pending-2027-budget-law-watchlist-not-yet-enacted)
4. [Actionable Nessie Finance Implementation Spec](#4-actionable-nessie-finance-implementation-spec)
   - [4.1 Structured Parameter Table for `ItCountryFinanceHandler`](#41-structured-parameter-table-for-itcountryfinancehandler)
   - [4.2 Complete 2026 Worked Demo Scenario (`MilanoTech S.r.l.`)](#42-complete-2026-worked-demo-scenario-milanotech-srl)
5. [Official Sources & Verification Log](#5-official-sources--verification-log)

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Attribute | Value / Rule |
| --- | --- |
| **ISO 3166-1 alpha-2 / alpha-3 / numeric** | `IT` / `ITA` / `380` |
| **EU Member State / Eurozone / SEPA** | Yes / Yes / Yes |
| **Currency** | Euro (`EUR`, `€`, 2 decimal places) |
| **Standard Tax / Calendar Year** | 1 January – 31 December for individuals; statutory accounting year per articles of association (*statuto*) for companies (most use 1 Jan – 31 Dec) |
| **Primary Tax Authority** | **Agenzia delle Entrate** (AdE) — [agenziaentrate.gov.it](https://www.agenziaentrate.gov.it) |
| **Customs & Excise / Intrastat** | **Agenzia delle Dogane e dei Monopoli** (ADM) — [adm.gov.it](https://www.adm.gov.it) |
| **Ministry of Economy & Finance** | **MEF — Dipartimento delle Finanze** — [finanze.gov.it](https://www.finanze.gov.it) |
| **Social Security Agency** | **INPS** (*Istituto Nazionale della Previdenza Sociale*) — [inps.it](https://www.inps.it) |
| **Occupational Accident Insurance** | **INAIL** (*Istituto Nazionale Assicurazione Infortuni sul Lavoro*) — [inail.it](https://www.inail.it) |
| **Business Register** | **Registro delle Imprese** (operated by *Camere di Commercio* / InfoCamere) — [registroimprese.it](https://www.registroimprese.it) |
| **Official Legal Gazette / Consolidation** | **Normattiva** — [normattiva.it](https://www.normattiva.it) / *Gazzetta Ufficiale* |
| **Territorial VAT & Customs Exclusions** | Per DPR 633/1972 art. 1(1)(a) & art. 7 and EU VAT Directive art. 6: **Livigno**, **Campione d'Italia**, and the **Italian waters of Lake Lugano** are **outside** both the Italian/EU VAT territory and the EU customs territory. Goods shipped there are treated as exports; goods entering mainland Italy are imports; B2B services are out of scope (*fuori campo IVA*, art. 7-ter). *(Campione d'Italia also has special income tax deductions under art. 188-bis TUIR.)* |

### Statutory Tax & E-Invoicing Identifiers

| Identifier | Format / Structure | Validation Regex (Canonical) | Notes & Checksum |
| --- | --- | --- | --- |
| **Partita IVA (VAT ID)** | `IT` prefix (EU/VIES) + 11 digits (7-digit sequential + 3-digit provincial office code + 1 check digit) | `^(IT)?\d{11}$` | Check digit uses the **Luhn-variant mod-10 algorithm** (even positions ×2, subtract 9 if >9). EU SME VAT cross-border scheme entities may hold an `-EX` suffix (see §2.2). |
| **Codice Fiscale — Individual** | 16 alphanumeric chars (3 surname + 3 name + 2 year + 1 month letter + 2 day/gender + 4 Belfiore municipality/country code + 1 check letter) | `^[A-Z]{6}[0-9LMNPQRSTUV]{2}[ABCDEHLMPRST][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$` | Handles *omocodia* substitution letters (`LMNPQRSTUV` for digits `0–9`) in digits positions. Check char (16th) computed via odd/even position weight tables mod 26. |
| **Codice Fiscale — Entity / Legal Person** | 11 digits (often identical to Partita IVA at incorporation, can differ after relocation/mergers) | `^\d{11}$` | Same mod-10 check digit algorithm as Partita IVA. Both CF and P.IVA must be captured separately on entity records. |
| **Codice Destinatario SdI** | 7 uppercase alphanumeric characters (routing code for *Sistema di Interscambio*) | `^[A-Z0-9]{7}$` | `0000000` when delivering to PEC or private consumer/B2C without SDI code; `XXXXXXX` for foreign counterparties; 6-char IPA code (padded/distinct format) for B2G (*FatturaPA* PA: `^[A-Z0-9]{6}$`). |
| **PEC (Certified Email)** | Standard email format | Standard RFC 5322 email | Used as alternative SdI delivery channel when `CodiceDestinatario = "0000000"`. Mandatory for all companies and sole traders registered in *Registro delle Imprese* and professionals. |
| **REA Number** | 2-letter province code + `-` + digits (e.g., `MI-2612345`) | `^[A-Z]{2}-\d{1,8}$` | *Repertorio Economico Amministrativo* number issued by local Chamber of Commerce; mandatory on corporate stationery and FatturaPA XML (`IscrizioneREA`). |

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporate Income Tax (IRES & IRAP)

| Parameter | 2026 Statutory Rule | Legal Basis / Notes |
| --- | --- | --- |
| **IRES Standard Rate** | **24.0%** | Art. 77 TUIR (DPR 917/1986). Applies to worldwide net taxable income of resident companies (S.p.A., S.r.l., S.a.p.a., cooperatives) and Italian PEs of non-residents. |
| **IRES Premiale (20% reduced rate)** | **Expired / NOT active for FY 2026** *(one-shot FY 2025 only)* | Introduced by *Legge di Bilancio 2025* (L. n. 207/2024) as a **4 pp reduction (24% → 20%) strictly for FY 2025** (calendar-year companies), contingent on retaining ≥80% of 2024 profit to reserves, investing in Transition 4.0/5.0 assets, and meeting employment-preservation criteria (with clawback if reserves are distributed early). **Not extended for FY 2026** by L. n. 199/2025, which shifted industrial incentives toward renewed *iperammortamento*. |
| **IRAP Standard Rate** | **3.9%** | D.Lgs. 446/1997. Regional tax on net value of production (*Valore della Produzione Netta*). **Indefinite-term employee costs** (wages, INPS, INAIL, TFR) are **100% deductible** (art. 11 D.Lgs. 446/1997). Interest expense is generally non-deductible for commercial entities. |
| **IRAP Regional Variations** | **3.9% baseline; up to 4.97%** | Regions can adjust upward/downward within statutory limits (higher in regions under healthcare deficit recovery plans): e.g., **Lombardy 3.9%**, **Veneto 4.08%** *(L.R. Veneto 32/2024; Allegato C **4.55%**)*, **Toscana 3.9%**, **Emilia-Romagna 3.9%**, **Piemonte 3.9%**; **Lazio 4.82%**, **Puglia 4.82%**, **Abruzzo 4.82%**, **Calabria 4.82%**; **Campania 4.97%**, **Molise 4.97%**. **Enacted 2026 IRAP surcharges:** **L. n. 199/2025** (+2 pp for **banks → 6.65%** and **insurers → 7.90%**, **2026–2028**); **D.L. n. 21/2026 Art. 3 (conv. L. n. 49/2026)** (+2 pp for annexed ATECO activities → **5.90%**, **2026–2027**). |
| **Combined Nominal Headline Rate** | **27.9%** (standard commercial, e.g., Lombardy) | `24.0% IRES + 3.9% IRAP` (bases differ slightly due to IRAP interest/fixed-term labor adjustments). |
| **Surtaxes (Banks / Financial)** | **+3.5% IRES surcharge** for credit/financial institutions (27.5% IRES) + **+2 pp IRAP** (2026–2028, L. 199/2025) | *Note: A separate proposed 3 pp bank/insurer surcharge in the draft 2027 Budget Law was dropped in committee in Dec 2026.* |
| **Tax Loss Carryforward** | **80%** of taxable income per year, **indefinite**; **100%** for losses incurred in the **first 3 fiscal years** | Art. 84 TUIR. First-3-year 100% rule requires a genuinely new productive activity. No carryback allowed. Change-of-control / activity-change anti-abuse limits apply. |
| **Participation Exemption (PEX)** | **95% exempt** (5% taxed → **1.2% effective IRES**) | Art. 87 TUIR. Requires: (1) ≥12 months uninterrupted holding (from 1st day of 12th preceding month); (2) booked as financial fixed asset in first balance sheet; (3) subsidiary not in low-tax/black-list state; (4) commercial activity. Dividends received by Italian companies are also 95% exempt (art. 89 TUIR). |
| **Interest Limitation (ATAD)** | **30% of tax-adjusted EBITDA (*ROL fiscale*)** | Art. 96 TUIR. Net interest expense exceeding 30% of fiscal ROL is carried forward indefinitely; excess ROL carries forward for 5 years. Interest income carries forward indefinitely. |
| **Company Cars (Non-Instrumental)** | **20% IRES / 40% VAT** (standard passenger cars) | Art. 164 TUIR (cost cap €18,075.99; **70%** deduction if assigned in mixed use to employee; 100% if exclusively instrumental). |
| **Patent Box (Super-Deduction)** | **110%** of qualifying IP R&D costs | D.L. 146/2021 — extra 110% tax deduction for **IRES and IRAP** on R&D costs related to copyrighted software, patents, and industrial designs. |
| **CFC / Transfer Pricing / Fiscal Consolidation** | **15% ETR CFC test** · **Arm's-length TP** · **≥ 50% group consolidation** | **CFC** (art. 167 TUIR, 15% ETR test / QDMTT aligned); **Transfer Pricing** (art. 110(7) TUIR, Masterfile/Local File penalty protection); **Domestic tax consolidation** (*consolidato fiscale nazionale*, arts. 117–129 TUIR, ≥ 50% control). |
| **Legal Reserve (Civil Code)** | **5% of annual net profit** until reserve = **20% of share capital** | **Art. 2478-bis c.c.** (S.r.l., cross-referencing **Art. 2430 c.c.** for S.p.A.). Mandatory allocation before distributing dividends. |
| **Pillar Two (GloBE / Minimum Tax)** | **15% effective tax rate** (MNE groups ≥ **€750M** consolidated revenue) | **D.Lgs. 209/2023** (Title II), transposing EU Directive 2022/2523. Includes **IIR**, **UTPR**, and **QDMTT** (*imposta minima nazionale*). |

#### Corporate Tax Filing & Payment Calendar (2026, Calendar-Year Entities)

| Obligation | Statutory Rule | 2026 Effective Date (Weekday) | Form / Channel |
| --- | --- | --- | --- |
| **Financial statements approval** | Within 120 days of year-end (180 days if allowed by *statuto*) | **Thu 30 April 2026** (or 29 June 2026) | Shareholders' meeting (*Assemblea dei soci*) |
| **Saldo (2025 balance) + 1st Acconto (2026 advance, 40%)** | Last day of 6th month after year-end (30 June) | **Tue 30 June 2026** *(+30 days = **Thu 30 July 2026** with **+0.40%** interest)* | **Modello F24** (electronic via Entratel/Fisconline or corporate banking). Instalment plan available up to December (max 6–7 monthly instalments w/ interest). *(ISA/forfettario subjects received 2026 statutory deferral to 20 July without surcharge / 20 August with surcharge.)* |
| **2nd / Unique Acconto (2026 advance, 60%)** | Last day of 11th month after year-end (30 Nov) | **Mon 30 November 2026** | **Modello F24** — **cannot be paid in instalments**. |
| **Annual IRES Return (`Modello Redditi SC`)** | Last day of 10th month after year-end (31 Oct) | **Mon 2 November 2026** *(31 Oct 2026 is Saturday)* | Electronic via AdE (Entratel/Fisconline) |
| **Annual IRAP Return (`Dichiarazione IRAP`)** | Last day of 10th month after year-end (31 Oct) | **Mon 2 November 2026** *(31 Oct 2026 is Saturday)* | Electronic via AdE |
| **XBRL Financial Statements Filing** | Within 30 days of approval | Within 30 days of AGM (typically **May/July 2026**) | **XBRL** via *ComUnica/Telemaco* to **Registro delle Imprese** |

*(Advance payment / **acconto** thresholds — 100% historical or forecast method):*
- **IRES / IRAP:** No acconto if prior-year tax **≤ €20.66**; single November payment if **≤ €103.00**; else **40% (June) / 60% (Nov)**.
- **IRPEF / *Cedolare secca* / *Forfettario*:** No acconto if **≤ €51.65**; single November payment if **< €257.52**; else **40% (June) / 60% (Nov)**.
- **ISA-subject taxpayers:** **50% (June) / 50% (Nov)** split (single November payment if **≤ €206.00**).

---

### 2.2 Value Added Tax (IVA)

Governing statute: **DPR 633/1972** (and **D.L. 331/1993** for intra-EU transactions).

#### VAT Rate Schedule (2026)

| Rate | Category | Statutory Basis & Representative Supplies |
| --- | --- | --- |
| **22%** | Standard (*Aliquota ordinaria*) | Art. 16 DPR 633/1972 — Default rate for all taxable goods and services (SaaS, IT consulting, professional services, electronics, general goods, leases if opted). |
| **10%** | Reduced (*Aliquota ridotta*) | Tabella A, Parte III — Hotels, restaurants/catering, passenger transport, certain energy/electricity supplies, selected food products, residential renovation works. |
| **5%** | Special Reduced (*Aliquota ridotta speciale*) | Tabella A, Parte II-bis — Selected social/health/educational cooperative services, certain herbs/spices, urban/maritime passenger transport services, specific energy measures. |
| **4%** | Super-Reduced (*Aliquota minima*) | Tabella A, Parte II — Basic foodstuffs (bread, milk, pasta, fruit/veg), printed books, **e-books and digital newspapers/periodicals** (with ISBN/ISSN), medical devices for persons with disabilities, primary residence construction (first home). |
| **0% / Exempt / Out of scope** | Mapped via SdI `Natura` codes (`N1`–`N7`) | `N1` excluded art. 15; `N2.1`/`N2.2` out of scope (incl. art. 7-ter B2B abroad, forfettario `N2.2`); **`N3.1`** exports, **`N3.2`** intra-EU supplies, **`N3.3`** San Marino, **`N3.4`** assimilated exports (art. 8-bis), **`N3.5`** *dichiarazione d'intento*, **`N3.6`** other non-taxable; `N4` exempt art. 10 (healthcare, financial, education); `N5` margin scheme; **`N6.1`** scrap/metal, **`N6.2`** gold/silver, **`N6.3`** construction subcontracting, **`N6.4`** real estate transfers, **`N6.5`** mobile phones, **`N6.6`** electronic devices, **`N6.7`** building/cleaning/demolition services, **`N6.8`** energy sector, **`N6.9`** other reverse charge; `N7` EU distance sales / OSS. |

#### Special Schemes & Cross-Border Mechanics

- **Regime Forfettario & Domestic VAT Exemption:** Up to **€85,000** annual revenue (see §3.3), taxpayers charge no VAT (`N2.2`), deduct no input VAT, and are exempt from periodic IVA settlements, LIPE, and annual IVA returns. **Regime Forfettario prevails over Split Payment and Reverse Charge** (for active supplies): invoices to PA carry no VAT and state the statutory reference (*L. 190/2014 art. 1 cc. 54–89*).
- **IVA per cassa (`RF17`, Cash Accounting VAT):** Optional for taxpayers with prior-year turnover **≤ €2,000,000** (D.L. 83/2012 art. 32-bis): VAT becomes chargeable/deductible upon payment/collection (max 1-year deferral from supply).
- **EU Cross-Border SME VAT Scheme (*Regime transfrontaliero di franchigia IVA*):** Transposed by **D.Lgs. 13 Nov 2024, n. 180** (EU Directive 2020/285; AdE Circular n. 13/E of 16 Dec 2025), effective 1 January 2025. Dual threshold:
  - **€100,000** aggregate annual EU-wide turnover across all Member States; and
  - **€85,000** domestic Italian threshold (or the target Member State's national exemption limit).
  - Registered Italian SMEs obtain an **`-EX` identifier suffix** from AdE and file quarterly turnover notifications for cross-border exempt supplies.
- **Split Payment (*Scissione dei pagamenti*, art. 17-ter DPR 633/1972):**
  - Public Administrations (*PA*) and MEF-listed entities pay the net taxable amount to the supplier and remit VAT directly to the Treasury (`EsigibilitaIVA = "S"` in FatturaPA XML).
  - **Important 2025–2026 change:** Listed **FTSE MIB companies were removed** from Split Payment effective **1 July 2025** (ordinary VAT applies to invoices issued from that date onward).
  - For PA and remaining MEF-listed entities, the EU derogation due to expire 30 June 2026 was **extended through 30 June 2029** by **Council Implementing Decision (EU) 2026/1728 (10 July 2026)** with seamless continuity from 1 July 2026.
- **Esterometro via SdI (Mandatory Cross-Border & Integration Document Codes):** Separate quarterly Esterometro filings were abolished; all cross-border B2B transactions and integrations are transmitted as XML documents through SdI:
  - **`TD16`:** Domestic reverse charge integration (art. 17(5)/(6) DPR 633/1972).
  - **`TD17`:** Integration / self-invoice for services received from EU/non-EU suppliers (reverse charge).
  - **`TD18`:** Integration for intra-EU acquisitions of goods.
  - **`TD19`:** Integration / self-invoice for goods purchased from foreign suppliers already located in Italy (art. 17(2) DPR 633/1972 / VAT warehouses).
  - **`TD20`:** Self-invoice for regularisation / missing supplier invoice (art. 6(8) D.Lgs. 471/1997).
  - **`TD21`:** Self-invoice for *splafonamento* (exceeding exporter *plafond*).
  - **`TD28`:** Integration for paper invoices from **San Marino** with Italian VAT charged.
  - **Transmission deadline:** By the **15th day of the month following** receipt of the foreign invoice or supply date (*TD19* often tracked against the 12-day self-invoice clock where applicable — verify per tax point). *(Esterometro via SdI is completely separate from Intrastat!)*
- **Intrastat 2026 Thresholds (ADM) — Major 2026 Simplification:**
  - Measured against each of the previous 4 quarters. Filed electronically with ADM by the **25th of the following month** (monthly or quarterly).
  - **`INTRA 1-bis` (Intra-EU goods dispatched):** Monthly if **> €50,000/quarter**, otherwise quarterly. Statistical data mandatory only **> €100,000/quarter**.
  - **`INTRA 2-bis` (Intra-EU goods acquired):** **Major 2026 change:** Under **Determinazione ADM n. 84415/2026** (effective 25 February 2026), the monthly statistical threshold jumped from €350,000 to **€2,000,000/quarter**. Below €2M/quarter, `INTRA 2-bis` is no longer required. *(Esterometro `TD18` remains mandatory!)*
  - **`INTRA 1-quater` (Intra-EU B2B services supplied):** Monthly if **> €50,000/quarter**, otherwise quarterly.
  - **`INTRA 2-quater` (Intra-EU B2B services received):** Monthly (statistical only) if **> €100,000/quarter**; exempt below.
- **FX Conversion:** Foreign-currency invoices converted to EUR using the **ECB daily reference exchange rate** (or Bank of Italy / Customs monthly rate where applicable) on the transaction/invoice date, per art. 13(4) DPR 633/1972.

#### VAT Settlement, LIPE & Annual Filing Calendar (2026)

| Frequency / Filing | Threshold / Scope | Statutory Deadline | 2026 Effective Date(s) |
| --- | --- | --- | --- |
| **Monthly VAT Settlement (`Liquidazione IVA mensile`)** | Default (services > €500k; goods/other > €800k prior-year turnover) | **16th of following month** (F24) | 16th of each month (if weekend/holiday, next business day) |
| **Quarterly VAT Settlement (`Liquidazione IVA trimestrale`)** | Option if prior-year turnover ≤ €500k (services) or ≤ €800k (goods) | **16 May, 20 Aug, 16 Nov** (+ **1% statutory interest**); Q4 settled with annual return (16 March) | **18 May 2026**, **20 Aug 2026**, **16 Nov 2026**; Q4 by **16 Mar 2027** |
| **Advance VAT Payment (`Acconto IVA`)** | All monthly & quarterly payers (unless due ≤ €103.29) | **27 December** (88% historical, forecast, or effective method) | **Mon 28 December 2026** *(27 Dec is Sunday)* |
| **Q1 2026 LIPE** | All VAT payers (even monthly!) | Last day of 2nd month after Q1 (31 May) | **Mon 1 June 2026** *(31 May is Sunday)* |
| **Q2 2026 LIPE** | All VAT payers | Extended summer deadline (30 Sept) | **Wed 30 September 2026** *(confirmed by AdE schedule)* |
| **Q3 2026 LIPE** | All VAT payers | 30 November | **Mon 30 November 2026** |
| **Q4 2026 LIPE** | All VAT payers | Absorbed into Annual IVA return (*Quadro VP*) if filed by **end of February**; otherwise separate LIPE due 28 Feb | **Mon 1 March 2027** *(28 Feb 2027 is Sunday)* |
| **Annual IVA Return (`Dichiarazione IVA 2026`, FY 2025)** | All VAT-registered entities (excl. forfettari / fully exempt) | **1 February – 30 April** | **Sun 1 Feb – Thu 30 April 2026** (balance due 16 March 2026 or deferred with +0.40%/mo to 30 June) |

*(Note: A single IVA **scarto** (rejection) from SdI must be corrected and retransmitted within 5 days to preserve original invoice numbering/timing without penalties; invoice delivery, legal preservation, LIPE, and F24 payment are **four separate processes** — matching `finance-accounting-it/SKILL.md`.)*

---

### 2.3 Withholding Taxes (Ritenute)

Domestic statutory rates (before applicable Double Tax Treaties and EU Directives):

| Payment Type | Recipient | Statutory Rate | Effective Rate | Notes / EU Directives |
| --- | --- | --- | --- | --- |
| **Dividends** | Resident individual (non-business; qualified or non-qualified) | **26.0%** | **26.0%** | Final substitute withholding (*ritenuta a titolo d'imposta*, art. 27 DPR 600/1973). |
| **Dividends** | Resident company (IRES) | **0%** WHT | **1.2%** effective IRES | 95% excluded from IRES base (art. 89 TUIR); 5% taxed at 24% = 1.2%. |
| **Dividends** | Non-resident (general) | **26.0%** | **26.0%** | Refundable up to 11/26 if foreign tax paid (with proof). |
| **Dividends** | **EU/EEA Corporate Shareholder** (art. 27(3-ter) DPR 600/1973) | **1.2%** | **1.2%** | Domestic portfolio rate matching resident company burden (if corporate & taxed in EU/EEA white-listed state). |
| **Dividends** | **EU Parent-Subsidiary Directive** (2011/96/EU) | **0%** | **0%** | ≥10% direct shareholding held continuously for ≥1 year + beneficial ownership/anti-abuse tests. |
| **Interest** | General loans, bank/corporate bonds (resident or non-resident) | **26.0%** | **26.0%** | **12.5%** on Italian & white-listed foreign government bonds. **0%** on medium/long-term EU-bank/qualified institutional loans (art. 26(5-bis) DPR 600/1973) or under **EU Interest & Royalties Directive** (≥25% direct holding, 1 yr). |
| **Royalties** | Non-resident (industrial/IP/copyright) | **30.0%** on **75%** gross base | **22.5%** | Art. 25(4) DPR 600/1973. **0%** under **EU Interest & Royalties Directive** (≥25% direct holding, 1 yr) or reduced under DTT. |
| **Freelance / Professional Fees (B2B domestic)** | Resident individual professional (ordinary/simplified regime) | **20.0%** advance WHT | **20.0%** on net fee | Paid via F24 by 16th of following month (code `1040`). *Exempt if supplier is in Regime Forfettario.* |

---

### 2.4 Local, Business & Transaction Taxes

| Tax | 2026 Rate / Amount | Scope & Key Rules |
| --- | --- | --- |
| **IRAP** | **3.9%** baseline (up to **4.97%** regional) | See §2.1. |
| **IMU (Municipal Property Tax)** | **0.86%** standard municipal baseline (range **0%–1.06%**; some municipalities up to **1.14%**) | Taxable base: **`rendita catastale × 1.05 × 160`** (cat. A/C standard multiplier **160**; e.g., B=140, A/10=80, D=65, C/1=55). Applies to non-primary residences, commercial/industrial real estate, and luxury primary homes (cat. A/1, A/8, A/9 at 0.5% base, €200 deduction). Paid in 2 instalments: **16 June** & **16 December**. **Non-luxury primary residence is IMU-exempt.** Business instrumental real estate IMU is 100% deductible for IRES (not IRAP). |
| **Imposta di Bollo (Electronic Invoices)** | **€2.00** per invoice | Mandatory on VAT-exempt / out-of-scope / non-taxable invoices (e.g., *forfettario* `N2.2`, `N4`, `N3.5`) **when the non-VAT amount exceeds €77.47** (legacy ITL 150,000 threshold). Paid virtually via F24 quarterly (consolidated if Q1+Q2 ≤ €5,000 — exact AdE *Fatture e Corrispettivi* deadlines: 31 May, 30 Sept, 30 Nov, 28 Feb). |
| **Imposta di Registro (Registration Tax)** | Fixed **€200** (VAT-subject deeds) or proportional (**2% / 9% / 15%** real estate; **2%** leases without *cedolare secca*) | Applies to real-estate transfers, leases, and certain corporate acts (*alternatività IVA-registro* principle). |
| **Digital Services Tax (DST / *Web Tax*)** | **3.0%** of gross Italian digital-service revenues | Applies to entities with **≥ €750M** global revenue (group or standalone). **Major 2025+ change (L. n. 207/2024):** The former **€5.5M domestic Italian digital-revenue threshold was abolished**, widening scope significantly. **Advance payment:** **30%** of prior year's tax due **30 November**; balancing payment due **16 May**; return due **30 June**. |
| **Tobin Tax (Italian Financial Transactions Tax — FTT)** | **Doubled from 1 Jan 2026 (L. n. 199/2025, art. 1 cc. 28–31)!** | **Shares / equity instruments (issuers with market cap ≥ €500M):**<br>• Regulated markets / MTF: **0.2%** *(was 0.1%)*<br>• Over-the-Counter (OTC): **0.4%** *(was 0.2%)*<br>**High-Frequency Trading (HFT):** **0.04%** *(was 0.02%)* on cancelled/modified orders exceeding daily threshold.<br>Fixed derivative fees unchanged. Net end-of-day balance basis (intraday round-trips exempt). |

---

### 2.5 Statutory Accounting, Financial Reporting & Audit

| Requirement | Rule | Legal Basis |
| --- | --- | --- |
| **Accounting Standards** | **Italian GAAP (OIC)** per Civil Code (*Codice Civile* art. 2423 ff.) for unlisted companies; **IFRS** mandatory for listed entities, banks, insurers, and financial intermediaries (optional for most unlisted S.r.l./S.p.A., excluding micro/abbreviated formats). | D.Lgs. 38/2005; OIC standards. |
| **Financial Statement Tiers** | • **Micro-imprese** (art. 2435-ter c.c.): ≤ €220k assets, ≤ €440k turnover, ≤ 5 employees (2 of 3 for 2 yrs).<br>• **Abbreviato** (art. 2435-bis c.c.): ≤ €5.5M assets, ≤ €11M turnover, ≤ 50 employees.<br>• **Ordinario**: exceeds abbreviated limits (full Balance Sheet, P&L, Cash Flow Statement, *Nota Integrativa*, *Relazione sulla Gestione*). | Civil Code arts. 2423–2435-ter (thresholds raised by D.Lgs. 125/2024 transposing EU Delegated Directive 2023/2775). |
| **Filing Format & Deadline** | **XBRL** taxonomy submitted via *ComUnica/Telemaco* to **Registro delle Imprese** within **30 days** of shareholder approval. | Art. 2435 c.c. |
| **S.r.l. Statutory Audit / Control Board Thresholds** | Mandatory appointment of *Organo di controllo* (*Sindaco unico* / *Collegio sindacale*) **or** *Revisore legale* if the S.r.l. exceeds **at least 1** of the following for **2 consecutive financial years**:<br>• Total Balance Sheet Assets: **€4,000,000**<br>• Sales/Service Revenues: **€4,000,000**<br>• Average Employees: **20 units**<br>*(Also mandatory if required to prepare consolidated accounts or controlling a company subject to statutory audit.)* | **Art. 2477 c.c.** (as amended by Crisis Code). |
| **Accounting Books (Ordinary Regime)** | *Libro giornale* (journal), *Libro degli inventari* (inventory book), *Libro cespiti* (fixed assets), VAT registers (*Registri IVA acquisti, vendite, corrispettivi*), corporate minute books (*Libri sociali*). Simplified bookkeeping (*contabilità semplificata*) uses VAT registers + cash-basis entries for eligible non-corporate SMEs. | Art. 2214 c.c.; DPR 600/1973. |
| **Document Retention & Digital Preservation** | **10 years** from the last entry for commercial books, invoices, letters, and accounting records (Civil Code arts. **2214 & 2220**); longer if tax assessments are open. Electronic invoices (XML) issued and received **MUST** undergo compliant **digital preservation (*conservazione sostitutiva / a norma*)** per **DPR 633/1972 art. 39** & AgID Guidelines — deadline: **within 3 months after the annual income-tax return filing deadline** (e.g., 31 Jan / 2 Feb of Y+2). A human-readable PDF alone does **not** satisfy statutory archiving. *(AdE offers a free opt-in preservation service on Fatture e Corrispettivi.)* **Payroll register (*Libro Unico del Lavoro — LUL*):** **5 years** from last entry. | Civil Code arts. 2214, 2220; DPR 633/1972 art. 39; *employment.md*. |

---

### 2.6 E-Invoicing, CTC & Fiscalization

- **Universal Mandatory E-Invoicing (`FatturaPA` XML via `SdI`):**
  - Italy operates Europe's maturest Continuous Transaction Controls (CTC) clearance model through the **Sistema di Interscambio (SdI)**:
    - **Active 2026 schema:** **`FatturaPA` XML v1.2.3** (technical specifications **v1.4**, live **1 April 2025**; **v1.2.2 expired 31 March 2025**). **Next update:** **`v1.2.4` + new `RF21`** tax regime scheduled **11 January 2027**.
    - **Simplified invoice:** **`Fattura Semplificata` XML v1.0.2** (up to €400 or unlimited for *forfettari*).
    - **Key XML header fields:** `FormatoTrasmissione` = **`FPR12`** (B2B/B2C) or **`FPA12`** (B2G PA); `RegimeFiscale` = **`RF01`** (ordinary), **`RF17`** (cash accounting ≤€2M), **`RF19`** (*forfettario*), **`RF21`** (scheduled 11 Jan 2027). Filename convention: **`IT{piva}_{prog}.xml`** (5-char alphanumeric progressive).
  - **Scope (2026):** **Mandatory for ALL B2G, B2B, and B2C domestic supplies** — **including Regime Forfettario taxpayers** (universal since 1 Jan 2024; zero revenue floor). Narrow carve-out remains for certain **healthcare services to individuals** (*Sistema Tessera Sanitaria* privacy ban, extended annually — verify current status per period).
  - **Issuance timing:**
    - *Immediate invoice (`TD01`):* Transmit to SdI within **12 days** of the tax point (*momento di effettuazione*).
    - *Deferred invoice (`TD24`):* By the **15th of the following month** (requires DDT/delivery notes).
    - *Credit note (`TD04`) / Debit note (`TD05`):* Linked to original invoice reference (`DatiFatturaRettificata`).
    - *Cross-border integration/self-invoice:* `TD17`, `TD18`, `TD19` (see §2.2).
  - **SdI Delivery Outcomes:** `RC` (*Ricevuta di Consegna* = delivered), `MC` (*Mancata Consegna* = inability to deliver; available in *Cassetto Fiscale*), `NS` (*Notifica di Scarto* = **rejected** — invoice is legally *not issued* and must be corrected/retransmitted within 5 days), `AT` (*Attestazione di avvenuta trasmissione*).
- **Retail Fiscalization (`Corrispettivi Telematici` / `Registratore Telematico`):**
  - B2C retail merchants without invoice issuance must store and transmit daily receipts (*corrispettivi*) electronically to AdE via an approved **Registratore Telematico (RT)** or AdE's free *Documento Commerciale online* portal.
- **2026 Mandatory POS–RT Linkage Rule (Effective 1 January 2026):**
  - Enacted by *Legge di Bilancio 2025* (L. n. 207/2024, art. 1 cc. 74–77) and implemented by **Provvedimento AdE 31 October 2025**.
  - **Logical (not physical/cable) linkage:** Merchants do **not** need hardware cables connecting card terminals to cash registers. Instead, they must logically link each electronic payment terminal (**POS**) serial/merchant ID to the corresponding **RT** (or *Documento Commerciale online* procedure) via the **AdE *Fatture e Corrispettivi* portal → *Gestione collegamenti*** (pre-populated with acquirer data).
  - **Go-live & Deadlines:** Web portal activated **5 March 2026**.
    - POS terminals active on/before Jan 2026: **initial linkage due 20 April 2026** (45 days from 5 March 2026).
    - New/changed POS terminals thereafter: linkage due **between the 6th day and last day of the second month following** activation/change.
  - Also applies to **short-term rental hosts** holding a direct POS tied to their Partita IVA (not pure OTA gateway-collected bookings).

---

## 3. Personal Taxes

### 3.1 Tax Residency (D.Lgs. 209/2023)

Effective **1 January 2024**, **D.Lgs. 27 Dec 2023, n. 209** rewrote **art. 2(2) TUIR** (guidance in **AdE Circular n. 20/E of 4 Nov 2024**). An individual is Italian tax-resident if, for the **majority of the tax year** (**≥ 183 days**, or 184 in a leap year, even non-consecutive), **at least one** of four **alternative** tests is met:

1. **Civil Residence (*Residenza civilistica*):** Habitual abode (*dimora abituale*) per Civil Code art. 43.
2. **Tax Domicile (*Domicilio fiscale* — autonomous definition):** The place where the individual's **personal and family relationships primarily develop** (shifted from the pre-2024 economic/business-affairs test).
3. **Physical Presence (*Presenza fisica*):** Actually present in Italy for ≥ 183 days, **counting fractions of a day** (e.g., partial travel days). Covers remote workers/digital nomads physically in Italy regardless of formal ties.
4. **Population Register (*Anagrafe della popolazione residente*):** Enrollment is now a **rebuttable presumption (*presunzione relativa / iuris tantum*)** — taxpayers may prove non-residency with objective evidence even if not yet deregistered via AIRE *(though timely AIRE registration remains strongly advisable to avoid administrative penalties and disputes)*.

*(Worldwide taxation applies to residents; non-residents taxed only on Italian-source income. Black-listed state anti-avoidance presumption under art. 2(2-bis) TUIR remains in force.)*

---

### 3.2 Personal Income Tax (IRPEF 2026)

#### National IRPEF Brackets (2026 — Enacted by *Legge di Bilancio 2026*, L. n. 199/2025)

| Taxable Income Bracket (EUR) | 2025 Rate | **2026 Rate** | Change in L. n. 199/2025 |
| --- | --- | --- | --- |
| **Up to €28,000** | 23% | **23%** | Unchanged |
| **€28,001 – €50,000** | 35% | **33%** | **Reduced −2 pp** (max €440 annual saving at €50k+) |
| **Over €50,000** | 43% | **43%** | Unchanged |

- **High-earner deduction haircut (L. n. 199/2025):** For total income **> €200,000**, certain 19% tax credits/deductions are reduced by **€440** (neutralising the 2 pp bracket cut). Separate **art. 16-ter TUIR** overall cap on deductible charges (*riordino detrazioni*) also applies for total income **> €75,000** based on family quotient/children.

#### Local Surcharges (*Addizionali IRPEF*)

- **Addizionale Regionale:** **1.23% – 3.33%** depending on region. Example — **Lombardy 2026** (progressive brackets): **1.23%** (≤ €15k), **1.58%** (€15k–€28k), **1.72%** (€28k–€50k), **1.73%** (> €50k). *(Payroll timing: withheld in up to 11 monthly instalments in the **following year** as prior-year *saldo*.)*
- **Addizionale Comunale:** Up to **0.8%** standard municipal cap (0.9% for Rome). Example — **Milan 2026**: **0.8% flat** (100% **exempt if taxable income ≤ €23,000**). *(Payroll timing: **30% advance** withheld Mar–Nov of current year based on prior year + **70% balance** Jan–Nov of following year.)*

#### Employment Tax Credits & Structural Tax-Wedge Cut (*Cuneo Fiscale*, L. n. 207/2024 & L. n. 199/2025)

- **Art. 13 TUIR Employee Tax Credit (*detrazione lavoro dipendente*, 365 days):**
  - Up to **€15,000**: **€1,955** fixed (minimum €690 permanent / €1,380 fixed-term).
  - **€15,001 – €28,000**: `€1,910 + €1,190 × (28,000 − RC) / 13,000` (+ **€65** if RC €25k–€35k).
  - **€28,001 – €50,000**: `€1,910 × (50,000 − RC) / 22,000` (+ **€65** if RC ≤ €35k).
  - **> €50,000**: **€0**.
- **Structural Tax-Wedge Relief (*Cuneo Fiscale* — Employees):**
  - **RC ≤ €20,000 (tax-exempt cash bonus / *somma integrativa esente*):** **7.1%** (≤ €8,500), **5.3%** (€8,501–€15,000), **4.8%** (€15,001–€20,000).
  - **RC €20,001 – €32,000:** Additional fixed IRPEF tax credit of **€1,000/year**.
  - **RC €32,001 – €40,000:** Phase-out `€1,000 × (40,000 − RC) / 8,000` (**€0** above €40,000).

#### Personal Tax Filing & Payment Deadlines (2026, for FY 2025 Income)

| Form | Scope | Statutory Deadline | 2026 Effective Date |
| --- | --- | --- | --- |
| **Modello 730** (pre-filled or CAF) | Employees, pensioners, non-Partita IVA individuals | **30 September** | **Wed 30 September 2026** |
| **Modello Redditi PF** | Partita IVA holders, complex investments/Quadro RW, expats | **31 October** | **Mon 2 November 2026** *(31 Oct 2026 is Saturday)* |
| **F24 Saldo + 1st Acconto (40%)** | Self-assessed individuals / Partita IVA | **30 June** *(+0.40% to 30 July)* | **Tue 30 June 2026** *(ISA/forfettario 2026 deferral: 20 July / 20 Aug)* |
| **F24 2nd / Unique Acconto (60%)** | Self-assessed individuals / Partita IVA | **30 November** | **Mon 30 November 2026** *(no instalments)* |

---

### 3.3 Self-Employed / Partita IVA & Regime Forfettario

#### Regime Forfettario (Flat-Tax Regime — L. 190/2014 art. 1 cc. 54–89)

| Parameter | 2026 Statutory Rule |
| --- | --- |
| **Annual Revenue Cap** | **€85,000** (cash basis, pro-rated for partial first year).<br>• **€85,001 – €100,000:** Exit applies from **1 Jan of following year**.<br>• **> €100,000:** **Immediate mid-year exit** — VAT applies starting on the invoice that breaches €100,000! |
| **Prior-Year Employment / Pension Income Cap** | **€35,000** (raised from €30,000 by L. n. 207/2024 and maintained for 2026). Does not apply if the employment ceased in the prior year. |
| **Substitute Tax Rate** | **15%** flat (replaces IRPEF, regional/municipal surcharges, and IRAP).<br>**5% startup rate** for the **first 5 tax years** (if not continuing a prior similar activity within 3 years). |
| **Profitability Coefficients (*Coefficienti di redditività*, L. 190/2014 Allegato 4)** | Applied to gross cash receipts (actual expenses are **not** deductible, except mandatory INPS paid in the year):<br>• **40%** — Food manufacturing, wholesale & retail trade, **accommodation & restaurants (ATECO 55–56)**<br>• **54%** — Other street trade (**ATECO 47.82 / 47.89**)<br>• **62%** — **Commercial intermediaries ONLY (ATECO 46.1)**<br>• **67%** — Residual economic activities incl. **transport (ATECO 49–53) & software/IT (ATECO 62–63)**<br>• **78%** — Regulated/professional activities (**ATECO 64–66, 69–75, 85–88**)<br>• **86%** — Construction & real estate (**ATECO 41–43, 68**) |
| **VAT & E-Invoicing** | **VAT-exempt** (`N2.2` in XML; no input VAT deduction; €2 *bollo* on invoices > €77.47). **FatturaPA XML via SdI is MANDATORY** for all forfettari. |
| **Concordato Preventivo Biennale (CPB)** | **Excluded.** From the 2025–2026 cycle onward, **Regime Forfettario taxpayers are excluded** from CPB (D.Lgs. 13/2024 & D.Lgs. 81/2025); CPB is strictly reserved for **ISA-subject** taxpayers (ordinary/simplified accounting). |

#### Social Security for Self-Employed (2026 Official INPS Circulars)

| Category | Circular | 2026 Rate | Minimum / Cap (2026) |
| --- | --- | --- | --- |
| **Gestione Separata — Freelancers (no other pension fund)** | **INPS Circ. n. 8 (3 Feb 2026)** | **26.07%** *(25% IVS + 1.07% additional incl. 0.35% ISCRO)* | Crediting minimum: **€18,808**<br>Cap (*massimale*): **€122,295** |
| **Gestione Separata — Directors (*amministratori S.r.l.*) / Co.co.co.** | INPS Circ. n. 8 (3 Feb 2026) | **33.72%** *(no DIS-COLL)* / **35.03%** *(with DIS-COLL)*<br>*(Split: 2/3 company, 1/3 director)* | Same minimum **€18,808** / cap **€122,295** |
| **Gestione Separata — Already insured / pensioners** | INPS Circ. n. 8 (3 Feb 2026) | **24.00%** | Cap: **€122,295** |
| **Artigiani (Artisans)** | **INPS Circ. n. 14 (9 Feb 2026)** | **24.00%** up to €56,224; **25.00%** above *(forfettari eligible for 35% reduction)* | Minimal fixed: **€18,808** base → **€4,521.36/yr** *(**already includes** €7.44 maternity — do not double-count!)*<br>Cap: **€93,707** *(pre-1996)* / **€122,295** *(post-1995)*<br>4 fixed dates: **18 May, 20 Aug, 16 Nov 2026, 16 Feb 2027** |
| **Commercianti (Merchants / E-commerce)** | INPS Circ. n. 14 (9 Feb 2026) | **24.48%** up to €56,224; **25.48%** above *(incl. 0.48% closure fund; 35% forfettari reduction eligible)* | Minimal fixed: **€18,808** base → **€4,611.64/yr** *(**already includes** €7.44 maternity — do not double-count!)*<br>Cap: **€93,707** *(pre-1996)* / **€122,295** *(post-1995)*<br>4 fixed dates: **18 May, 20 Aug, 16 Nov 2026, 16 Feb 2027** |
| **Enasarco (Commercial Agents)** | Supplementary pension foundation | **17.00%** total *(split **8.5% principal / 8.5% agent**)* | Quarterly payments; annual single-mandate & multi-mandate contribution caps apply alongside INPS Commercianti. |

---

### 3.4 Employment, Payroll & Social Security (2026)

Cross-checked with `docs/platform-skills/finance-accounting-it/employment.md` (no statutory national minimum wage; pay scales, grades, working hours, 13th/*tredicesima* and 14th/*quattordicesima* salary instalments governed by the applicable **CCNL**):

| Component | 2026 Rate / Rule | Notes |
| --- | --- | --- |
| **INPS — Employee Share (FPLD private sector)** | **9.19%** *(IVS)* | Deductible from IRPEF taxable base. *(Additional 1% *aliquota aggiuntiva* applies on employee earnings above €56,224/yr.)* |
| **INPS — Employer Share (FPLD private sector)** | **~29%–31%** total *(sector/headcount-dependent)* | Core components: **23.81%** IVS + **1.61%** NASpI (unemployment) + **0.20%** *Fondo di Garanzia TFR* + sickness/maternity/CUAF/FIS/bilateral funds (~3%–5% depending on CCNL & headcount). |
| **INPS Daily Contribution Minimum (2026)** | **€58.13 / day** | Insurance-base floor only — separate from CCNL pay scales (*employment.md*). |
| **INAIL (Workplace Accident Insurance)** | **~0.4% (office/IT)** up to >10% (construction/heavy) | Employer-only; risk class per ATECO & *autoliquidazione INAIL* (annual settlement 16 February). |
| **TFR (*Trattamento di Fine Rapporto*)** | **6.91%** *(gross `RAL / 13.5` minus `0.50%` INPS)* | Mandatory deferred severance accrual (retained in company if <50 employees, or directed to INPS Treasury / supplementary pension fund *previdenza complementare*). Annual revaluation on accrued balance: `1.5% + 75% × ISTAT CPI`, taxed at **17%** substitute tax. |
| **Additional Instalments (CCNL)** | **13th month** (*tredicesima*, mandatory in virtually all CCNLs) & **14th month** (*quattordicesima*, e.g., Commercio/Terziario) | Divide annual RAL by 13 or 14; check exact CCNL accrual months. |
| **Working Time & Annual Leave** | **40 hrs/week** normal; **4 weeks** statutory minimum paid leave | *employment.md*; hiring reported via **UNILAV** by the **preceding day** (or provisional **UNIURG** + full UNILAV within 5 days). |
| **Payroll Reporting & Remittance** | • **UniEmens** (INPS): **last day of following month**<br>• **F24** (IRPEF, addizionali, INPS, WHT): **16th of following month**<br>• **CU (*Certificazione Unica*)**: **Mon 16 March 2026** (employees & occasional); **Thu 30 April 2026** (autonomous/VAT professionals)<br>• **Modello 770**: **31 October** (2 Nov 2026) | Separate calendars! Verify municipality/region surtax timing and *Libro Unico del Lavoro* (5-year retention). |

---

### 3.5 Investments, Capital Gains, Dividends, Interest, Rental & Crypto

| Asset / Income Type | 2026 Tax Rate | Key Rules & Reporting |
| --- | --- | --- |
| **Dividends, Interest & Capital Gains (Financial Securities)** | **26.0%** substitute tax | Applies to equities, corporate bonds, ETFs, funds, CFDs, FX gains (non-business resident individuals). Capital losses (*minusvalenze*) offset capital gains (*redditi diversi*) for 4 years — **note:** Italian tax law generally does *not* allow offsetting ETF/fund capital losses against dividends/interest or harmonised ETF gains. |
| **Italian & White-Listed Government Bonds** | **12.5%** substitute tax | Applies to BOT, BTP, CCT, and sovereign bonds of white-listed countries (e.g., US Treasuries, German Bunds). |
| **Crypto-Assets (*Cripto-attività*) — 2026 Rate!** | **33.0%** standard rate *(from **1 Jan 2026**)*<br>**26.0%** exception for **MiCAR-compliant EUR-denominated EMTs** | **Major 2025–2026 reforms (L. n. 207/2024 & L. n. 199/2025):**<br>• **€2,000 annual exemption threshold ABOLISHED** from **1 January 2025** — gains taxed from the **first euro**!<br>• Rate jumped **26% → 33%** on capital gains and other proceeds realized from **1 January 2026** (except EUR-pegged e-money tokens backed 100% in EUR inside the EU under MiCAR, taxed at **26%**).<br>• Crypto-to-fiat, crypto-to-goods, and non-like-kind swaps are taxable; crypto holdings remain reportable in **Quadro RW** (0.2% *imposta di bollo* / IVAFE-equivalent) & **Quadro RT**. |
| **DAC8 (Crypto Reporting Directive)** | **Active from 1 January 2026** | EU CASPs (centralized exchanges) automatically collect and exchange user identity, balances, and transaction data with **Agenzia delle Entrate** (first annual report covering FY 2026 transmitted in 2027). |
| **Long-Term Residential Rentals (`Cedolare Secca`)** | **21%** (free market) / **10%** (agreed-rent *canone concordato*) | Replaces IRPEF, surcharges, registration & stamp tax. Optional for non-business residential landlords. |
| **Short-Term Rentals (`Affitti Brevi`, ≤ 30 days)** | **21%** on **1st property**; **26%** on **2nd property** | **Major 2026 change (L. n. 199/2025):** Business-activity presumption lowered **from 4 to 2 properties**! Renting **more than 2 properties** (>2, i.e., ≥3) short-term automatically triggers **mandatory Partita IVA** / commercial enterprise status (no *cedolare secca*). OTAs withhold 21% advance tax. |
| **Foreign Asset Monitoring (`Quadro RW`)** | Mandatory for resident individuals | Report foreign bank accounts (> €15,000 peak / > €5,000 avg for IVAFE), investments, real estate, and foreign-custody crypto. |

---

### 3.6 Wealth, Property, Inheritance & Gift Taxes

| Tax | 2026 Rate / Exemption | Statutory Basis & Key Changes |
| --- | --- | --- |
| **IVIE (Foreign Real Estate)** | **1.06%** of cadastral/cost/market value *(0.4% luxury primary residence; €200 minimum threshold)* | Raised from 0.76% by L. n. 213/2023. Credit allowed for foreign property wealth taxes paid. |
| **IVAFE (Foreign Financial Assets & Crypto)** | **0.2%** standard (**2‰**); **0.4%** (**4‰**) for assets in **black-listed / privileged tax states**; **€34.20 flat** per foreign bank account (if avg balance > €5,000) | Mirrors domestic *imposta di bollo* on securities/crypto accounts. |
| **Imposta di Successione e Donazione** | • **4%** — Spouse & direct-line relatives (children, parents, grandchildren) — **€1,000,000 exemption per beneficiary**<br>• **6%** — Siblings (**€100,000 exemption per beneficiary**); other relatives to 4th degree & in-laws to 3rd degree (no exemption)<br>• **8%** — Unrelated persons (no exemption)<br>• **Severe disability (L. 104/1992):** **€1,500,000** exemption per beneficiary | **D.Lgs. 139/2024 (effective 1 Jan 2025):**<br>• **Self-assessment (*autoliquidazione*)** introduced — heirs calculate & pay within 90 days of filing deadline (12 months from death).<br>• **Abolition of *coacervo successorio***: lifetime gifts no longer erode the €1M inheritance exemption for deaths from 1 Jan 2025 onward.<br>• Business/controlling share transfers (*patto di famiglia* / art. 3(4-ter)) remain exempt subject to 5-year holding & governance conditions. |

---

### 3.7 Inbound / Expat Regimes

| Regime | Statutory Basis | Key 2026 Rules & Thresholds |
| --- | --- | --- |
| **Nuovo Regime Impatriati** *(Inbound Workers)* | **D.Lgs. 209/2023, art. 5** (transfers from 1 Jan 2024) | • **50% tax-exempt** (50% taxable) for Italian-source employment, assimilated, and self-employment income.<br>• **60% tax-exempt** (40% taxable) with **≥ 1 minor child** (or child born/adopted during regime).<br>• **Cap:** **€600,000/year** eligible income (excess taxed at full IRPEF).<br>• **Duration:** **5 tax years** (minimum 4 years Italian tax residence Commitment; clawback if leaving early).<br>• **Qualification:** Highly qualified/specialized role (degree/professional qualification); **≥ 3 tax years** non-resident prior (**6 years** if returning to same Italian employer group; **7 years** if previously employed by same employer group in Italy).<br>• *Note: For self-employed in Gestione Separata, the 50%/60% reduction also lowers the INPS taxable base reported in Quadro RR!* |
| **Flat Tax *Neo-Residenti*** *(HNW Lump-Sum)* | **Art. 24-bis TUIR** (as amended by **L. n. 199/2025**) | • Replaces Italian tax on **all foreign-source income** (incl. foreign dividends, gains, rentals, foreign inheritance/gift tax & IVIE/IVAFE exemption) for up to **15 years** (requires 9 of last 10 years non-resident).<br>• **Annual lump sum — 2026 update:**<br>&nbsp;&nbsp;– Transfers **from 1 Jan 2026:** **€300,000/yr** primary taxpayer *(raised from €200k!)* + **€50,000/yr** per qualifying family member *(doubled from €25k!)*.<br>&nbsp;&nbsp;– Transfers in 10 Aug 2024 – 31 Dec 2025: grandfathered at €200,000/yr (+ €25,000/family).<br>&nbsp;&nbsp;– Transfers pre-10 Aug 2024: grandfathered at €100,000/yr (+ €25,000/family).<br>• **No cumulation** with *Regime Impatriati*. |
| **7% Southern Italy Foreign Pensioners** | **Art. 24-ter TUIR** | • **7% flat tax** on **all foreign-source income** (plus IVIE/IVAFE & Quadro RW exemption) for **10 years** (first year + 9).<br>• Requires foreign pension income, ≥ 5 prior years non-resident in a treaty/coop state, and residence in a Southern Italy municipality (Sicily, Calabria, Sardinia, Campania, Basilicata, Abruzzo, Molise, Puglia) with population **≤ 20,000** (or eligible seismic-area towns). |

---

### 3.8 Pending 2027 Budget Law Watchlist (Not Yet Enacted)

As of **20 December 2026**, the draft **Legge di Bilancio 2027** has passed the Chamber Budget Committee and awaits final parliamentary passage and *Gazzetta Ufficiale* publication before 31 December 2026. **Do NOT activate these in 2026 production calculations** — track behind feature flags dated `2027-01-01` pending enactment:

- **IRPEF 2nd bracket widening (2027 only):** 33% bracket extended from €50,000 → **€55,000** (max €500 saving).
- **Regime Forfettario threshold hike:** Direct-tax limit proposed **€85,000 → €100,000** (immediate exit **€115,000**), while VAT exemption remains tied to €85,000 EU limit.
- **B2B e-invoice withholding tax:** Gradual phase-in toward **3%** withholding on B2B e-invoice payments (with opt-out/exemption mechanisms from 2028).
- **Bank/Insurer IRES +3 pp surcharge:** **Dropped** in committee (Dec 2026). *(Note: the separate +2 pp IRAP surcharge under L. 199/2025 for 2026–2028 remains enacted.)*
- **2nd Tobin Tax doubling proposal:** Proposed further doubling of Italian FTT rates on top of the 1 Jan 2026 doubling (track pending final Budget Law publication).
- **New Income-Tax Code (*Testo Unico delle Imposte sui Redditi*):** **D.Lgs. 117/2026**, consolidating TUIR provisions — scheduled effective **1 January 2027**.
- **FatturaPA XML v1.2.4 + `RF21`:** Scheduled **11 January 2027** (replacing v1.2.3).
- **Plastic & Sugar Tax:** Further deferred to **1 July 2027**.
- **Youth under-30 & private-sector CCNL renewal tax relief:** Proposed 5% substitute tax on CCNL wage renewals (income ≤ €33k) and targeted under-30 relief.

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 Structured Parameter Table for `ItCountryFinanceHandler`

```yaml
countryCode: IT
currency: EUR
defaultAccountingYear: "calendar" # 01-01 to 12-31
effectiveTaxYear: 2026

authorities:
  tax: "Agenzia delle Entrate"
  customsIntrastat: "Agenzia delle Dogane e dei Monopoli"
  socialSecurity: "INPS"
  workplaceAccident: "INAIL"
  businessRegister: "Registro delle Imprese"

identifiers:
  partitaIvaRegex: "^(IT)?\\d{11}$"          # + Luhn-variant mod-10 check digit
  codiceFiscaleIndividualRegex: "^[A-Z]{6}[0-9LMNPQRSTUV]{2}[ABCDEHLMPRST][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$"
  codiceFiscaleEntityRegex: "^\\d{11}$"      # + mod-10 check digit
  sdiCodiceDestinatarioRegex: "^[A-Z0-9]{7}$" # "0000000" (PEC/B2C), "XXXXXXX" (foreign)
  sdiCodiceIpaB2GRegex: "^[A-Z0-9]{6}$"
  reaRegex: "^[A-Z]{2}-\\d{1,8}$"
  euSmeVatSuffix: "-EX"

vatTerritorialExclusions:
  - "Livigno"
  - "Campione d'Italia"
  - "Italian waters of Lake Lugano"

vat:
  standardRate: 0.22
  reducedRates: [0.10, 0.05]
  superReducedRate: 0.04
  forfettarioAnnualThreshold: 85000
  forfettarioImmediateExitThreshold: 100000
  forfettarioPriorEmploymentCap: 35000
  euSmeCrossBorderThreshold: 100000
  bolloInvoiceThreshold: 77.47
  bolloInvoiceAmount: 2.00
  quarterlySettlementTurnoverCapServices: 500000
  quarterlySettlementTurnoverCapGoods: 800000
  quarterlySettlementInterestSurcharge: 0.01
  splitPaymentFtseMibActive: false          # Ended 2025-07-01
  splitPaymentPaExtendedUntil: "2029-06-30" # EU Decision 2026/1728
  annualReturnWindow: "02-01..04-30"
  lipeDeadlines: ["05-31", "09-30", "11-30", "02-28+annual"]
  esterometroSdICodes: ["TD16", "TD17", "TD18", "TD19", "TD20", "TD21", "TD28"]
  ivaPerCassaThreshold: 2000000             # RF17 cash accounting
  esterometroDeadlineRule: "15th_of_following_month"
  intrastat2026ThresholdsQuarterly:
    intra1BisGoodsDispatch: 50000           # stat > 100000
    intra2BisGoodsAcquisition: 2000000      # ADM Det. 84415/2026 (from 2026-02-25)
    intra1QuaterServicesRendered: 50000
    intra2QuaterServicesReceived: 100000
  posRtLinkageRequired: true                # Logical portal linkage effective 2026-01-01
  posRtInitialDeadline: "2026-04-20"        # 45 days after 2026-03-05 activation

corporateTax:
  iresRate: 0.24
  iresPremiale2026Active: false             # FY 2025 only (one-shot 20%)
  irapStandardRate: 0.039
  irapRegionalOverrides:
    Lombardia: 0.039
    Veneto: 0.0408                          # L.R. Veneto 32/2024; Allegato C 0.0455
    Toscana: 0.039
    EmiliaRomagna: 0.039
    Lazio: 0.0482
    Puglia: 0.0482
    Campania: 0.0497
    Molise: 0.0497
  irapSurcharges2026:
    banksL199_2025: 0.0665                  # +2pp (2026-2028)
    insurersL199_2025: 0.0790               # +2pp (2026-2028)
    annexedAtecoDL21_2026: 0.0590           # +2pp (2026-2027, conv. L. 49/2026)
  irapIndefiniteEmployeeDeductible: 1.00    # art. 11 D.Lgs. 446/1997
  lossCarryforwardCap: 0.80                 # 1.00 for first 3 years (new activity)
  pexExemption: 0.95                        # 5% taxable = 1.2% effective IRES
  interestLimitRolPercent: 0.30
  companyCarIresDeduct: 0.20                # Art. 164 TUIR (VAT 0.40)
  patentBoxExtraDeduction: 1.10             # D.L. 146/2021 (IRES + IRAP)
  pillarTwoRate: 0.15
  pillarTwoRevenueThreshold: 750000000
  legalReservePercent: 0.05
  legalReserveCapOfShareCapital: 0.20       # Art. 2478-bis c.c. (S.r.l.)
  f24SaldoAndFirstAcconto: "06-30"          # +30d w/ 0.004 surcharge
  f24SecondAcconto: "11-30"                 # non-instalment
  firstAccontoSplit: 0.40                   # ISA: 0.50
  secondAccontoSplit: 0.60                  # ISA: 0.50
  accontoThresholds:
    irpefCedolareForfettario: { minDue: 51.65, singleNovBelow: 257.52 }
    iresIrap: { minDue: 20.66, singleNovMax: 103.00 }
    isa: { split: [0.50, 0.50], singleNovMax: 206.00 }
  redditiScAndIrapDeadline: "10-31"         # next business day if weekend (2026-11-02)

withholdingTaxes:
  dividendsResidentIndividual: 0.26
  dividendsNonResidentGeneral: 0.26
  dividendsEuEeaCorporate: 0.012            # 0% under Parent-Subsidiary Directive
  interestGeneral: 0.26
  interestGovBondsWhiteList: 0.125
  royaltiesHeadline: 0.30
  royaltiesTaxableBaseFraction: 0.75        # effective 22.5%
  freelanceDomesticB2B: 0.20                # exempt for forfettario

transactionAndWealthTaxes:
  dstRate: 0.03
  dstAdvancePriorYearFraction: 0.30         # Due 30 Nov; balance 16 May
  dstGlobalThreshold: 750000000
  dstDomesticThreshold: null                # Abolished by L. 207/2024
  tobinTaxRegulated: 0.002                  # Doubled 2026-01-01 (L. 199/2025)
  tobinTaxOtc: 0.004                        # Doubled 2026-01-01
  tobinTaxHft: 0.0004                       # Doubled 2026-01-01
  tobinTaxMarketCapExemption: 500000000
  cryptoCgt2026Standard: 0.33               # 2026-01-01
  cryptoCgt2026EuEurEmt: 0.26               # MiCAR EUR-pegged EMT exception
  cryptoExemptionThreshold: 0               # €2,000 abolished 2025-01-01
  dac8EffectiveDate: "2026-01-01"
  ivieRate: 0.0106
  ivafeStandardRate: 0.002
  ivafeBlackListRate: 0.004
  ivafeBankAccountFlat: 34.20               # avg balance > 5,000

personalTax2026:
  irpefBrackets:
    - { upTo: 28000, rate: 0.23 }
    - { upTo: 50000, rate: 0.33 }           # Cut from 35% by L. 199/2025
    - { upTo: null, rate: 0.43 }
  irpefHighIncomeDeductionCut: { threshold: 200000, reduction: 440 }
  forfettarioTaxRate: 0.15
  forfettarioStartupRate: 0.05              # 5 years
  impatriatiExemption: { base: 0.50, withMinorChild: 0.60, cap: 600000, years: 5 }
  neoResidentiFlatTax2026: { primary: 300000, familyMember: 50000 }
  southernItalyPensionerFlatTax: 0.07

payroll2026:
  inpsEmployeeFpld: 0.0919                  # +1% above 56,224
  inpsEmployerFpldIvs: 0.2381
  inpsEmployerNaspi: 0.0161
  inpsEmployerTfrGuarantee: 0.0020
  inpsEmployerAllInIllustrative: 0.2900     # ~29–31% depending on CCNL & headcount
  inpsDailyMinimum: 58.13
  inpsGestioneSeparataFreelance: 0.2607
  inpsGestioneSeparataMin: 18808
  inpsGestioneSeparataMax: 122295
  tfrAccrualDivisor: 13.5                   # minus 0.50% INPS -> ~6.91%
  tfrRevaluationSubstituteTax: 0.17
  uniemensDeadline: "last_day_of_following_month"
  f24PayrollDeadline: "16th_of_following_month"
  cuEmployeesDeadline: "03-16"
  cuAutonomousDeadline: "04-30"

accountingAuditRetention:
  gaap: ["OIC", "IFRS"]
  srlAuditThresholds2ConsecutiveYearsAnyOne:
    assets: 4000000
    revenue: 4000000
    avgEmployees: 20
  xbrlDepositDaysAfterApproval: 30
  retentionYearsCivilCode: 10               # Arts. 2214 & 2220 c.c.
  retentionYearsPayrollLul: 5
  digitalPreservationRequired: true         # Conservazione sostitutiva DPR 633/1972 art. 39 (+3 mo post return deadline)

exportDialects:
  eInvoicing: "FatturaPA_XML_v1.2.3_SdI"    # Specs v1.4 (live 2025-04-01); v1.2.4 + RF21 2027-01-11
  simplifiedInvoice: "FatturaSemplificata_XML_v1.0.2"
  fileNaming: "IT{piva}_{prog}.xml"
  transmissionFormats: ["FPR12", "FPA12"]
  regimeCodes: ["RF01", "RF17", "RF19", "RF21"]
  vatPeriodicCommunication: "LIPE_XML"
  paymentSlip: "F24_Telemativo"
  f24CodiciTributo:
    vatMonthly: "6001..6012"
    vatQuarterly: "6031..6034"
    vatAdvance: "6035"
    ires: ["2001", "2002", "2003"]
    irap: ["3800", "3812", "3813"]
    irpef: ["4001", "4033", "4034"]
    payrollIrpef: "1001"
    freelanceWht: "1040"
    dividendWht: "1035"
    bolloVirtual: ["2501", "2502", "2503", "2504", "2505"]
  statutoryStatements: "XBRL_OIC_RegistroImprese"
  payrollSubmission: "UniEmens_XML"
  matchingWorkingPapers:
    - "it-sdi-document-matching.json"       # IdSdI, tipo documento, delivery/scarto, conservazione receipt
    - "it-variation-note-links.csv"         # TD04/TD05 links to original XML
```

---

### 4.2 Complete 2026 Worked Demo Scenario (`MilanoTech S.r.l.`)

**Entity Profile:**
- **Name:** `MilanoTech S.r.l.` (Milan, Lombardy; calendar year **2026**; share capital €10,000, *Riserva legale* already fully funded at €2,000 = 20% of share capital).
- **Single shareholder:** Italian tax-resident individual (Milan).
- **Employee:** 1 full-time indefinite-term employee (*CCNL Commercio/Terziario*, Milan, 14 monthly instalments, **RAL €45,000.00/yr**).
- **Debt / Interest:** €0 (simplifies IRAP & ROL).

#### A. Sales Invoices & Output VAT (`FatturaPA XML via SdI`)

| Line Item | Net (EUR) | IVA Rate | Output VAT (EUR) | Gross (EUR) |
| --- | --- | --- | --- | --- |
| Domestic B2B IT consulting & SaaS (`TD01`) | 240,000.00 | 22% | 52,800.00 | 292,800.00 |
| Educational e-books w/ ISBN (`TD01`) | 10,000.00 | 4% | 400.00 | 10,400.00 |
| **Total Sales & Output VAT** | **250,000.00** | — | **53,200.00** | **303,200.00** |

#### B. Purchases, Input VAT & Operating Expenses

| Line Item | Net / Cost (EUR) | IVA Rate | Input VAT (EUR) | Gross Cash (EUR) |
| --- | --- | --- | --- | --- |
| Cloud hosting, software & office lease (deductible) | 60,000.00 | 22% | 13,200.00 | 73,200.00 |
| Documented employee business travel hotels & restaurants (FatturaPA, Art. 95(3) TUIR)* | 5,000.00 | 10% | 500.00 | 5,500.00 |
| Non-VAT OpEx (commercialista/forfettario, insurance, bank fees, bolli) | 18,000.00 | N/A | 0.00 | 18,000.00 |
| Depreciation of IT equipment (*ammortamento*, non-cash) | 5,661.67 | N/A | 0.00 | 0.00 |
| **Total Non-Payroll Costs** | **88,661.67** | — | **13,700.00** | **96,700.00** |

*\* **Deductibility rule:** Under **Art. 109(5) TUIR**, general hotel/restaurant costs are **75% deductible** (which would add back €1,250.00 for IRES). They are **100% deductible** only under **Art. 95(3) TUIR** for documented employee business travel outside the municipality (daily caps **€180.76** Italy / **€258.23** abroad), assumed here to keep €100,000.00 taxable profit exact.*

- **Annual Net VAT Due (F24 / LIPE):** `€53,200.00 − €13,700.00 =` **`€39,500.00`**

#### C. Employee Payroll, INPS, INAIL & TFR (2026)

| Employee Side (Annual, RAL €45,000.00) | Calculation | EUR |
| --- | --- | --- |
| Gross Salary (RAL, 14 instalments) | — | **45,000.00** |
| Employee INPS (FPLD) | `9.19% × €45,000.00` | −4,135.50 |
| **IRPEF Taxable Base (*Imponibile IRPEF*)** | `€45,000.00 − €4,135.50` | **40,864.50** |
| Gross IRPEF — Bracket 1 | `23% × €28,000.00` | 6,440.00 |
| Gross IRPEF — Bracket 2 (2026 rate!) | `33% × (€40,864.50 − €28,000.00)` | 4,245.29 |
| **Gross IRPEF Total** | `€6,440.00 + €4,245.29` | **10,685.29** |
| Employee Tax Credit (art. 13 TUIR, 365 days — **4-decimal truncation**) | `€1,910 × trunc4((€50,000 − €40,864.50) / €22,000)` = `€1,910 × 0.4152` *(cuneo = €0 > €40k)* | −793.03 |
| **Net National IRPEF** | `€10,685.29 − €793.03` | **−9,892.26** |
| Addizionale Regionale (Lombardy — *accrued FY 2026; withheld Y+1*) | `1.23%×15k + 1.58%×13k + 1.72%×12,864.50` | −611.17 |
| Addizionale Comunale (Milan, > €23k — *30% adv / 70% Y+1*) | `0.80% × €40,864.50` | −326.92 |
| **Estimated Net Take-Home Pay (Annual, accrual basis)** | `45,000 − 4,135.50 − 9,892.26 − 611.17 − 326.92` | **30,034.15** |
| *Illustrative Net Monthly (÷ 14 instalments)* | `€30,034.15 / 14` | *2,145.30* |

*(All currency amounts use half-up rounding to 2 decimals; the Art. 13 TUIR ratio is truncated to **4 decimals** per statutory AdE rule. Note: *addizionale regionale* is collected on payroll in 11 instalments in the following year, and *addizionale comunale* as 30% current-year advance + 70% following-year balance — shown above on a full-year accrued liability basis.)*

| Employer Side (Annual Company Cost) | Rate / Formula | EUR |
| --- | --- | --- |
| Gross Salary (RAL) | — | 45,000.00 |
| Employer INPS — IVS | `23.81% × €45,000.00` | 10,714.50 |
| Employer INPS — NASpI | `1.61% × €45,000.00` | 724.50 |
| Employer INPS — Fondo Garanzia TFR | `0.20% × €45,000.00` | 90.00 |
| Employer INPS — Other minor (malattia/maternità/CUAF/FIS/EB) | `3.38% × €45,000.00` *(illustrative total ER INPS = 29.00%)* | 1,521.00 |
| **Total Employer INPS** | `29.00% × €45,000.00` | **13,050.00** |
| INAIL Workplace Accident (office/IT) | `0.40% × €45,000.00` | 180.00 |
| TFR Gross Accrual | `€45,000.00 / 13.5` = €3,333.33 *(less 0.50% INPS recovery `0.005 × €45,000 = €225.00`, already inside ER IVS)* | **3,108.33** |
| **Total Employer Labor Cost (P&L)** | `45,000 + 13,050 + 180 + 3,108.33` | **61,338.33** |

*(100% of this €61,338.33 is deductible for **both IRES and IRAP**, because the employee is on an indefinite-term contract.)*

#### D. Profit & Loss, Corporate Tax & Shareholder Dividend Extraction

| Line Item | Calculation | EUR |
| --- | --- | --- |
| Total Revenue (net of IVA) | — | **250,000.00** |
| Less: Non-payroll costs (incl. €5,661.67 depr.) | `60,000 + 5,000 + 18,000 + 5,661.67` | −88,661.67 |
| Less: Total Employer Labor Cost | `45,000 + 13,050 + 180 + 3,108.33` | −61,338.33 |
| **Accounting Pre-Tax Profit (*Utile ante imposte*)** | — | **100,000.00** |
| **IRES Taxable Base** (no permanent/temp adj.) | — | **100,000.00** |
| **IRES (2026 standard rate 24%)** | `24.0% × €100,000.00` | **−24,000.00** |
| **IRAP Taxable Base (Lombardy)** (indefinite emp. 100% ded.) | — | **100,000.00** |
| **IRAP (Lombardy 2026 rate 3.9%)** | `3.9% × €100,000.00` | **−3,900.00** |
| **Total Corporate Taxes** | `€24,000.00 + €3,900.00` *(27.90%)* | **−27,900.00** |
| **Net Profit After Tax (*Utile netto*)** | `€100,000.00 − €27,900.00` | **72,100.00** |
| *Dividend Distribution to Resident Individual Shareholder* | *(Legal reserve cap €2k already satisfied)* | **72,100.00** |
| **Dividend Withholding Tax (26% substitute)** | `26.0% × €72,100.00` | **−18,746.00** |
| **Net Cash Received by Shareholder** | `€72,100.00 − €18,746.00` | **53,354.00** |
| **Combined Effective Tax Rate (Corp + Div)** | `(€27,900 + €18,746) / €100,000` | **46.65%** |

#### E. Cash Reconciliation Check

- **Cash In (customers incl. VAT):** `€303,200.00`
- **Cash Out:** Suppliers incl. VAT (`€78,700.00`) + Non-VAT OpEx (`€18,000.00`) + Payroll cash (`€45,000.00 + €13,050.00 + €180.00 = €58,230.00`) + Net VAT (`€39,500.00`) + IRES/IRAP (`€27,900.00`) + Dividend gross (`€72,100.00`) = **`€294,430.00`**
- **Net Cash Retained in Company:** `€303,200.00 − €294,430.00 =` **`€8,770.00`** = Non-cash depreciation (`€5,661.67`) + Unfunded TFR liability (`€3,108.33`). **Exact match to the cent.**
- **Total Remitted to Tax/Social Authorities (excl. TFR fund):** VAT (`€39,500.00`) + IRES (`€24,000.00`) + IRAP (`€3,900.00`) + Div WHT (`€18,746.00`) + Employee INPS (`€4,135.50`) + Employer INPS (`€13,050.00`) + INAIL (`€180.00`) + Employee IRPEF & addizionali (`€9,892.26 + €611.17 + €326.92 = €10,830.35`) = **`€114,341.85`**.

---

## 5. Official Sources & Verification Log

All rules cross-checked on **20 December 2026** against official Italian/EU institutions and Nessie's internal country skills:

1. **Legge di Bilancio 2026 (L. 30 dicembre 2025, n. 199)** — IRPEF 33% 2nd bracket, Neo-Residenti €300k/€50k, Crypto 33% / EMT 26%, Tobin Tax doubled (0.2%/0.4%/0.04%), short-term rental 2-property business rule. (*Gazzetta Ufficiale* / [normattiva.it](https://www.normattiva.it) / [fiscooggi.it](https://www.fiscooggi.it))
2. **Legge di Bilancio 2025 (L. 30 dicembre 2024, n. 207)** — One-shot FY 2025 *IRES premiale* (20%), €35k forfettario employment limit, structural *cuneo fiscale*, €2,000 crypto threshold repeal, DST €5.5M threshold repeal, POS–RT linkage mandate (art. 1 cc. 74–77).
3. **Agenzia delle Entrate — E-Invoicing, SdI, Preservation & Esterometro:**
   - [Guida compilazione FE / Esterometro](https://www.agenziaentrate.gov.it/portale/documents/20143/451259/Guida_compilazione-FE-Esterometro-V_1.9_2024-03-05.pdf)
   - [Conservazione sostitutiva FE](https://agenziaentrate.gov.it/portale/web/guest/aree-tematiche/fatturazione-elettronica/guida-fatturazione-elettronica/come-predisporre-inviare-ricevere-fe/come-si-conservano-fe)
   - Provvedimento AdE 31 Oct 2025 & *Gestione collegamenti* POS–RT (live 5 Mar 2026; deadline 20 Apr 2026) — [agenziaentrate.gov.it](https://www.agenziaentrate.gov.it)
   - Circolare AdE n. 13/E (16 Dec 2025) — EU cross-border SME VAT scheme (D.Lgs. 180/2024)
   - Circolare AdE n. 20/E (4 Nov 2024) — Tax residency reform (D.Lgs. 209/2023)
   - [Scadenzario Fiscale AdE](https://www1.agenziaentrate.gov.it/servizi/scadenzario/main.php)
4. **EU Split Payment Extension:** Council Implementing Decision (EU) **2026/1728** of 10 July 2026 (extending PA Split Payment through 30 June 2029) & MEF Department of Finance lists — [finanze.gov.it](https://www.finanze.gov.it).
5. **ADM Intrastat 2026 Simplification:** Determinazione ADM n. **84415/2026** (effective 25 Feb 2026; `INTRA 2-bis` raised to €2,000,000/quarter) — [adm.gov.it](https://www.adm.gov.it).
6. **MEF Addizionali & IRAP Rates:** [Dipartimento delle Finanze — Addizionali Regionali/Comunali & IRAP](https://www.finanze.gov.it); [Comune di Milano — Addizionale Comunale](https://www.comune.milano.it).
7. **INPS 2026 Circulars:**
   - **Circolare INPS n. 8 (3 Feb 2026)** — *Gestione Separata* 2026 rates (26.07% / 33.72% / 35.03% / 24%), min €18,808, max €122,295.
   - **Circolare INPS n. 14 (9 Feb 2026)** — *Artigiani e Commercianti* 2026 rates, minimals (€4,521.36 / €4,611.64), caps (€93,707 / €122,295).
   - [INPS 2026 daily contribution minimum (€58.13)](https://www.inps.it/it/it/inps-comunica/notizie/dettaglio-news-page.news.2026.02.lavoratori-dipendenti-limite-minimo-di-retribuzione-giornaliera-2026.html)
8. **Core Statutes & Civil Code:**
   - [Codice Civile (Normattiva consolidated)](https://www.normattiva.it/eli/id/1942/04/04/042U0262/CONSOLIDATED/20260614) — arts. 2214, 2220, 2423–2435-ter, 2430, 2477, **2478-bis**
   - TUIR (DPR 917/1986) — arts. 2, 13, 24-bis, 24-ter, 77, 84, 87, 89, **95(3)**, 96, **109(5)**, **110(7)**, **117–129**, **164**, **167**, 188-bis
   - **D.Lgs. 117/2026** — new *Testo Unico delle Imposte sui Redditi* (eff. **1 Jan 2027**)
   - **L.R. Veneto 32/2024** (Veneto IRAP 4.08% / Allegato C 4.55%) & **D.L. 21/2026 Art. 3 (conv. L. 49/2026)** (+2 pp IRAP surcharge annexed ATECO, 2026–2027)
   - DPR 633/1972 (IVA) — arts. 1, 7, 13, 16, 17-ter, 39, Tabella A
   - D.Lgs. 209/2023 (International Tax Reform: Residency, Impatriati, Pillar Two)
   - D.Lgs. 139/2024 (Inheritance/Gift Tax self-assessment & *coacervo* repeal)
   - EU Directive **DAC8** (auto-exchange of CASP crypto data from 1 Jan 2026)
9. **Internal Nessie Baseline Skills Cross-Checked:**
   - [docs/platform-skills/finance-accounting-it/SKILL.md](../../platform-skills/finance-accounting-it/SKILL.md)
   - [docs/platform-skills/finance-accounting-it/employment.md](../../platform-skills/finance-accounting-it/employment.md)
10. **Secondary Technical Cross-Checks:** PwC Worldwide Tax Summaries (Italy 2026) — [taxsummaries.pwc.com](https://taxsummaries.pwc.com/italy).

---

## Independent Grok 4.7 Review Verification (2026-12-20)

Applied all corrections and additions from the independent Grok 4.7 adversarial review:
- Fixed **Forfettario profitability coefficients** (L. 190/2014 Allegato 4): **40%** food/trade/accommodation & restaurants (ATECO 55–56), **54%** street trade (47.82/47.89), **62%** commercial intermediaries ONLY (46.1), **67%** residual incl. transport (49–53) & software/IT (62–63), **78%** regulated professions (64–66, 69–75, 85–88), **86%** construction/real estate (41–43, 68).
- Replaced erroneous "€103,000" note with exact **acconto thresholds**: IRPEF/cedolare/forfettario (≤€51.65 none, <€257.52 single Nov, 40%/60%), IRES/IRAP (≤€20.66 none, ≤€103 single Nov, 40%/60%), **ISA 50%/50%** (≤€206 single Nov).
- Fixed **Artigiani/Commercianti 2026 INPS minima** (Circ. 14/2026: €4,521.36 / €4,611.64 *already include* €7.44 maternity) + added 4 fixed dates (**18 May, 20 Aug, 16 Nov 2026, 16 Feb 2027**).
- Fixed **Veneto 2026 ordinary IRAP** to **4.08%** (L.R. Veneto 32/2024; Allegato C 4.55%) and added enacted 2026 IRAP surcharges (**L. 199/2025** banks **6.65%** / insurers **7.90%** for 2026–2028; **D.L. 21/2026 Art. 3 / L. 49/2026** annexed ATECO **5.90%** for 2026–2027).
- Fixed active **FatturaPA schema** to **v1.2.3** (specs v1.4, live 1 Apr 2025; v1.2.2 expired 31 Mar 2025; **v1.2.4 + RF21** scheduled 11 Jan 2027).
- Fixed demo **hotels/restaurants** deductibility (Art. 109(5) 75% vs Art. 95(3) €180.76/€258.23 employee business travel), **S.r.l. legal reserve citation** (**Art. 2478-bis c.c.**), **Art. 13 4-decimal truncation** (**€793.03**, cascading to Net IRPEF €9,892.26 / Net take-home €30,034.15 / total remitted €114,341.85), **€225 TFR INPS contribution**, and *addizionale* prior-year/advance payroll cash timing.
- Added **`FPR12`/`FPA12`**, **`RF01`/`RF17`/`RF19`/`RF21`**, **`TD16`/`TD20`/`TD21`/`TD28`**, **`N3.4–N3.6` & `N6.1–N6.9`**, **F24 *codici tributo***, **simplified invoice v1.0.2**, **`IT{piva}_{prog}.xml` naming**, **`conservazione` deadline**, **DST 30% advance base**, **company cars (20% IRES / 40% VAT)**, **IVA per cassa ≤€2M (`RF17`)**, **Enasarco**, **IMU base (`rendita × 1.05 × 160`)**, **Patent Box 110%**, **CFC/TP/consolidation**, and 2027 watchlist (**2nd Tobin doubling proposal** & **D.Lgs. 117/2026** eff. 1 Jan 2027).
