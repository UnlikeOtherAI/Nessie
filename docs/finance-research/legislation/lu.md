# Luxembourg (LU) — 2026 Commercial & Personal Financial and Tax Legislation

> **Verification date:** 2026-12-20 (cross-checked against existing Nessie LU skills verified 2026-12-07, the **2026 Pension Reform** effective 2026-01-01, **DAC8** Law of 2026-03-27, **Law of 18 Nov 2026 / *Mémorial A* No. 568** (Bill No. 8676 single-tax-class reform for 2028), and the **2027 Budget Law / Bill No. 8800** voted Dec 2026, pending *Mémorial* publication).
> **Cross-references:** [finance-accounting-lu/SKILL.md](../../platform-skills/finance-accounting-lu/SKILL.md) · [finance-accounting-lu/employment.md](../../platform-skills/finance-accounting-lu/employment.md)
> **Scope:** Grand Duchy of Luxembourg (EU Member State, Eurozone). Official languages for legislation & filings: French (primary legislative text on Legilux), German, and Luxembourgish (English portals available on Guichet.lu for guidance).

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Attribute | Value / Rule |
| --- | --- |
| **ISO country code** | `LU` (ISO 3166-1 alpha-2) |
| **Primary currency** | `EUR` (Euro) |
| **Tax / calendar year** | Individuals (IRPP / PIT): calendar year `1 Jan – 31 Dec`. Entities (IRC / CIT): statutory accounting year per articles of association (default calendar year; split/broken fiscal years permitted). |
| **Primary authorities** | **ACD** (*Administration des contributions directes* — direct taxes: IRC, ICC, IF/NWT, IRPP, RTS, WHT, Relibi, DAC8) · **AED** (*Administration de l'enregistrement, des domaines et de la TVA* — TVA/VAT, registration duties, subscription tax, inheritance tax, FAIA audits) · **CCSS** (*Centre commun de la sécurité sociale* — social security, DECSAL, SECUline) · **RCS / LBR** (*Registre de commerce et des sociétés* / *Luxembourg Business Registers*) · **STATEC** (Intrastat & CPI indexation) · **ITM** (*Inspection du travail et des mines* — labour law & SSM) · **CNAP** (pension insurance) · **CNS** (health insurance) |
| **Formal filing channels** | **MyGuichet.lu** (LuxTrust authentication — Form 500, Form 100, EU SME VAT scheme, B2G Peppol) · **eCDF** (*plateforme électronique de collecte des données financières* — TVA returns, annual accounts, PCN) · **LBR / RCS** (statutory financial statement deposit) · **SECUline / DECSAL** (monthly CCSS payroll declarations) · **IDEP.WEB** (STATEC Intrastat) · **Peppol** (B2G e-invoicing) |

### Statutory Identifier Regexes & Checksums

| Identifier | Scope | Exact Regex | Validation / Notes |
| --- | --- | --- | --- |
| **Numéro de TVA** (*TVA ID*) | VAT-registered entities & businesses | `^LU\d{8}$` | 10 chars (`LU` + 8 digits: `N1–N6` base sequence + `C1C2` check digits). **Checksum (Mod-89):** `parseInt(digits.slice(6, 8)) === parseInt(digits.slice(0, 6)) % 89` (check pair always falls in `00–88`; values `89–99` cannot be valid). Verify live via EU **VIES**. |
| **Matricule national (Legal Entity)** | Companies, S.à r.l., S.A., associations, partnerships | `^\d{11}$` | 11 digits: `AAAA FF XXXX C` — `AAAA` = year of incorporation (`0000` if unknown), `FF` = legal form code (`20–99`), `XXXX` = 4-digit sequence, `C` = **Mod-11 check digit** with left-to-right weights `[5, 4, 3, 2, 7, 6, 5, 4, 3, 2]`. Let `r = sum % 11`: if `r === 0` then `C = 0`; if `r === 1` sequence is **invalid/unallocated**; else `C = 11 - r`. Serves as TIN for ACD/CCSS. |
| **Matricule national (Natural Person)** | Residents, employees, directors, frontier workers | `^\d{13}$` | 13 digits (`RNPP` / CCSS): `AAAAMMJJ XXX C1 C2` — birth date + 3-digit sequence + `C1` (**Luhn / Mod-10** over first 11 digits) + `C2` (**Verhoeff** dihedral `D5` check digit over first 12 digits). |
| **RCS Number** | Trade & Companies Register (*LBR*) | `^[ABEFGHJL]\d+$` *(commercial companies: `^B\d+$`)* | Commercial companies (S.à r.l., S.A., S.C.A., etc.) carry prefix **`B`** followed by numeric sequence (e.g., `B123456`). Other prefixes: `A` (sole traders), `F` (ASBL/foundations), `E` (economic interest groups), `G` (cooperatives), `J` (civil companies), `L` (SIF/funds/other entities). Mandatory on commercial invoices and stationery. |
| **IBAN (Luxembourg)** | Bank accounts | `^LU\d{2}\d{3}[A-Z0-9]{13}$` | 20 alphanumeric characters (`LU` + 2 check digits + 3-digit bank code + 13-char account number). Standard ISO 13616 Mod-97 check. |

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporate Income Tax (*Impôt sur le revenu des collectivités* — IRC) & Municipal Business Tax (*Impôt commercial communal* — ICC)

Governed by the *Loi concernant l'impôt sur le revenu* (LIR, **Art. 174**) and the *Loi concernant l'impôt commercial communal* (LICC).

#### 2026 Rates vs. Enacted 2027 Reform (Bill No. 8800, adopted 16 Dec 2026)

In **2025**, Luxembourg implemented a 1 pp IRC cut (from 17%/15% to **16%/14%**, effective for both **2025 and 2026**). In **December 2026**, the Chamber of Deputies voted the **2027 Budget Law (Bill No. 8800, pending *Mémorial* publication)**, enacting a further 1 pp IRC cut and widening the brackets effective **1 January 2027**:

| Parameter | **2026 (Current)** | **Enacted 2027 (Bill No. 8800)** | Notes |
| --- | --- | --- | --- |
| **Lower IRC bracket** | **14%** (`≤ €175,000`) | **13%** (`≤ €200,000`) | SME reduced rate |
| **Transitional smoothing band** | **€24,500 + 30%** on excess over €175,000 (`€175,001 – €200,000`) | **€26,000 + 23%** on excess over €200,000 (`€200,001 – €250,000`) | Eliminates cliff-edge jump between lower and standard rates |
| **Standard IRC bracket** | **16%** (`> €200,000`) | **15%** (`> €250,000`) | Statutory headline corporate rate |
| **Employment Fund surcharge** (*Fonds pour l'emploi*) | **7%** of IRC | **7%** of IRC | Applied directly on calculated IRC |
| **Effective national IRC rate** (`top bracket`) | **17.12%** (`16% × 1.07`) | **16.05%** (`15% × 1.07`) | Before ICC |
| **Municipal Business Tax (ICC)** — base rate | **3.00%** × municipal multiplier | **3.00%** × municipal multiplier | Base taxable profit reduced by **€17,500** allowance for IRC entities (**€40,000** for sole traders & partnerships) |
| **ICC — Luxembourg City** (multiplier **225%**) | **6.75%** (`3% × 2.25`) | **6.75%** (`3% × 2.25`) | Other communes vary (typically 6.75%–10.50%; e.g. 225%–350%) |
| **Combined headline rate (Luxembourg City)** | **23.87%** (`17.12% + 6.75%`) | **22.80%** (`16.05% + 6.75%`) | Applies to marginal profit above top threshold (note €17,500 ICC allowance lowers effective average rate slightly on smaller profits) |

#### Key Corporate Tax Regimes & Incentives (2026 & Enacted 2027)

| Regime / Rule | 2026 Statutory Rule | Enacted 2027 Change (Bill No. 8800) / Notes |
| --- | --- | --- |
| **Participation exemption** (Art. 166 LIR — *SOPARFI*) | **100% exempt** on dividends & liquidation proceeds if **≥ 10%** stake **or ≥ €1.2M** acquisition price; **100% exempt** on capital gains if **≥ 10%** stake **or ≥ €6M** acquisition price. Minimum uninterrupted holding period: **12 months**. | Must be a qualifying taxable EU/PSD or comparable-tax entity. Taxpayers may elect to **opt out** of the exemption (per 2025 reform) where preserving tax losses is more advantageous. |
| **IP Box** (Art. 50ter LIR) | **80% exemption** from IRC & ICC on net qualifying IP income (patents, copyrighted software, utility models) under OECD modified nexus approach; **100% NWT exemption** on qualifying IP assets. | Effective headline rate ≈ **4.77%** in Luxembourg City in 2026 (`23.87% × 20%`). |
| **Loss carryforward** | **17 years** for losses incurred from FY 2017–2026 (losses FY 1991–2016: indefinite). **No loss carryback.** | **Abolished by Bill No. 8800 (16 Dec 2026):** **Indefinite** carryforward restored for all losses incurred in FY ending after 31 Dec 1990 (including 2017–2026 losses) for both IRC & ICC. |
| **Interest limitation (ATAD I)** | Net borrowing costs limited to the higher of **30% fiscal EBITDA** or **€3,000,000**; excess carried forward indefinitely (single-entity / fiscal unity). | Unchanged. |
| **Fiscal unity** (*intégration fiscale*, Art. 164bis LIR) | **≥ 95%** direct or indirect ownership (horizontal & vertical unity permitted; 5-year minimum lock-in). | Unchanged. |
| **Investment tax credits** (*bonification d'impôt pour investissement*) | Standard supplementary & global credits; **18%** combined ceiling for qualifying digital/ecological transition projects (since 2024). | **Bill No. 8800:** Combined digital/ecological transition credit raised **18% → 21%** (depreciable tangible asset component raised **6% → 9%**). |
| **Pillar Two (GloBE)** | **15% effective minimum tax** (QDMTT / IIR / UTPR) under the Law of 22 Dec 2023 transposing EU Directive 2022/2523, for MNE & large domestic groups with consolidated revenue **≥ €750M** in ≥ 2 of the prior 4 FYs. | Interacts with IP Box / exemptions — standalone ETR below 15% may trigger a top-up tax. |

- **Corporate tax return (Form 500):** Covers **IRC, ICC, and IF/NWT** jointly for resident capital companies (S.à r.l., S.A., SOPARFI, etc.).
- **Statutory filing deadline:** **31 December of the following year** (e.g., FY 2025 due **31 Dec 2026**; FY 2026 due **31 Dec 2027**). Mandatory electronic filing via **MyGuichet.lu** (LuxTrust authentication). Quarterly advance payments (*avances*) are due **10 Mar, 10 Jun, 10 Sep, 10 Dec** for IRC/ICC (and **10 Feb, 10 May, 10 Aug, 10 Nov** for IF/NWT).

### 2.2 Net Wealth Tax (*Impôt sur la fortune* — IF / NWT)

Governed by the *Loi concernant l'impôt sur la fortune* (VStG / *Bewertungsgesetz* § 8(2)). Applies **only to corporate entities** (personal NWT was abolished in 2006).

| Parameter | 2026 Rule | Notes |
| --- | --- | --- |
| **Ordinary NWT rate (≤ €500M unitary value)** | **0.50%** | On net taxable wealth (*valeur unitaire*) as of **1 January** of the tax year |
| **Ordinary NWT rate (> €500M unitary value)** | **0.05%** | Marginal rate on unitary value exceeding €500,000,000 (first €500M taxed at 0.50% = €2.5M) |
| **Special reserve reduction** | Up to **IRC + 7% solidarity** of prior year | Requires allocating **5× the NWT reduction amount** to a locked non-distributable reserve held for **5 years** (reduces ordinary NWT, never below minimum NWT) |

#### Reformed Minimum NWT Scale (Simplified from Tax Year 2025 Onwards)

Following the Constitutional Court ruling and the 2025 simplification, the old asset-composition test (90% financial-asset rule for SOPARFIs) was **completely abolished**. Minimum NWT is now determined **solely by the closing balance sheet total** of the prior financial year:

| Prior Closing Balance Sheet Total | Minimum NWT (2025 & 2026) |
| --- | --- |
| **`≤ €350,000`** | **€535** *(€500 + 7% solidarity)* |
| **`> €350,000` and `≤ €2,000,000`** | **€1,605** *(€1,500 + 7% solidarity)* |
| **`> €2,000,000`** | **€4,815** *(€4,500 + 7% solidarity)* |

- **Offset mechanism:** Under § 8(2) VStG, Minimum NWT for Year *N* is **reduced by the prior year's (Year *N−1*) IRC + 7% solidarity surcharge** (after tax credits). Therefore, the company pays:
  $$\text{NWT Payable} = \max\Big(\text{Ordinary NWT},\; \max\big(0,\; \text{Minimum NWT} - \text{IRC+Sol}_{N-1}\big)\Big)$$
  Operating companies with sufficient prior-year IRC absorb the minimum floor completely; pure holding companies (SOPARFIs) with exempt dividends/gains typically pay the flat minimum (€535, €1,605, or €4,815).

### 2.3 Value Added Tax (*Taxe sur la valeur ajoutée* — TVA)

Governed by the *Loi du 12 février 1979 concernant la TVA* (coordinated 2026 text on [pfi.public.lu](https://pfi.public.lu/dam-assets/pdf/legislation/tva/loi/loi-tva-2026-01-01.pdf#page=96)). Luxembourg retains the **lowest standard VAT rate in the European Union**.

| Rate | 2026 Scope | Notes |
| --- | --- | --- |
| **17%** *(Standard)* | Default rate for goods & services not eligible for reduced rates | Lowest standard rate in the EU |
| **14%** *(Intermediate)* | Certain wines (≤ 13% ABV), solid mineral fuels, mineral oils, washing/cleaning products, printed advertising & catalogues, custody/management of securities | Narrow statutory schedule |
| **8%** *(Reduced)* | Electricity, natural/district heating gas, hairdressing, flowers/plants, bicycle/shoe/clothing repairs, domestic window cleaning & home care services | Energy & selected labour-intensive services |
| **3%** *(Super-reduced)* | Foodstuffs & non-alcoholic beverages, restaurant/catering services (excl. alcohol), pharmaceuticals, books/e-books/newspapers, water supply, passenger transport, children's clothing & footwear, primary-residence construction/renovation *(subject to €50,000 VAT-relief cap per dwelling)* | Broad social & cultural essentials |
| **0%** *(Zero-rated / Exempt with right to deduct)* | Exports outside EU, intra-EU B2B supplies of goods, international passenger air/sea transport | Preserves input TVA deduction |
| **Exempt** *(no right to deduct)* | Financial & insurance services, investment fund management, healthcare, education, long-term residential rental (commercial lease option available) | Common for Luxembourg banks, funds, and insurers |

- **Currency & invoice conversion (Art. 37 & Art. 63 TVA Law):** Invoices may display another currency, but **TVA payable or adjusted must be stated in EUR**, keeping the original currency, FX rate (**ECB reference rate** or contractual/customs rate where permitted), and tax point date. Credit notes must reference the original invoice and state the particulars changed.
- **Small-enterprise franchise (*régime de franchise*, effective 1 Jan 2025):**
  - National annual turnover threshold raised from €35,000 to **€50,000** (excl. TVA).
  - **10% in-year tolerance margin** up to **€55,000**: exemption holds through year-end unless turnover crosses €55,000, in which case TVA applies immediately from the breaching transaction.
  - **EU Cross-Border SME Scheme (from 1 Jan 2025):** Luxembourg SMEs with **total EU-wide annual turnover ≤ €100,000** may apply the local small-enterprise exemption in other EU Member States (and vice versa), managed via **MyGuichet.lu** with quarterly turnover reporting.
- **Filing frequencies & eCDF deadlines** (AED assigns regime using prior-year **annual turnover excl. TVA** *and* **intra-EU acquisitions of goods + qualifying intra-EU inbound services**):

| Assigned Regime | Prior-Year Turnover Band (excl. TVA) | Periodic Return & Payment | Annual Summary Return |
| --- | --- | --- | --- |
| **Monthly + Annual** | **`> €620,000`** | Before the **15th** of the following month *(electronic eCDF/XML)* | Before **1 May** of following year |
| **Quarterly + Annual** | **`> €112,000` to `€620,000`** | Before the **15th** of the month after quarter-end | Before **1 May** of following year |
| **Annual-only** | **`≤ €112,000`** *(ordinary taxpayer)* | — | Before **1 March** of following year |

  *(Since 1 Jan 2020, all TVA returns are filed electronically via **eCDF** form or prescribed XML. Corrections copy the filed declaration in eCDF, amend, and resubmit while preserving both filing records.)*
- **Recapitulative statements (*état récapitulatif*):** Separate electronic filing in eCDF for intra-EU B2B supplies of goods and reverse-charge services (with buyer VAT ID, country, goods/services flag, and EUR net value). **Statement periodicity** is AED-assigned (monthly or quarterly) and **may differ** from the TVA return period. Due by the **25th** of the month following the period (electronic).
- **Intrastat (STATEC — 2026 thresholds):** Evaluated independently for each direction:

| Annual Intra-EU Trade Value | **Arrivals** (purchases into LU) | **Dispatches** (sales out of LU) | Declaration Type & Channel |
| --- | --- | --- | --- |
| Exempt (no filing) | **`< €250,000`** | **`< €200,000`** | None |
| Simplified (`DS`) | **`≥ €250,000` and `< €375,000`** | **`≥ €200,000` and `< €375,000`** | **IDEP.WEB** (16th working day) or paper (6th working day) |
| Detailed (`DD`) | **`≥ €375,000` and `< €4,000,000`** | **`≥ €375,000` and `< €8,000,000`** | **IDEP.WEB** (16th working day) |
| Extended Detailed (`DDE`) | **`≥ €4,000,000`** | **`≥ €8,000,000`** | **IDEP.WEB** (16th working day) |

### 2.4 Withholding Taxes (WHT / *Retenues à la source*)

| Payment Type | Statutory Domestic Rate | Key Exemptions / Reliefs |
| --- | --- | --- |
| **Dividends** (Art. 146 LIR) | **15%** | **0%** under **EU Parent-Subsidiary Directive** & Art. 147 LIR for qualifying EU / EEA / treaty-partner corporate parents holding **≥ 10%** (or **≥ €1.2M** cost) for an uninterrupted **12 months**. Reduced rates (0%–10%) under Luxembourg's 85+ DTTs. Filing & payment due within **8 days** of dividend availability (Form 900). |
| **Interest** | **0%** | No domestic WHT on arm's-length commercial/bond interest to corporate or non-resident lenders (exception: profit-sharing bonds assimilated to dividends, and **20% Relibi** for resident individuals — see §3.5). |
| **Royalties** | **0%** | No domestic WHT on IP/patent/software royalties. |
| **Liquidation proceeds** | **0%** | Exempt from dividend WHT. |
| **Directors' fees** (*tantièmes*, non-executive) | **20%** *(gross; effective 25% if company absorbs tax)* | Non-resident & resident non-executive board members (Form 510). |

### 2.5 Local & Transaction Taxes

- **Municipal Business Tax (ICC):** See §2.1 (3% base × municipal multiplier; **6.75%** in Luxembourg City; €17,500 corporate / €40,000 individual allowance).
- **Real Estate Transfer Tax (*Droits d'enregistrement et de transcription*):**
  - Standard rate: **6%** registration duty + **1%** transcription tax = **7% total**.
  - **Luxembourg City commercial surcharge:** **+3%** (50% of the 6% registration duty) on commercial buildings, retail, and offices located in *Ville de Luxembourg* → **10% total**.
  - ***Bëllegen Akt* (primary-residence buyer tax credit):** Raised retroactively from €40,000 to **€45,000 per individual buyer** for notarial deeds signed **on or after 16 July 2026** (up to **€90,000** for a couple purchasing jointly) *(Bill No. 8800 / Bëllegen Akt voted Dec 2026; pending *Mémorial* publication)*.
- **Subscription Tax (*Taxe d'abonnement*):** Annual tax on NAV of regulated/alternative investment funds (UCIs, SIFs, RAIFs), paid quarterly:
  - **0.05% p.a.** standard retail funds (e.g., Part I UCITS).
  - **0.01% p.a.** institutional share classes, money market funds, SIFs, RAIFs, and qualifying sustainable/ESG allocations (reduced tiers down to 0.01%–0.04% for Taxonomy-aligned portfolios).
  - **0%** for certain pension funds, microfinance funds, ELTIFs, PEPPs, and active/passive ETFs meeting statutory exemptions.
- **Property Tax (*Impôt foncier*):** Municipal tax based on outdated 1941 unitary values (typically modest for residential/commercial property; rate set by commune).

### 2.6 Statutory Accounting, Audit Thresholds & Retention

- **Mandatory Chart of Accounts — PCN 2020 (*Plan comptable normalisé*):** Established by Grand-Ducal Regulation (effective FY starting ≥ 1 Jan 2020). Applies to commercial enterprises, S.à r.l., S.A., S.C.A., and branches (exclusions for banks/insurers/UCIs under sector GAAP). 7 statutory classes:
  - Classes **1–5**: Balance sheet (1 Equity/Long-term debt, 2 Fixed assets, 3 Inventories, 4 Third-party/Current receivables & payables incl. TVA/CCSS, 5 Financial/Cash & bank).
  - Classes **6–7**: Profit & Loss (6 Charges/Expenses, 7 Produits/Revenue).
- **Accounting Frameworks:** **LUX GAAP** (historical cost, optional fair-value option for financial instruments) is default. **IFRS** (EU-endorsed) is permitted optionally for standalone & consolidated accounts (mandatory for listed consolidated groups).
- **Company Size Thresholds — EU Delegated Directive 2023/2775** (transposed via Grand-Ducal Regulation of **25 October 2024**; maximum thresholds adopted, retroactive option from FY 2023; **two-consecutive-year rule** applies. Per **CNC Q&A 24/034**, no **micro-undertaking** category exists in Luxembourg law; Bill 8286 is not in force for 2026):

| Category *(≤ 2 of 3 criteria)* | Balance Sheet Total | Net Turnover | Avg. Employees | Statutory Audit (*réviseur d'entreprises agréé*) |
| --- | --- | --- | --- | --- |
| **Small** | **`≤ €7,500,000`** *(was €4.4M)* | **`≤ €15,000,000`** *(was €8.8M)* | `≤ 50` | **Exempt** (unless holding/PIE or articles mandate) |
| **Medium** | **`≤ €25,000,000`** *(was €20M)* | **`≤ €50,000,000`** *(was €40M)* | `≤ 250` | **Mandatory** statutory audit |
| **Large** | **`> €25,000,000`** | **`> €50,000,000`** | `> 250` | **Mandatory** statutory audit + CSRD phased scope |

- **Annual Accounts Filing Deadline (6 + 1 Months):** Shareholder AGM approval within **6 months** of FY end; electronic filing via **eCDF** and deposit at **RCS / LBR** within **1 month of approval** = **7 months maximum** (e.g., FY ending 31 Dec 2026 → approve by 30 Jun 2027, deposit by **31 Jul 2027**). Late LBR surcharges: **€50–€500** (excl. TVA) depending on delay.
- **Record Retention:** **10 years** from financial year-end for accounting books, invoices, PCN journals, bank statements, and payroll records (Commercial Code / ITM). *(Note: Guichet documents a separate 5-year liquidation retention rule; always verify open TVA/audit retention obligations before disposal in liquidation.)*

### 2.7 E-Invoicing & Electronic Audit Files (FAIA)

- **B2G Mandatory E-Invoicing (since 18 March 2023):** All suppliers (all sizes) under public procurement or concession contracts must issue structured e-invoices and credit notes (EN 16931 / UBL / CII) via **Peppol** or **MyGuichet.lu**. Retain native XML, buyer/contract reference, and delivery evidence.
- **B2B E-Invoicing (2026):** Voluntary (mutual acceptance); **no domestic B2B mandate in force in 2026** (preparing for EU **ViDA** 2030 cross-border DRR).
- **FAIA (*Fichier d'Audit Informatisé AED*):** Luxembourg's OECD **SAF-T XML** audit file (**technical schema version 2.01**, published on `pfi.public.lu`).
  - **Trigger:** **On demand** during an AED TVA audit (not periodic filing).
  - **Scope:** Mandatory for businesses keeping **electronic bookkeeping subject to PCN**; exclusions apply to simplified regimes, annual turnover **`≤ €112,000`**, and very low transaction volumes (AED FAQ notes **~500 transaction chains** as an indicator for manual review).
  - **Contents:** Header, MasterFiles (GeneralLedgerAccounts mapped to PCN 2020 `StandardAccountID`, Customers, Suppliers, TaxTable), GeneralLedgerEntries (all chronological journal lines with debit/credit & VAT codes), and SourceDocuments (SalesInvoices, PurchaseInvoices, Payments).

---

## 3. Personal Taxes

### 3.1 Tax Residency & Tax Classes (2026 vs. Enacted 2028 Reform)

- **Residency (Art. 2 LIR):** An individual is a **Luxembourg tax resident** (worldwide income) if they maintain a **tax domicile** (permanent home available for use) in Luxembourg **or** have a **customary abode** (*séjour habituel*, continuous presence **> 6 months**, ignoring short absences). Non-residents (including cross-border frontier workers from FR/BE/DE) are taxed on Luxembourg-source income only; may opt for **assimilation** to resident status (if ≥ 90% worldwide income is Luxembourg-sourced, with specific Belgium/EU rules).
- **2026 Tax Classes (Art. 119 LIR):**
  - **Class 1:** Single individuals without dependent children (and divorced/separated past transitional window).
  - **Class 1a:** Single parents (*abattement monoparental* + CIM), widowed persons (past 3-year transitional Class 2), and taxpayers aged **≥ 64** on 1 January of the tax year.
  - **Class 2:** Married couples and registered partners (**PACS** ≥ full tax year) taxed jointly via **income splitting** (doubling the Class 1 scale).
- **Landmark Reform — Bill No. 8676 / Law of 18 Nov 2026 (*Mémorial A* No. 568, eff. 1 Jan 2028):**
  - Replaces Classes 1, 1a, and 2 from **1 January 2028** with **Class U / *Tarif U*** (individual taxation, **10 brackets**, zero band **€26,650** — *not* 2×€13,230 = €26,460, which is *Tarif T* — top rate 42%, automatic indexation every 4 index tranches). Full *Tarif U* schedule: `0% ≤ €26,650`, `11% ≤ €31,500`, `14% ≤ €35,500`, `19% ≤ €39,400`, `25% ≤ €44,400`, `32% ≤ €49,500`, `39% ≤ €117,500`, `40% ≤ €176,200`, `41% ≤ €234,800`, `42% > €234,800`.
  - Existing couples married/PACS'd **before 1 Jan 2028** keep joint taxation automatically under transitional ***Tarif T*** (zero band €26,460) through **2052** (25 years), with an **irrevocable** option to switch to *Tarif U* (plus 5-year *Tarif T* window for widowed/divorced). Deadline to switch payroll withholding cards for 1 Jan 2028: **30 November 2027**.
  - Accompanying family measures effective 2028: new **€5,400/yr** early-childhood allowance (children under 3); **CIM** single-parent credit raised €3,504 → **€4,008/yr**; childcare/domestic deduction raised to €6,000.

### 3.2 Personal Income Tax (*Impôt sur le revenu des personnes physiques* — IRPP, 2026)

Unchanged from 2025 (incorporating the 2.5 index-tranche inflation adjustment enacted via the *Entlaaschtungs-Pak*). Taxable income is **rounded down to the nearest multiple of €50** (Art. 119 LIR).

#### Complete 2026 Class 1 Progressive Scale (Art. 118 LIR — 23 Brackets)

| # | Adjusted Taxable Income (EUR) | Marginal Rate | Tax in Band (EUR) | Cumulative Tax at Top (EUR) |
| ---: | --- | ---: | ---: | ---: |
| 1 | `0 – 13,230` | **0%** | `0.00` | `0.00` |
| 2 | `13,230 – 15,435` | **8%** | `176.40` | `176.40` |
| 3 | `15,435 – 17,640` | **9%** | `198.45` | `374.85` |
| 4 | `17,640 – 19,845` | **10%** | `220.50` | `595.35` |
| 5 | `19,845 – 22,050` | **11%** | `242.55` | `837.90` |
| 6 | `22,050 – 24,255` | **12%** | `264.60` | `1,102.50` |
| 7 | `24,255 – 26,550` | **14%** | `321.30` | `1,423.80` |
| 8 | `26,550 – 28,845` | **16%** | `367.20` | `1,791.00` |
| 9 | `28,845 – 31,140` | **18%** | `413.10` | `2,204.10` |
| 10 | `31,140 – 33,435` | **20%** | `459.00` | `2,663.10` |
| 11 | `33,435 – 35,730` | **22%** | `504.90` | `3,168.00` |
| 12 | `35,730 – 38,025` | **24%** | `550.80` | `3,718.80` |
| 13 | `38,025 – 40,320` | **26%** | `596.70` | `4,315.50` |
| 14 | `40,320 – 42,615` | **28%** | `642.60` | `4,958.10` |
| 15 | `42,615 – 44,910` | **30%** | `688.50` | `5,646.60` |
| 16 | `44,910 – 47,205` | **32%** | `734.40` | `6,381.00` |
| 17 | `47,205 – 49,500` | **34%** | `780.30` | `7,161.30` |
| 18 | `49,500 – 51,795` | **36%** | `826.20` | `7,987.50` |
| 19 | `51,795 – 54,090` | **38%** | `872.10` | `8,859.60` |
| 20 | `54,090 – 117,450` | **39%** | `24,710.40` | `33,570.00` |
| 21 | `117,450 – 176,160` | **40%** | `23,484.00` | `57,054.00` |
| 22 | `176,160 – 234,870` | **41%** | `24,071.10` | `81,125.10` |
| 23 | **`> 234,870`** | **42%** | — | `81,125.10 + 42% × excess` |

- **Employment Fund Solidarity Surcharge (*contribution au fonds pour l'emploi*):**
  - **7%** on income tax corresponding to taxable income **`≤ €150,000`** (Classes 1 / 1a) or **`≤ €300,000`** (Class 2).
  - **9%** on the portion of income tax corresponding to taxable income **`> €150,000`** (Classes 1 / 1a) or **`> €300,000`** (Class 2).
  - **Peak combined marginal rate:** `42% × 1.09 =` **`45.78%`**.
- **Standard Deductions & 2026 Employee Tax Credits:**
  - *Frais d'obtention* (flat employment expenses): **€540/year** (mandatory standard deduction).
  - *Dépenses spéciales* (flat lump sum, excl. deductible CCSS): **€480/year** (doubled to €960 for jointly taxed couples both earning).
  - **CIS (*Crédit d'impôt pour salariés*, 2026):** `€300 + (gross − €936) × 0.029` for `€936–€11,265`; flat **€600** for `€11,266–€40,000`; `€600 − (gross − €40,000) × 0.015` for `€40,001–€79,999`; **€0** at `≥ €80,000`.
  - **CI-CO2 (*Crédit d'impôt CO2*, 2026):** Flat **€216** (up from €192 in 2025) for `€936–€40,000`; `€216 − (gross − €40,000) × 0.0054` for `€40,001–€79,999`; **€0** at `≥ €80,000`.
  - **CIM (*Crédit d'impôt monoparental*, Class 1a, 2026):** **€3,504/yr** if adjusted taxable income `< €60,000`; tapers at `0.0612 × (ATI − €60,000)` over `€60,000–€105,000`; floor **€750/yr** above `€105,000` (reduced by 50% of annual child maintenance received above €2,712).
- **Personal Tax Return (Form 100):** Due **31 December of the following year** (no extension beyond 31 Dec; FY 2025 due **31 Dec 2026**, FY 2026 due **31 Dec 2027**). Electronic assistant on **MyGuichet.lu**. Non-filing / optional annual adjustment: Form 163.
- **2027 Key IRPP & Labour Updates (Bill No. 8800, voted Dec 2026 pending *Mémorial* publication):** Class 1 zero band **€13,565** & 42% threshold **€240,803** (Class 2: **€27,130** / **€481,606** — do *not* multiply 2026 bands by 1.025); **Art. 130(5) LIR €75,000** inherited-home allowance; hiring credit extended to **31 Dec 2029**; temp-worker flat tax **6.5% / 8%** up to **€21/h**; **SSM +3.8%** from 1 Jan 2027 (Bill 8837).

### 3.3 Self-Employed (*Commerçants / Artisans / Professions libérales*)

- **Personal Income Tax:** Business profits taxed under progressive **IRPP** brackets (§3.2) plus **ICC** (after the **€40,000** individual/partnership allowance; ICC is deductible as a business expense for IRPP).
- **CCSS Social Security (Main Activity — 2026):** Because there is no employer, the self-employed person pays both shares (~**25%–26%** effective core rate; bounded by **1× SSM floor** and **5× SSM cap**, except dépendance):

| CCSS Branch (Self-Employed, 2026) | Rate | Notes |
| --- | ---: | --- |
| **Pension insurance** (*assurance pension*) | **17.00%** | **2026 Reform:** Total 25.5% = 17.00% self-employed + 8.50% State (up from 16.00% in 2025) |
| **Health — healthcare** (*soins de santé*) | **5.60%** | Deductible from IRPP |
| **Health — cash benefits** (*prestations en espèces*) | **0.50%** | Mandatory (sick-leave benefit after waiting period) |
| **Accident insurance** (*AAA*) | **~0.65%** | Base rate × bonus-malus factor (`0.85–1.50`) |
| **Occupational health** (*STM*) | **0.14%** | Where applicable |
| **Long-term care** (*dépendance*) | **1.40%** | **Uncapped**; ¼ SSM abatement applies; **NOT** tax-deductible |
| **Employers' Mutual Insurance** (*Mutualité*, optional) | `0.23% – 2.66%` | Voluntary Classes 1–4 for day-one sickness cash cover |

### 3.4 Employment, Payroll & Social Security (CCSS 2026)

#### Major 2026 Changes: Pension Reform & Wage Indexation

1. **2026 Pension Reform (effective 1 January 2026):** Total pension contribution raised from **24.0% → 25.5%** (fixed through 2032), split **8.50% employee / 8.50% employer / 8.50% State** (up from 8.00% each). Early retirement at 60 insurance period gradually increases starting July 2026 (+1 month, +8 months total by 2030); progressive part-time pension introduced.
2. **2026 Wage Indexation Tranches (STATEC / ITM):**
   - **1 Jan – 31 May 2026:** Index **`968.04`** → Adult unqualified SSM = **`€2,703.74 / month`** (5× cap = `round(279.30 × 9.6804 × 5)` = **`€13,518.68 / month`**; ¼ abatement = **`€675.93 / month`**).
   - **1 Jun – 31 Dec 2026:** Index **`992.24`** → Adult unqualified SSM = **`€2,771.33 / month`** (`€16.0192 / hr`; **5× cap = `€13,856.63 / month`**; **¼ abatement = `€692.83 / month`**).
   - Skilled adult SSM (120%) at index 992.24: **`€3,325.59 / month`** (`€19.2231 / hr`). Adolescents: 17–18 yrs (80%) `€2,217.06`; 15–17 yrs (75%) `€2,078.49`.

#### 2026 CCSS Private-Sector Contribution Rates

| Insurance Branch | Employee Share | Employer Share | Cap / Base | Tax-Deductible? |
| --- | ---: | ---: | --- | --- |
| **Pension insurance** | **8.50%** | **8.50%** | Capped at **5× SSM** (`€13,856.63/mo` from Jun 2026) | Yes (employee share) |
| **Health — healthcare** (*soins de santé*) | **2.80%** | **2.80%** | Capped at **5× SSM** | Yes |
| **Health — cash benefits** (*espèces*) | **0.25%** | **0.25%** | Capped at **5× SSM** | Yes |
| *(Subtotal: Employee Health + Pension)* | ***11.55%*** | ***11.55%*** | *Capped at 5× SSM* | *Yes* |
| **Mutualité des employeurs** (absenteeism) | — | **Class 1: `0.23%`** · **Class 2: `0.95%`** · **Class 3: `1.56%`** · **Class 4: `2.66%`** | Capped at **5× SSM** (reassigned annually by CCSS) | Employer cost |
| **Accident insurance (AAA)** | — | **Base `0.65%` × bonus-malus** (`0.85–1.50`) | Capped at **5× SSM** | Employer cost |
| **Occupational health (STM)** | — | **`0.14%`** *(typical)* | Capped at **5× SSM** | Employer cost |
| **Long-term care (*dépendance*)** | **1.40%** | — | **Uncapped**; less **¼ SSM abatement** (`€692.83/mo` from Jun 2026) | **No** |
| **Total Typical Rate** | **`12.95%`** *(before ¼ SSM dep. abatement)* | **`12.57% – 15.00%`** *(depending on Mutualité & AAA)* | — | — |

- **Operational rules (cross-check [employment.md](../../platform-skills/finance-accounting-lu/employment.md)):**
  - **Hire / Exit:** Declare employee entry and exit to CCSS within **8 days**.
  - **Hours & Leave:** Normal working time **8 h/day, 40 h/week**; statutory annual leave **26 working days**.
  - **Pay date:** Cash salary due by the **last day of the calendar month**.
  - **Sick pay:** Employer salary continuation through the end of the month containing the **77th day of incapacity** in a rolling **18-month** reference period (then CNS takes over; Mutualité reimburses 80% of continued pay).
  - **Reporting:** Monthly **DECSAL** via **SECUline** (gross wages + actual paid hours; supports retroactive corrections). Withheld payroll tax (**RTS**) reported & paid to ACD within **10 days** after the assigned period (monthly, quarterly, or annual depending on withholding volume).

### 3.5 Investments, Capital Gains, Crypto & DAC8

| Income / Asset Class | 2026 Tax Treatment | Enacted 2027 Change (Bill No. 8800) / Notes |
| --- | --- | --- |
| **Dividends** (from qualifying LU/EU/treaty taxable capital companies) | **15% WHT** (domestic). **50% exemption under Art. 115(15a) LIR** + **€1,500** annual investment income allowance (€3,000 Class 2); remaining half taxed at progressive IRPP; 15% WHT credited in full. | Applies to resident individuals holding shares in private wealth. |
| **Interest (bank deposits / bonds)** | **Relibi 20% final WHT** (*retenue d'impôt libératoire*) on qualifying interest paid by LU paying agents to LU residents (above €250/yr exemption for savings accounts). Foreign paying-agent interest may opt into 20% final declaration (**Form 931**) by 31 Mar of following year. | Fully discharging; excluded from progressive IRPP. |
| **Shares (`< 10%` stake) & Crypto-assets** | **Held `≤ 6 months`:** Speculative gain taxed at full progressive **IRPP** (if total annual speculative gains **≥ €500**).<br>**Held `> 6 months`:** **0% — completely tax-free!** | **MAJOR 2027 CHANGE (Bill No. 8800, adopted 16 Dec 2026):** Holding period doubled from **6 months → 12 months** for movable assets (shares, securities, crypto, carried interest) **acquired on or after 1 January 2027**. Assets acquired **before 1 Jan 2027** retain the 6-month rule! |
| **Substantial shareholding (`> 10%` stake)** | Held `> 6 months` (`> 12 months` for post-2026 acquisitions) where taxpayer (+ spouse/minor children) held **> 10%** at any point in prior 5 years: taxed at **half the global rate** (max **21%** before solidarity surcharge = **22.89%** max) after **€50,000** 10-year allowance (**€100,000** Class 2) + inflation revaluation. | Applies on disposal, liquidation, or exit (certain deferrals available). |
| **Real estate (non-primary residence)** | **Permanent rule (Law of 4 Apr 2025, eff. 1 July 2025):**<br>• Sold **`≤ 5 years`**: Speculative gain taxed at **full global progressive rate** (up to 45.78%).<br>• Sold **`> 5 years`**: Disposal gain taxed at **half the global rate** (max **21%** before solidarity) with inflation revaluation + **€50,000** 10-year allowance (**€100,000** Class 2). | *(Temporary 2-year / quarter-rate housing boost ended 30 Jun 2025, or 30 Sep 2025 for registered *compromis*.)* **Primary residence:** **0% exempt**. |
| **DAC8 (Crypto Reporting)** | **Law of 27 March 2026** (transposing EU Directive 2023/2226), **effective 1 January 2026**. CASPs must register with **ACD** and automatically report user identity, fiat/crypto trades, transfers, and balances cross-border. | First reporting period covers calendar year **2026**, **due 30 June 2027**. |

### 3.6 Personal Wealth & Inheritance / Gift Taxes

- **Personal Net Wealth Tax:** **Abolished** (0%) since 2006.
- **Inheritance Tax (*Droits de succession* — AED):** Declaration due within **6 months** of death in Luxembourg. Taxed on worldwide movable assets + Luxembourg real estate of a resident decedent:

| Heir Relationship | Base Rate (Legal Share) | Extra-Legal Share / Surcharge Notes |
| --- | ---: | --- |
| **Direct line** (children, grandchildren, parents) | **0%** | Extra-legal share (above statutory portion): 2.5%–5% + progressive wealth surcharge |
| **Spouse / PACS partner** *(≥ 3 yrs registered)* | **0%** | Statutory share / with common descendants exempt |
| **Siblings** (brothers, sisters) | **6%** | Higher rate on extra-legal share + steep progressive surcharge (*suramende*) scaled per heir's share |
| **Uncles, aunts, nephews, nieces** | **9%** | Plus progressive surcharge |
| **Unrelated third parties** | **15%** | Plus progressive surcharge (can reach **48%** effective on large shares > €1.75M) |

### 3.7 Simplified Impatriate Regime (Effective 2025 / 2026 — Art. 115(13b) LIR)

Overhauled from **1 January 2025** (replacing the old itemized moving/schooling expense regime):

- **Tax exemption:** **50% exemption on gross annual cash remuneration** (excl. benefits in kind such as company cars/housing).
- **Remuneration cap:** Applies up to **`€400,000`** gross annual remuneration → **maximum tax-free exemption = `€200,000 / year`**. Excess above €400,000 is taxed at ordinary progressive rates.
- **Duration:** Year of arrival + **8 following tax years** (**9 tax years total**).
- **Eligibility:**
  1. Becomes Luxembourg **tax resident**, spending **≥ 75% of working time** in Luxembourg.
  2. Recruited from abroad or internationally seconded within a corporate group to a Luxembourg/EEA-branch employer (**no temp-agency / labour-leasing** arrangements).
  3. Fixed annual base salary **`≥ €75,000`** (before benefits in kind).
  4. **30% headcount cap:** Impatriates must be **≤ 30%** of staff (exempt for companies established **< 10 years**).
  5. **5-year non-residency test:** Must NOT have been a LU tax resident, lived in LU, or lived within a **150 km radius** of the Luxembourg border during the prior 5 years.
- **Social security:** Income-tax exemption **only** — CCSS contributions remain due on full remuneration (employee CCSS attributable to the exempt 50% is not tax-deductible).

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 Parameter Specification for `LuCountryFinanceHandler`

```typescript
export const LU_COUNTRY_FINANCE_PARAMS_2026 = {
  isoCode: 'LU',
  currency: 'EUR',
  taxYearIndividuals: 'CALENDAR', // Jan 1 - Dec 31
  taxYearEntities: 'FISCAL_YEAR', // Default calendar; broken FY permitted
  identifiers: {
    vat: {
      regex: /^LU\d{8}$/,
      checksum: 'MOD_89', // parseInt(d.slice(6,8)) === parseInt(d.slice(0,6)) % 89
      onlineCheck: 'VIES',
    },
    matriculeEntity: {
      regex: /^\d{11}$/,
      checksum: 'MOD_11_WEIGHTED', // weights [5,4,3,2,7,6,5,4,3,2]; r===1 invalid
    },
    matriculePerson: {
      regex: /^\d{13}$/,
      checksum: 'LUHN_11_THEN_VERHOEFF_12', // C1 = Luhn(d[0..10]), C2 = Verhoeff(d[0..11])
    },
    rcs: {
      regex: /^[ABEFGHJL]\d+$/,
      commercialRegex: /^B\d+$/,
    },
    iban: {
      regex: /^LU\d{2}\d{3}[A-Z0-9]{13}$/,
      length: 20,
    },
  },
  corporateTax: {
    2026: {
      ircLowerRate: 0.14,
      ircLowerCap: 175_000,
      ircSmoothingBase: 24_500,
      ircSmoothingRate: 0.30, // €175,001 - €200,000
      ircStandardRate: 0.16,
      ircStandardThreshold: 200_000,
      solidaritySurcharge: 0.07, // Fonds pour l'emploi on IRC -> 17.12% effective
      iccBaseRate: 0.03,
      iccAllowanceCorporate: 17_500,
      iccAllowanceIndividual: 40_000,
      iccDefaultMultiplierLuxCity: 2.25, // 6.75% -> 23.87% combined headline
      lossCarryforwardYears: 17, // Indefinite restored for FY 2027+ by Bill 8800
    },
    2027: { // Bill No. 8800 voted Dec 2026 (pending Mémorial publication)
      ircLowerRate: 0.13,
      ircLowerCap: 200_000,
      ircSmoothingBase: 26_000,
      ircSmoothingRate: 0.23, // €200,001 - €250,000
      ircStandardRate: 0.15,
      ircStandardThreshold: 250_000,
      solidaritySurcharge: 0.07, // -> 16.05% effective
      combinedLuxCityTop: 0.2280, // 22.80%
      lossCarryforwardYears: null, // Indefinite (post-1990 losses)
      greenDigitalTaxCreditMax: 0.21,
      irppClass1ZeroBand: 13_565,
      irppClass1TopThreshold: 240_803,
      irppClass2ZeroBand: 27_130,
      irppClass2TopThreshold: 481_606,
      ssmIncreasePct: 0.038, // Bill 8837, eff. 2027-01-01
    },
    nwt: {
      ordinaryRateBelow500M: 0.005, // 0.50%
      ordinaryRateAbove500M: 0.0005, // 0.05%
      ordinaryThreshold: 500_000_000,
      minimumBrackets: [
        { maxBalanceSheet: 350_000, tax: 535 },
        { maxBalanceSheet: 2_000_000, tax: 1_605 },
        { maxBalanceSheet: Infinity, tax: 4_815 },
      ],
      minimumOffsetByPriorIrcPlusSolidarity: true, // § 8(2) VStG
    },
    ipBoxExemption: 0.80,
    participationExemption: { minPct: 0.10, dividendCostMin: 1_200_000, gainCostMin: 6_000_000, holdingMonths: 12 },
    pillarTwo: { enabled: true, minEtr: 0.15, revenueThreshold: 750_000_000 },
    form500Deadline: 'NEXT_YEAR_DEC_31',
    annualAccountsMaxMonths: 7, // 6m AGM + 1m RCS/eCDF deposit
  },
  vat: {
    rates: { standard: 0.17, intermediate: 0.14, reduced: 0.08, superReduced: 0.03, zero: 0.00 },
    smeFranchise: { domesticThreshold: 50_000, toleranceMax: 55_000, euCrossBorderCap: 100_000 },
    filingBands: [
      { maxTurnover: 112_000, frequency: 'ANNUAL', annualDue: 'MAR_01' },
      { maxTurnover: 620_000, frequency: 'QUARTERLY_PLUS_ANNUAL', periodicDueDay: 15, annualDue: 'MAY_01' },
      { maxTurnover: Infinity, frequency: 'MONTHLY_PLUS_ANNUAL', periodicDueDay: 15, annualDue: 'MAY_01' },
    ],
    intrastat2026: { // strict half-open bands [min, max)
      arrivals: { exemptBelow: 250_000, simplifiedBelow: 375_000, detailedBelow: 4_000_000 },
      dispatches: { exemptBelow: 200_000, simplifiedBelow: 375_000, detailedBelow: 8_000_000 },
    },
    fxSource: 'ECB',
    currencyDisplayRule: 'VAT_TOTAL_MUST_BE_IN_EUR',
    b2gEInvoicing: { mandatorySince: '2023-03-18', channels: ['PEPPOL', 'MYGUICHET'] },
  },
  wht: {
    dividendsDomestic: 0.15, // 0% qualifying EU PSD / treaty
    interestDomestic: 0.00,
    royaltiesDomestic: 0.00,
    relibiResidentInterest: 0.20,
    directorsFees: 0.20,
  },
  pit2026: {
    bracketCount: 23,
    topRate: 0.42, // > €234,870 Class 1
    zeroBandClass1: 13_230,
    roundingFloor: 50, // Art. 119 LIR
    solidarityStandard: 0.07,
    solidarityHigh: 0.09,
    solidarityHighThresholdClass1: 150_000,
    solidarityHighThresholdClass2: 300_000,
    fraisObtentionFlat: 540,
    depensesSpecialesFlat: 480,
    cisMax: 600, // phase-out €40,000–€80,000 @ 0.015
    ciCo2Max: 216, // phase-out €40,000–€80,000 @ 0.0054
    cimMax: 3_504, // Class 1a; floor €750 > €105,000
    investmentIncomeAllowance: 1_500, // €3,000 Class 2
    dividendExemptionArt115_15a: 0.50,
    cryptoSpeculativeMonthsPre2027: 6,
    cryptoSpeculativeMonthsFrom2027: 12, // Bill 8800
    realEstateSpeculativeYears: 5,
    impatriateRegime: { exemptionRate: 0.50, capGross: 400_000, minBaseSalary: 75_000, years: 9, arrivalPlusFollowingYears: 8, radiusKm: 150, minWorkTimeShare: 0.75, maxStaffShare: 0.30 },
    form100Deadline: 'NEXT_YEAR_DEC_31',
    dac8FirstDue: '2027-06-30',
    singleTaxClassReform2028: { law: '2026-11-18 / Mémorial A No. 568', effective: '2028-01-01', tarifUZeroBand: 26_650, tarifTZeroBand: 26_460, optInCardDeadline: '2027-11-30' },
  },
  ccss2026: {
    indexPeriods: [
      { from: '2026-01-01', to: '2026-05-31', index: 968.04, ssmUnqualified: 2_703.74, cap5x: 13_518.68, depAbatement: 675.93 },
      { from: '2026-06-01', to: '2026-12-31', index: 992.24, ssmUnqualified: 2_771.33, cap5x: 13_856.63, depAbatement: 692.83 },
    ],
    employee: { pension: 0.085, healthCare: 0.028, healthCash: 0.0025, dependance: 0.014 },
    employer: { pension: 0.085, healthCare: 0.028, healthCash: 0.0025, mutualiteClasses: [0.0023, 0.0095, 0.0156, 0.0266], accidentBase: 0.0065, stmTypical: 0.0014 },
    selfEmployed: { pension: 0.17, healthCare: 0.056, healthCash: 0.005, accidentBase: 0.0065, stmTypical: 0.0014, dependance: 0.014 },
    decsalDeadline: 'MONTHLY_SECU_LINE',
    rtsPaymentDaysAfterPeriod: 10,
  },
  accounting: {
    standard: 'LUX_GAAP',
    chartOfAccounts: 'PCN_2020',
    retentionYears: 10,
    sizeThresholds2023_2775: { // No micro category in LU law (CNC Q&A 24/034; Bill 8286 not in force)
      small: { balanceSheet: 7_500_000, turnover: 15_000_000, employees: 50 },
      medium: { balanceSheet: 25_000_000, turnover: 50_000_000, employees: 250 },
    },
  },
};
```

### 4.2 Export Dialects: **FAIA XML v2.01** & **PCN 2020 CSV**

1. **FAIA XML (`SAF-T LU v2.01`)** — On-demand AED audit export (`urn:OECD:StandardAuditFile-Taxation/2.00` adapted XSD from `pfi.public.lu`):
   - **Encoding & Formatting:** UTF-8, ISO 8601 dates (`YYYY-MM-DD`), decimal point (`.`), 2-decimal EUR monetary values, **strictly balanced** debit/credit totals per journal entry and overall.
   - **Required XML sections:**
     - `<Header>`: `AuditFileVersion` (`2.01`), `AuditFileCountry` (`LU`), `AuditFileDateCreated`, `TaxEntity`, `Company` (11-digit Matricule, `LU` TVA ID, RCS `B...`), `SelectionCriteria` (audit start/end), `DefaultCurrencyCode` (`EUR`).
     - `<MasterFiles>`: `<GeneralLedgerAccounts>` (each ledger code mapped to **`PCN 2020` `StandardAccountID`**), `<Customers>` / `<Suppliers>` (with country ISO + VAT ID), `<TaxTable>` (LU TVA codes `17%`, `14%`, `8%`, `3%`, `0%`, `RC`, `EX`, `EU`).
     - `<GeneralLedgerEntries>`: Chronological `<Journal>` → `<Transaction>` → `<Line>` with `AccountID`, `DebitAmount`/`CreditAmount`, `TaxInformation`, `SourceDocumentID`, original currency + FX rate if non-EUR.
     - `<SourceDocuments>`: `<SalesInvoices>`, `<PurchaseInvoices>`, `<Payments>` cross-referencing invoice numbers and payment lines.
   - **Validation gate:** Block export if `<TotalDebit> !== <TotalCredit>`, any invoice lacks counterparty/TVA code, or PCN 2020 mapping is missing for an active GL account.

2. **PCN 2020 CSV Mapping & eCDF Export Dialect** (`lu-pcn-account-mapping-review.csv` compatible):
   - **Delimiter / Encoding:** Semicolon (`;`) or comma (`,`) UTF-8 with LF; decimals with `.` (no thousands separator) for machine exchange (eCDF trial-balance import requires strictly 4-digit PCN 2020 codes and opening/debit/credit/closing EUR balances).
   - **Core columns:** `account_code;pcn_2020_code;account_label;class;opening_debit;opening_credit;period_debit;period_credit;closing_debit;closing_credit;vat_code;counterparty_vat_id`.
   - **Mandatory check:** Every active account maps cleanly to PCN 2020 Classes 1–7 (`1xxx–5xxx` balance sheet, `6xxx–7xxx` P&L).

---

### 4.3 Complete 2026 Worked Demo Scenario

**Entity:** *Nessie Labs S.à r.l.* (registered in **Luxembourg City**, RCS `B289451`, Matricule `20262400124`, TVA `LU22046007` — note `220460 % 89 = 7 → 07`, matricule `73 mod 11 = 7 → 4`).
**Assumptions (FY 2026):**
- **Domestic revenue (subject to 17% TVA):** **`€400,000.00`** excl. TVA (`> €112k`, `≤ €620k` → **Quarterly TVA + Annual** eCDF regime).
- **Taxable purchases (subject to 17% TVA):** **`€60,000.00`** excl. TVA.
- **Other deductible operating expenses (no TVA):** **`€8,949.60`**.
- **Staff:** 1 full-time adult resident employee (Tax Class 1, no children), gross annual salary **`€72,000.00`** (`€6,000.00 / month`); employer Mutualité **Class 1 (`0.23%`)**, AAA base **`0.65% × 1.00`**, STM **`0.14%`**.
- **Taxable corporate profit check:** `€400,000.00 − €60,000.00 − €81,050.40 (payroll cost) − €8,949.60 =` **`€250,000.00`**.
- **Balance sheet total (opening / prior close):** **`€420,000.00`** (`∈ (€350k, €2M]` → Minimum NWT bracket **`€1,605.00`**); **Unitary value:** **`€300,000.00`**.

#### Step A — TVA (17% Standard Rate, Quarterly eCDF)

| Line | Amount (EUR) | Notes |
| --- | ---: | --- |
| Output TVA (`€400,000.00 × 17%`) | `68,000.00` | Billed in EUR |
| Less Input TVA (`€60,000.00 × 17%`) | `(10,200.00)` | Recoverable |
| **Net Annual TVA Payable to AED** | **`57,800.00`** | Filed quarterly (before 15 Apr/Jul/Oct/Jan) + annual reconciliation before **1 May 2027** |

#### Step B — CCSS Social Security (Gross €72,000.00 / yr = €6,000.00 / mo)

| Branch | Rate | Annual Amount (EUR) | Notes |
| --- | ---: | ---: | --- |
| **Employee** Pension | `8.50%` | `6,120.00` | Tax-deductible (2026 reform, up from 8.00%) |
| **Employee** Health (`2.80%` care + `0.25%` cash) | `3.05%` | `2,196.00` | Tax-deductible |
| *Subtotal: Employee Deductible CCSS* | *`11.55%`* | *`8,316.00`* | *Deducted before IRPP* |
| **Employee** Dépendance (Jan–May: 5 × (€6,000 − €675.93) × 1.40%) | `1.40%` | `372.68` | Index `968.04`, ¼ SSM = `€675.93` |
| **Employee** Dépendance (Jun–Dec: 7 × (€6,000 − €692.83) × 1.40%) | `1.40%` | `520.10` | Index `992.24`, ¼ SSM = `€692.83` |
| **Total Employee CCSS** | *`12.79% eff.`* | **`9,208.78`** | Dépendance (`€892.78`) is **not** tax-deductible |
| **Employer** Pension | `8.50%` | `6,120.00` | 2026 reform |
| **Employer** Health | `3.05%` | `2,196.00` | `2.80% + 0.25%` |
| **Employer** Mutualité (Class 1) | `0.23%` | `165.60` | Absenteeism cover |
| **Employer** Accident (AAA, factor 1.00) | `0.65%` | `468.00` | Base rate |
| **Employer** Occupational Health (STM) | `0.14%` | `100.80` | Service fee |
| **Total Employer CCSS** | **`12.57%`** | **`9,050.40`** | Deductible corporate expense |
| **Total Employer Payroll Cost** | — | **`81,050.40`** | `€72,000.00 + €9,050.40` |

#### Step C — Employee Personal Income Tax (IRPP / RTS, Class 1, 2026)

| Calculation Line | Amount (EUR) | Notes |
| --- | ---: | --- |
| Gross annual salary | `72,000.00` | `€6,000.00 / mo` |
| Less deductible CCSS (`8.50% + 3.05%`) | `(8,316.00)` | Excludes dépendance |
| Less *frais d'obtention* (flat) | `(540.00)` | Standard employee deduction |
| Less *dépenses spéciales* (flat) | `(480.00)` | Standard lump sum |
| Adjusted taxable income (raw) | `62,664.00` | — |
| **Rounded taxable income (Art. 119 LIR floor €50)** | **`62,650.00`** | Enters bracket 20 (`39%` above `€54,090`) |
| Base IRPP: `€8,859.60 + (€62,650 − €54,090) × 39%` | `12,198.00` | Exact Class 1 Art. 118 LIR |
| Employment Fund surcharge (`7% × €12,198.00`) | `853.86` | `≤ €150,000` threshold |
| *PIT before tax credits* | *`13,051.86`* | — |
| Less **CIS** (`€600 − (€72,000 − €40,000) × 0.015`) | `(120.00)` | Phase-out band `€40k–€80k` |
| Less **CI-CO2** (`€216 − (€72,000 − €40,000) × 0.0054`) | `(43.20)` | 2026 max `€216` |
| **Final Annual PIT (RTS withheld)** | **`12,888.66`** | Effective tax rate `17.90%` of gross |
| **Annual Net Take-Home Pay** (`€72,000 − €9,208.78 − €12,888.66`) | **`49,902.56`** | **`€4,158.55 / month`** (`30.69%` total deduction) |

#### Step D — Corporate Taxes (S.à r.l. in Luxembourg City, Profit = €250,000.00)

| Tax Component | Calculation | **2026 Amount (EUR)** | *2027 Comp. (Bill 8800)* |
| --- | --- | ---: | ---: |
| **IRC** (CIT) | `€250,000.00 × 16%` *(2027: `15%`)* | `40,000.00` | *`37,500.00`* |
| **Fonds pour l'emploi** | `7% × IRC` | `2,800.00` | *`2,625.00`* |
| *Subtotal: IRC + Solidarity* | *`17.12%` (2027: `16.05%`)* | *`42,800.00`* | *`40,125.00`* |
| **ICC** (Lux City, 225% multiplier) | `(€250,000.00 − €17,500.00) × 6.75%` | `15,693.75` | *`15,693.75`* |
| **Total Income Taxes (IRC + Sol + ICC)** | *Eff. rate `23.40%` (marginal `23.87%`)* | **`58,493.75`** | *`55,818.75` (saves `€2,675.00`)* |
| **NWT (IF) — Year 1** *(no prior-year IRC)* | `max(€300k × 0.5% = €1,500, €1,605 min)` | **`1,605.00`** | *`1,605.00`* |
| *(Alternative: Year 2+ with prior IRC ≥ €1,605)* | *`max(€1,500, max(0, €1,605 − €42,800))`* | *`1,500.00`* | *`1,500.00`* |
| **Total Corporate Taxes (Year 1 incl. Min NWT)** | `€58,493.75 + €1,605.00` | **`60,098.75`** | — |
| **Distributable After-Tax Profit (Year 1)** | `€250,000.00 − €60,098.75` | **`189,901.25`** | *(Year 2+: `€190,006.25`)* |

#### Step E — Dividend Distribution (€100,000.00 Gross to Resident Individual Shareholder)

Under **Art. 115(15a) LIR**, qualifying dividends from a fully taxable S.à r.l. benefit from a **50% exemption** plus the **€1,500** Class 1 investment income allowance:

| Line | Standalone Investor (no other income) | Founder-Employee (stacked on €72k salary) |
| --- | ---: | ---: |
| Gross dividend declared | `100,000.00` | `100,000.00` |
| Less **15% WHT** (*retenue d'impôt*, Form 900 within 8 days) | `(15,000.00)` | `(15,000.00)` |
| **Net cash paid to shareholder** | **`85,000.00`** | **`85,000.00`** |
| Exempt 50% (Art. 115(15a) LIR) | `(50,000.00)` | `(50,000.00)` |
| Less €1,500 Class 1 investment income allowance | `(1,500.00)` | `(1,500.00)` |
| **Taxable dividend added to IRPP base** | **`48,500.00`** | **`48,500.00`** |
| Resulting taxable income (rounded floor €50) | `48,000.00` *(less €480 DS)* | `111,150.00` *(€62,664 + €48,500 = €111,164 → floored)* |
| **Incremental IRPP + 7% Solidarity on dividend** | `7,116.89` | `20,239.05` |
| Less 15% WHT already withheld (credit) | `(15,000.00)` | `(15,000.00)` |
| **Final Settlement on Form 100** | **`€7,883.11 refund`** | **`€5,239.05 balance due`** |

---

## 5. Official Sources & Verification Date

**Verification Date:** **2026-12-20**

| Authority / Domain | Key Official Resource | URL |
| --- | --- | --- |
| **ACD** (Direct Taxes) | Main portal — IRC, ICC, IF/NWT, IRPP, *Barèmes*, Form 100/500, DAC8, Impatriate Regime | https://impotsdirects.public.lu/fr.html |
| **ACD** — Wage Tax Withholding | *Déclaration de la retenue d'impôt* (RTS deadlines) | https://impotsdirects.public.lu/fr/az/d/Declaration_de_la_retenue_dimpot.html |
| **ACD** — ICC | *Impôt commercial communal* allowances & municipal multipliers | https://impotsdirects.public.lu/fr/az/i/icc.html |
| **AED** (`pfi.public.lu`) | Coordinated **TVA Law 2026** (Art. 37, 63) | https://pfi.public.lu/dam-assets/pdf/legislation/tva/loi/loi-tva-2026-01-01.pdf#page=96 |
| **AED** — VAT Filing Frequency | *Déclarations TVA* & EU recapitulative statements | https://pfi.public.lu/fr/professionnel/tva/en-cours-activite-economique/declarations-tva.html |
| **AED** — SME Franchise (€50k) | EU SME VAT exemption FAQ (from 1 Jan 2025) | https://pfi.public.lu/dam-assets/pdf/tva/sme/faq-fr.pdf#page=7 |
| **AED** — FAIA Audit File | FAIA FAQ & SAF-T XML v2.01 technical specs | https://pfi.public.lu/dam-assets/backup/FAIA/FAIA/FAIA-FAQ.pdf#page=1 |
| **Guichet.lu** — Accounting | Business accounting rules & 10-year retention | https://guichet.public.lu/en/entreprises/gestion-juridique-comptabilite/gestion-financiere-comptabilite/enregistrement-comptable/obligations-comptables.html |
| **Guichet.lu** — TVA Filing & FAIA | eCDF filing, corrections & FAIA applicability | https://guichet.public.lu/en/entreprises/fiscalite/impots-benefices/tva/declarations/declaration-tva.html |
| **Guichet.lu** — B2G E-Invoicing | Public contract structured invoicing (Peppol / MyGuichet) | https://guichet.public.lu/en/entreprises/gestion-juridique-comptabilite/marche-public-concession/facturation/emission-facture-electronique-marche-public-contrat-concession.html |
| **Guichet.lu** — Tax Calendar | Statutory corporate, VAT & personal deadlines | https://guichet.public.lu/en/entreprises/fiscalite/notions-fiscales/principes-echeances/calendrier-fiscal.html |
| **Guichet.lu** — Form 100 | Personal income tax return filing | https://guichet.public.lu/en/citoyens/fiscalite/declaration-impot-decompte/declaration-fiscale/remplir-declaration-impot.html |
| **CCSS** | Social parameters (*paramètres sociaux* — 2026 pension 8.5%/8.5%, index 992.24) | https://ccss.public.lu/fr/parametres-sociaux.html |
| **CCSS** — Hiring & DECSAL | Private-sector hiring, exits & SECUline wage exchange | https://ccss.public.lu/fr/seculine/paiement-salaires-maladie/decsal.html |
| **ITM** | Social Minimum Wage (SSM) indexed tables | https://itm.public.lu/en/questions-reponses/droit-travail/remuneration/a/a3.html |
| **LBR / RCS** | Trade & Companies Register & annual account filing | https://www.lbr.lu |
| **Legilux** | Official Gazette (*Mémorial A*) — Bill 8676 (24 Nov 2026), DAC8 Law (27 Mar 2026), Bill 8800 (adopted 16 Dec 2026), GDR 25 Oct 2024 (EU 2023/2775) | https://legilux.public.lu |
| **STATEC** | Intrastat 2026 thresholds & IDEP.WEB | https://statistiques.public.lu |
| **Government Portal** | Pension reform, Bill 8676, Bill 8800 & *Bëllegen Akt* announcements | https://gouvernement.lu |

---

## Independent Grok 4.7 Review Verification (2026-12-20)

All independent review corrections and additions applied and Python-verified:
- **Accounting size classes:** Removed micro-undertaking category (CNC Q&A 24/034; Bill 8286 not in force for 2026); only small (`€7.5M / €15M / 50`) and medium (`€25M / €50M / 250`).
- **Intrastat & identifiers:** Strict half-open bands (`< €250k / < €200k` exempt; `< €375k` simplified; `< €4M / < €8M` detailed; `≥ €4M / ≥ €8M` extended detailed). Fixed demo matricule Mod-11 check digit: `20262400124` (`73 mod 11 = 7 → 4`).
- **Tarif U (Law of 18 Nov 2026, *Mémorial A* No. 568):** Zero band **€26,650** (vs *Tarif T* €26,460) + all 10 brackets documented; 5-year *Tarif T* window for widowed/divorced.
- **CCSS, real estate & demo arithmetic:** Jan–May 2026 5× ceiling **`€13,518.68`** (`round(279.30 × 9.6804 × 5)`) and ¼ abatement **`€675.93`** (dépendance unchanged at `€372.68`); 5-year property holding test effective **1 July 2025** (Law of 4 Apr 2025; 2-yr window ended 30 Jun / 30 Sep 2025); dividend addition displayed as `€62,664 + €48,500 = €111,164`, floored under Art. 119 to **`€111,150`** (tax unchanged).
- **Impatriate & 2027 additions:** `years: 9` (`arrivalPlusFollowingYears: 8`) + resident, ≥75% work time, €75k fixed before benefits, ≤30% staff (exempt <10 yrs), no temp-agency/leasing. Added Bill 8800 2027 IRPP bands (`€13,565 / €240,803` Class 1; `€27,130 / €481,606` Class 2 — pending *Mémorial* publication), 2027 IRC smoothing (`€26,000 + 23%`), DAC8 due **30 June 2027**, SSM +3.8% (Bill 8837), hiring credit to 31 Dec 2029, temp-worker flat tax 6.5%/8% up to €21/h, and Art. 130(5) €75k inherited-home allowance.
