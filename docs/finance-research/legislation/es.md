# Spain (ES) — 2026 Commercial & Personal Financial and Tax Legislation Dossier

> **Research & Verification Date:** 20 December 2026  
> **Scope:** Common-territory Spanish legislation (Peninsula & Balearic Islands) for fiscal year 2026, plus enacted 2027–2029 transitions and explicit flags for Basque/Navarre foral regimes, Canary Islands (IGIC), and Ceuta/Melilla (IPSI).  
> **Cross-check Baseline:** Built upon and cross-checked against [finance-accounting-es/SKILL.md](../../platform-skills/finance-accounting-es/SKILL.md) and [finance-accounting-es/employment.md](../../platform-skills/finance-accounting-es/employment.md) (reviewed 7 December 2026).

> [!IMPORTANT]
> **Critical Late-2026 Legislative Updates Since the 7 December 2026 Skill Review:**
> 1. **Veri\*Factu / RRSIF Deferred & Unified to 6 October 2028:** **Real Decreto-ley 43/2026** (24 November 2026, published in BOE no. 283 on 25 November 2026, [`BOE-A-2026-24701`](https://www.boe.es/boe/dias/2026/11/25/pdfs/BOE-A-2026-24701.pdf), effective 26 November 2026) replaced the earlier RDL 15/2025 deadlines (`1 Jan 2027` corporate / `1 Jul 2027` other) with a single deadline of **6 October 2028** aligned with Ley Crea y Crece B2B e-invoicing. *Caveat:* Because RDL 43/2026 was promulgated while the Cortes were dissolved (RD 806/2026), it is provisionally in force pending parliamentary *convalidación* by the *Diputación Permanente del Congreso de los Diputados* within the 30-day constitutional window (late December 2026). Update `finance-accounting-es/SKILL.md` once convalidación status is published in the BOE.
> 2. **IRPF Residential Rental Reductions Overhauled (Contracts ≥ 1 Dec 2026):** **Real Decreto-ley 29/2026** (6 October 2026, published 7 October 2026, validated by Congress) replaced the fixed 50%/60%/70%/90% Ley 12/2023 bands for *new* contracts signed from **1 December 2026** with a variable **15%–100%** scale tied to official reference indices and rent changes.
> 3. **2026 Autónomo Simplified-Direct Expense Allowance:** RDL 43/2026 exceptionally raised `gastos de difícil justificación` for 2026 from **5% (cap €2,000)** to **10% (cap €3,000)** (also pending *convalidación*).
> 4. **Audit Threshold Transposition Lapsed:** Draft bill `121/000075` (transposing EU Delegated Directive 2023/2775) lapsed upon dissolution of the Cortes (RD 806/2026), so statutory audit thresholds remain **€2.85M assets / €5.70M turnover / 50 employees**.

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Attribute | Value / Rule |
| --- | --- |
| **ISO 3166-1 alpha-2 / alpha-3 / numeric** | `ES` / `ESP` / `724` |
| **Currency** | `EUR` (€), 2 decimal places |
| **Standard Fiscal / Tax Year** | Calendar year (`1 Jan – 31 Dec`). Corporations may elect a non-calendar 12-month accounting period (Art. 27 LIS); IS Modelo 200 due 6 months + 25 days after year-end. |
| **National Tax Authority (Common Territory)** | **AEAT** — Agencia Estatal de Administración Tributaria (`sede.agenciatributaria.gob.es`) |
| **Foral Tax Administrations (Direct + Indirect)** | **Basque Country (País Vasco):** Haciendas Forales of **Álava/Araba**, **Bizkaia** (Batuz + TicketBAI + LROE), and **Gipuzkoa** (TicketBAI); **Navarre (Navarra):** Hacienda Foral de Navarra (Concerted/Economic Agreement regimes — Ley 12/2002 Concierto Económico). Employment withholding nexus is governed by Art. 7 of the Economic Agreement. |
| **Social Security Authority** | **TGSS** — Tesorería General de la Seguridad Social (`seg-social.es`), managed electronically via **Sistema RED** / **SILTRA** (CRETA direct settlement). |
| **Commercial Register** | **Registro Mercantil** (provincial registries under DGSJFP; central registry `rmc.es`). |
| **Primary Tax & Legal Identifiers** | **DNI** (Spanish individuals), **NIE** (foreign individuals), **CIF / NIF** (legal entities & special cases), **NIF-IVA** (EU VIES intra-Community VAT ID), **CCC** (*Código de Cuenta de Cotización*, employer TGSS ID), **NAF** (*Número de Afiliación*, worker SS ID). |

### Statutory Identifier Regexes & Check-Digit Rules (RD 1065/2007 & Orden EHA/451/2008)

| Identifier | Regex | Check-Digit / Validation Algorithm |
| --- | --- | --- |
| **DNI** (Spanish citizen) | `^[0-9]{8}[TRWAGMYFPDXBNJZSQVHLCKE]$` | `int(digits) % 23` indexed into `"TRWAGMYFPDXBNJZSQVHLCKE"` |
| **NIE** (Foreign resident) | `^[XYZ][0-9]{7}[TRWAGMYFPDXBNJZSQVHLCKE]$` | Map `X→0, Y→1, Z→2`, concatenate 7 digits, `% 23` into same table |
| **Special personal NIF** (`K`, `L`, `M`) | `^[KLM][0-9]{7}[0-9A-J]$` | Sum of digit-sums of `2 × odd-position digits` (positions 1, 3, 5, 7 — e.g. `2 × 7 = 14 → 1 + 4 = 5`) + even-position digits (positions 2, 4, 6) → `control = (10 - (sum % 10)) % 10` |
| **Entity NIF / CIF** | `^[ABCDEFGHJNPQRSUVW][0-9]{7}[0-9A-J]$` | Same mod-10 formula: **double the odd positions (1, 3, 5, 7) and sum their digits**, add even positions (2, 4, 6), then `control = (10 - (sum % 10)) % 10`; control character mapped via `"JABCDEFGHI"[control]`:<br>• **Letter mandatory:** `K`, `P`, `Q`, `S`, `W`, `N` (plus `R`, `M`)<br>• **Digit mandatory:** `A` (S.A.), `B` (S.L.), `E`, `H`<br>• **Digit or letter:** `C`, `D`, `F`, `G`, `J`, `U`, `V` |
| **Combined domestic NIF** | `^([0-9]{8}[TRWAGMYFPDXBNJZSQVHLCKE]\|[XYZ][0-9]{7}[TRWAGMYFPDXBNJZSQVHLCKE]\|[ABCDEFGHJKLMNPQRSUVW][0-9]{7}[0-9A-J])$` | Dispatch by leading character class |
| **EU VAT ID (`NIF-IVA`)** | `^ES[A-Z0-9][0-9]{7}[A-Z0-9]$` | Strip `ES` prefix and validate remainder as a valid domestic NIF; verify VIES registration (`ROI`) for intra-EU B2B supplies |

### Territorial VAT Exclusions & Indirect Tax Routing

| Territory | Indirect Tax | Authority | Notes |
| --- | --- | --- | --- |
| **Peninsula & Balearic Islands** | **IVA** (Ley 37/1992, Arts. 2–3) | AEAT (or Basque/Navarre Foral Treasuries) | Standard EU VAT territory |
| **Canary Islands** | **IGIC** (*Impuesto General Indirecto Canario*) | Agencia Tributaria Canaria (ATC) | Outside EU VAT territory; **7%** general rate (plus 0%, 3%, 9.5%/9%, 12%/15%, 20% special rates). Route separately from IVA/303. |
| **Ceuta & Melilla** | **IPSI** (*Impuesto sobre la Producción, los Servicios y la Importación*) | Autonomous City Tax Offices | Outside EU VAT & customs union; rates typically **0.5%–10%**. Route separately from IVA/303. |

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporate Income Tax (*Impuesto sobre Sociedades* — IS)

Governed by **Ley 27/2014 (LIS)** as amended by **Ley 7/2024** (20 Dec 2024), which introduced multi-year progressive rate reductions for micro-enterprises and SMEs (*Entidades de Reducida Dimensión*, ERD) from FY 2025 through FY 2029 (DT 44ª LIS; patrimonial/holding companies excluded).

#### 2026–2029 Statutory IS Rate Schedule

| Taxpayer Category | Prior-Year Turnover (`INCN`) | **2025** | **2026 (Current)** | 2027 | 2028 | 2029+ |
| --- | --- | --- | --- | --- | --- | --- |
| **Micro-enterprise** (first €50,000 taxable base) | `< €1,000,000` | 21% | **19%** | 17% | 17% | 17% |
| **Micro-enterprise** (excess > €50,000 taxable base) | `< €1,000,000` | 22% | **21%** | 20% | 20% | 20% |
| **SME / ERD** (non-patrimonial) | `€1,000,000 – €9,999,999` | 24% | **23%** | 22% | 21% | 20% |
| **General rate** (large companies, patrimonial entities) | `≥ €10,000,000` | 25% | **25%** | 25% | 25% | 25% |
| **Newly created entities / Startups** (1st profitable yr + next yr) | Qualifying (Art. 29.1 LIS / Ley 28/2022) | 15% | **15%** | 15% | 15% | 15% |
| **Credit institutions & hydrocarbon companies** | All | 30% | **30%** | 30% | 30% | 30% |

#### Minimum Tax & Pillar Two (Ley 7/2024)
- **Domestic Minimum Tax (Art. 30 bis LIS):** **15%** minimum effective quota on taxable base for taxpayers with prior-year turnover `≥ €20M` or consolidated tax groups (10% for newly created entities; 18% for banks/hydrocarbons).
- **OECD Pillar Two Global Minimum Tax (Ley 7/2024, transposing EU Directive 2022/2523):** Effective for MNE/large domestic groups with consolidated turnover **`≥ €750M`** in at least 2 of the previous 4 fiscal years. Implements QDMTT (*Impuesto Complementario Nacional*), IIR (*Primario*), and UTPR (*Secundario*) enforcing a **15% effective tax rate** per jurisdiction.

#### Key Exemptions, Reserves & Credits
- **Participation Exemption (Art. 21 LIS):** **95%** exemption on qualifying dividends and capital gains from `≥ 5%` shareholdings held continuously for `≥ 1 year` (the non-exempt **5%** represents deemed non-deductible management expenses; effective tax = `1.25%` at 25% general rate).
- **Capitalisation Reserve (*Reserva de Capitalización*, Art. 25 LIS — expanded by Ley 7/2024):**
  - Base reduction: **20%** of net equity increase (*incremento de fondos propios* excluding current-year profit).
  - Enhanced rates for average headcount growth: **23%** (`[2%, 5%)`), **26.5%** (`[5%, 10%]`), **30%** (`> 10%`).
  - Cap: **20%** of positive taxable base (**25%** for micro-enterprises `< €1M`). Unused excess carries forward **2 tax periods**.
  - Conditions: Maintain equity increase and book a separate **unavailable reserve (*reserva indisponible*)** for **3 years**.
- **R&D+i Credits (Art. 35 LIS):**
  - **R&D (*I+D*):** **25%** of qualifying spend (**42%** on excess over preceding 2-year average); extra **17%** on exclusive R&D personnel costs; **8%** on qualifying R&D tangible assets/intangibles (excl. land/buildings).
  - **Technological Innovation (*IT*):** **12%** of qualifying costs.
  - **Cash-back / Monetisation (Art. 39.2 LIS):** Qualifying unused credits can be monetised at a **20% discount** (80% cash payout), subject to caps, employment maintenance, and official certification.
- **Tax Loss Carryforwards (BINs, Art. 26 LIS):** Indefinite carryforward; offset capped at **70%** of positive base (min €1M deductible; stricter 50%/25% caps for turnover €20M–€60M / ≥€60M). Retain supporting records for **10 years**.

#### IS Filing Forms & Deadlines
- **Modelo 200 (Annual IS Return):** Due within **25 calendar days after the 6 months following fiscal year-end** → **1–25 July** for calendar-year entities (direct debit cutoff typically 20 July).
- **Modelo 202 (Instalment Payments — *Pagos Fraccionados*):** Filed **1–20 April, 1–20 October, and 1–20 December** (direct debit typically 15th).
  - General method (Art. 40.2 LIS): **18%** of last assessed annual quota (*cuota íntegra*).
  - Actual-base method (Art. 40.3 LIS, mandatory for `INCN > €6M`): **`5/7 × applicable IS rate` = `17.857%`** for a 25% company (`16.429%` for 23% SME rate). For companies with `INCN ≥ €10M`, a minimum instalment of **23% of positive accounting result** applies (25% for banks/hydrocarbons).

---

### 2.2 Value Added Tax (*Impuesto sobre el Valor Añadido* — IVA)

Governed by **Ley 37/1992 (LIVA)**. Common territory covers Peninsula & Balearic Islands only.

| Rate Tier | Rate | Key Supplies (2026) |
| --- | --- | --- |
| **Standard (*General*)** | **21%** | Most goods & services, SaaS/software, consulting, electronics, vehicles, alcohol, tobacco, sweetened drinks, ordinary electricity (subject to any statutory energy-price triggers). |
| **Reduced (*Reducido*)** | **10%** | Hospitality/restaurants/hotels, passenger transport, water supply, standard housing purchases (new builds), non-basic food (meat, fish, pasta, seed oils, canned goods). |
| **Super-Reduced (*Superreducido*)** | **4%** | Basic foods (bread, flour, milk, cheese, eggs, fruit, vegetables, legumes, tubers, cereals), **olive oil (permanently 4%)**, books/newspapers/e-books, human-use medicines, wheelchairs/prosthetics, protected housing (VPO). |
| **Exempt / Zero-rated** | **0%** | Exports, intra-EU supplies (Art. 25), international transport, education, healthcare, financial/insurance services (exempt without credit). |
| **Canary Islands — IGIC** | **7%** | General rate (separate regime; 0% / 3% / 9.5% / 12% / 15% / 20% special tiers). |

- **Registration Threshold:** **No general VAT registration threshold** for established Spanish businesses — registration (Modelo 036/037) is mandatory from the first euro of economic activity. For **EU cross-border B2C distance sales**, the EU-wide **€10,000** OSS threshold applies.
- **Voluntary Annual VAT Regime (RDL 43/2026):** Provisionally introduced from **2027** for **natural persons and *entidades en atribución de rentas* only** with turnover up to **€85,000** (subject to *convalidación* confirmation).
- **FX Conversion Rule:** Non-EUR invoices use the **ECB reference exchange rate** (or official Bank of Spain published rate) as of the **tax point (*devengo*)** date (Art. 79.11 LIVA).

#### IVA Returns, Deadlines & Real-Time Reporting

| Form / System | Purpose | Frequency & Deadline |
| --- | --- | --- |
| **Modelo 303** (Quarterly) | Standard periodic IVA return | **1–20 Apr** (Q1), **1–20 Jul** (Q2), **1–20 Oct** (Q3), **1–30 Jan** (Q4). Direct debit cutoff: 15th (Q1–Q3) / 25–26 Jan (Q4). Corrections use a **rectifying Modelo 303** referencing the prior receipt (from Q3 2024 / Sep 2024). |
| **Modelo 303** (Monthly) | Mandatory for `INCN > €6,010,121.04` (*Grandes Empresas*), REDEME monthly refund register, VAT groups | **Day 30** of the following month (last day of **February** for January). |
| **Modelo 390** | Annual IVA summary return | **1–30 January** of the following year (exempt for SII filers, who report extra annual fields in their final 303). |
| **Modelo 349** | Intra-EU recapitulative statement (EC Sales/Acquisitions List) | **Monthly** (by 20th; Q4/Dec by 30 Jan) if intra-EU supplies exceed **€50,000** in current or prior 4 quarters; otherwise **quarterly**. |
| **Modelo 347** | Annual third-party transactions `> €3,005.06`/yr (cash/invoice total) | **1–28 February** (next business day if weekend; **2026 tax year deadline: 1 March 2027**, since 28 Feb 2027 is a Sunday). Exempt for SII filers. |
| **SII** (*Suministro Inmediato de Información*) | Real-time XML VAT ledger submission to AEAT | Mandatory for Grandes Empresas (`> €6,010,121.04`), REDEME, VAT groups (or voluntary). **4 calendar days excluding Saturdays, Sundays & national holidays** (8 days for third-party/self-billing) from invoice issue (issued) or accounting registration (received); hard cap **before the 16th of the following month** for **both** issued and received invoices. |

---

### 2.3 Withholding Taxes (*Retenciones*)

| Income Type | Domestic Rate & Form | Non-Resident EU/EEA (IRNR) | Non-Resident Non-EU (IRNR) | Treaty / EU Directive Relief |
| --- | --- | --- | --- | --- |
| **Dividends** | **19%** — Modelo 123 (quarterly) / 193 (annual) | **19%** (Modelo 216 / 296) | **19%** (general IRNR rate on capital income) | **0%** under **EU Parent-Subsidiary Directive** (`≥ 5%` holding, `≥ 1 yr`, anti-abuse met) |
| **Interest** | **19%** — Modelo 123 / 193 | **0%** (domestic exemption for EU residents) | **19%** (unless DTT lower) | **0%** under **EU Interest & Royalties Directive** |
| **Royalties** | **19%** resident *capital mobiliario* (**Modelo 123 / 193**) or **15%** professional/authors (**Modelo 111 / 190**) | **19%** | **24%** | **0%** under **EU Interest & Royalties Directive** (`≥ 25%` assoc., `≥ 1 yr`) |
| **Directors' Fees (*Administradores*)** | **35%** general, or **19%** if prior-year entity `INCN < €100,000` — **Modelo 111 / 190 clave E** | **19%** (if ES-source) | **24%** | Subject to DTT rules |
| **Commercial Rent (Urban Real Estate)** | **19%** — **Modelo 115** (quarterly) / **180** (annual) | **19%** | **24%** | DTT / non-resident real estate rules (Modelo 210) |
| **Professional / Autónomo Fees** | **15%** general / **7%** new autónomo (first 3 tax yrs) — **Modelo 111** / **190** | **19%** (if ES-source) | **24%** | Subject to PE / DTT rules |
| **Employment Wages** | Progressive table (**AEAT 2026 algorithm**) — **Modelo 111** / **190** | **24%** (Beckham or IRNR) | **24%** | DTT 183-day rule |

> Quarterly Modelo 111, 115, and 123 deadlines follow the standard schedule: **1–20 Apr, Jul, Oct, Jan** (large companies **`> €6,010,121.04`**: monthly). Annual summaries **190, 180, 193** due **1–30/31 January**.

---

### 2.4 Local, Business & Transaction Taxes

| Tax | Rate / Threshold | Notes |
| --- | --- | --- |
| **IAE** (*Impuesto sobre Actividades Económicas*) | **Natural persons exempt regardless of turnover**; entities exempt if `INCN < €1,000,000` (and first 2 years for all new businesses) | Municipal business activity tax; annual fee varies by epigraph, area, and municipality when legal entity `INCN ≥ €1M`. |
| **IBI** (*Impuesto sobre Bienes Inmuebles*) | Municipal rate **0.4%–1.1%** (urban) / **0.3%–0.9%** (rural) of *valor catastral* | Annual property ownership tax paid by legal owner as of 1 Jan. |
| **ITP** (*Transmisiones Patrimoniales Onerosas*) | Regional transfer tax on second-hand property: **6%–11%** (**Madrid 2026:** **6%** general; 10% rebate = **5.4%** primary home ≤ €250k; **4%** large families) | Paid by buyer within 30 business days. Not applicable where IVA applies (new builds). |
| **AJD** (*Actos Jurídicos Documentados*) | Regional stamp duty on notarial deeds (e.g. new-build purchases): **0.5%–1.5%** (**Madrid 2026:** **0.75%** general; 0.4% ≤ €120k / 0.5% ≤ €180k reduced bands) | Mortgage deed AJD is borne by the **lender (bank)** since RDL 17/2018. |
| **Spanish DST (*IDSD / Tasa Google*)** | **3%** (Ley 4/2020) | Applies to groups with worldwide revenue `> €750M` **and** Spanish digital services revenue `> €3M` (online advertising, digital intermediation, user data sales). |
| **Spanish FTT (*ITF / Tasa Tobin*)** | **0.2%** (Ley 5/2020) | Applies to secondary-market acquisitions of shares in Spanish listed companies with market cap `> €1,000M` (collected/remitted monthly by broker/intermediary). |

---

### 2.5 Statutory Accounting, Financial Reporting & Audit

- **Accounting Standards:** **PGC** (*Plan General de Contabilidad*, RD 1514/2007) and **PGC Pymes** (RD 1515/2007, for companies meeting 2 of 3 limits for 2 consecutive years: assets `≤ €4M`, turnover `≤ €8M`, employees `≤ 50`).
- **Mandatory Statutory Books:** *Libro Diario*, *Libro de Inventarios y Cuentas Anuales*, *Libro de Actas*, *Libro Registro de Socios/Acciones*. Electronic legalisation at **Registro Mercantil** due within **4 months** of fiscal year-end (**30 April** for calendar year).
- **Annual Accounts Deposit (*Depósito de Cuentas Anuales*):** AGM must approve accounts within **6 months** of FY-end (**30 June**). Deposit with Registro Mercantil (XBRL / D2 format) due within **1 month of AGM approval** (**30 July** max for calendar year).
- **Mandatory Statutory Audit Thresholds (Art. 263 LSC):** Required if exceeding **2 of 3 limits** for **2 consecutive fiscal years**:
  - Total assets: **`> €2,850,000`**
  - Net turnover (`INCN`): **`> €5,700,000`**
  - Average headcount: **`> 50` employees**  
  *(EU Delegated Directive 2023/2775 proposed ~25% higher limits — €3.565M / €7.125M / 50 — but Spain's transposing bill `121/000075` lapsed upon dissolution of the Cortes via RD 806/2026; traditional limits remain in force.)*
- **Record Retention Periods:**
  - **4 years:** Tax statute of limitations (**LGT Art. 66**), plus daily working-time records (Workers' Statute Art. 34.9).
  - **6 years:** Commercial Code (**Arts. 25–30**) from the last book entry (books, invoices, correspondence, supporting vouchers).
  - **10 years:** IS tax loss carryforward (BIN) evidence (Art. 26.5 LIS) & AML/KYC records (**Ley 10/2010**).

---

### 2.6 E-Invoicing, CTC & Fiscalization Roadmap

| Regime | Legal Basis | Technical Format / Rules | Mandatory Dates (as of Dec 2026) |
| --- | --- | --- | --- |
| **Veri\*Factu / RRSIF** (Anti-fraud invoicing software) | **RD 1007/2023**, **Orden HAC/1177/2024**, modified by RDL 15/2025 → **RDL 43/2026** (`BOE-A-2026-24701`) | Tamper-proof chained **SHA-256 hash** records, **event logs**, **QR code** on invoices, optional real-time AEAT submission (`Veri*Factu` mode) vs local signed storage (`No Veri*Factu`). | **6 October 2028** — unified for **both** corporate taxpayers (IS) and autónomos/IRPF (*replacing* prior `1 Jan 2027` / `1 Jul 2027` dates). *(Subject to RDL 43/2026 parliamentary convalidación; software-vendor certification rules run separately.)* |
| **Ley Crea y Crece (B2B E-Invoicing)** | **Ley 18/2022**, **RD 238/2026** (25 Mar 2026), **Orden HAC/1028/2026** (2 Oct 2026, effective **6 Oct 2026**) | Structured e-invoice (**UBL / CII / Facturae** aligned to EN 16931); plain PDFs excluded. Hybrid model: interconnected private platforms + free **AEAT public solution**. Mandatory **invoice-status & payment-date reporting** to combat late payment. | • **6 Oct 2027** (+12 mo): turnover **`> €8M`**<br>• **6 Oct 2028** (+24 mo): turnover **`≤ €8M`**<br>• **6 Oct 2029** (+36 mo): payment-status nuances for individuals/entities in *atribución de rentas* |
| **FACe (B2G E-Invoicing)** | **Ley 25/2013** | **Facturae 3.2.2 XML** with XAdES digital signature; submitted via `face.gob.es` using **DIR3** codes (`OC`, `OG`, `UT`). | **In force** (mandatory for B2G invoices `> €5,000`, often lower by agency). |
| **TicketBAI & Batuz** (Basque Country) | Provincial Foral Laws (Álava, Bizkaia, Gipuzkoa) | Chained XML signed fiscal ticket + QR code; **Bizkaia Batuz** additionally integrates **LROE** electronic accounting ledger. Retain province, obligation date, and submission receipt. | **In force** (Bizkaia phased rollout completed 2024–2026). |
| **SII** (Real-Time VAT Books) | **RD 596/2016** | **AEAT SII XML** (SOAP web services); **4 calendar days excluding Saturdays, Sundays & national holidays** (8 days third-party/self-billing); hard cap **before the 16th of the following month** for both issued and received invoices. | **In force** (exempts taxpayer from Veri\*Factu for SII-reported invoices, Modelo 390, and Modelo 347). |

---

## 3. Personal Taxes (Individuals, Autónomos, Directors, Investors, Expats)

### 3.1 Tax Residency Rules (Art. 9 LIRPF)

An individual is tax resident in Spain for the full calendar year if **any** of the following applies:
1. **Physical presence:** More than **183 days** in Spanish territory during the calendar year (sporadic absences count unless tax residency elsewhere is certified).
2. **Centre of economic interests:** Principal base or centre of economic activities or interests is located directly or indirectly in Spain.
3. **Presumption (family centre):** Spouse (not legally separated) and dependent minor children habitually reside in Spain (rebuttable).

Tax residents are taxed on **worldwide income**. Non-residents (IRNR) are taxed on **Spanish-source income only**.

---

### 3.2 Personal Income Tax (*IRPF*) — 2026

#### General Base (*Base Imponible General*) — Employment, Autónomo & Rental Income

Total IRPF = **State Scale (50%) + Regional Scale (50%, varies by Comunidad Autónoma)**.

**2026 State Scale (Common Territory):**

| Taxable Base Band (EUR) | State Rate |
| --- | --- |
| `€0 – €12,450` | **9.50%** |
| `€12,450 – €20,200` | **12.00%** |
| `€20,200 – €35,200` | **15.00%** |
| `€35,200 – €60,000` | **18.50%** |
| `€60,000 – €300,000` | **22.50%** |
| `> €300,000` | **24.50%** |

**2026 Regional Examples — Combined Marginal Ranges:**
- **Comunidad de Madrid (lowest top rate — 45.0%):**
  - `€0 – €13,362.22`: **8.50%** | `€13,362.22 – €19,004.63`: **10.70%** | `€19,004.63 – €35,425.68`: **12.80%** | `€35,425.68 – €57,320.40`: **17.40%** | `> €57,320.40`: **20.50%**.
  - Combined Madrid range: **18.0% – 45.0%**.
  - Madrid regional *mínimo personal*: **€5,956.65** (deflated vs state €5,550).
- **Catalonia (Cataluña):** Combined top rate **50.0%** (`24.5% + 25.5%` over €300k).
- **Valencian Community (Comunitat Valenciana):** Highest top rate in common territory — **~53.85%** (`24.5% + 29.35%`).

#### Savings Base (*Base Imponible del Ahorro*) — 2026 (Uniform Nationwide Common Territory)

Dividends, interest, and capital gains (no separate regional override in common territory). Top bracket raised to **30%** from FY 2025 onward (Ley 7/2024):

| Savings Taxable Base Band (EUR) | **2026 Rate** |
| --- | --- |
| `€0 – €6,000` | **19%** |
| `€6,000 – €50,000` | **21%** |
| `€50,000 – €200,000` | **23%** |
| `€200,000 – €300,000` | **27%** |
| **`> €300,000`** | **30%** |

#### Personal Allowances (*Mínimo Personal*) & Key Deductions
- **State *Mínimo del Contribuyente*:** **€5,550** (`< 65` yrs); **€6,700** (`≥ 65` yrs, `+€1,150`); **€8,100** (`≥ 75` yrs, `+€1,400`).
- **General employment deductible expense (Art. 19.2.f LIRPF):** **€2,000**/yr (plus employee Seguridad Social contributions).
- **Filing Forms & Deadlines:**
  - **Modelo 100 (Annual Renta):** **Renta 2025 campaign (filed in 2026):** **8 April – 30 June 2026** (direct debit cutoff for payable returns: **25 June 2026**). Same April–June cadence for Renta 2026 (filed 2027).
  - **Modelo 111 / 190:** Quarterly (20 Apr/Jul/Oct, 20 Jan) or monthly payroll/professional withholdings + annual summary (31 Jan).

---

### 3.3 Self-Employed (*Autónomos*)

- **Income Determination Methods:**
  - ***Estimación Directa Simplificada*** (default if turnover `≤ €600,000`): Revenue minus deductible expenses minus flat allowance for hard-to-document expenses (*gastos de difícil justificación*) — historically **5% (cap €2,000)**; **exceptionally raised for 2026 to 10% (cap €3,000)** by RDL 43/2026 (pending *convalidación*).
  - ***Estimación Directa Normal***: Mandatory above €600,000 turnover (full Commercial Code accounting).
  - ***Estimación Objetiva (Módulos)***: Lump-sum presumptive regime for qualifying small trades/hospitality (extended by RDL 43/2026; **2027 limits: €250,000 overall turnover / €125,000 invoicing to businesses or professionals**). Note also **Ceuta 15% *Estimación Directa Simplificada* (EDS)** allowance/extension measure under RDL 43/2026.
- **IRPF Withholding on Invoices Issued to Spanish Businesses:** **15%** standard (**7%** reduced rate during registration year + next 2 years for new autónomos).
- **Modelo 130 (Quarterly IRPF Prepayment):** **20%** in **2026 → 19% in 2027** (for **`< €250,000` INCN**, per RDL 43/2026) of cumulative YTD net income minus prior Modelo 130 payments and IRPF withholdings suffered. Due **1–20 Apr, Jul, Oct, 1–30 Jan**. *Exempt* if `≥ 70%` of prior-year income was subject to Spanish withholding.

#### RETA 2026 Income-Based Contribution Table (15 Brackets — Total Rate **31.50%**, Orden PJC/297/2026 Art. 18)

Total 2026 RETA rate = **31.50%**: Contingencias comunes **28.30%** + Contingencias profesionales **1.30%** + Cese de actividad **0.90%** + Formación profesional **0.10%** + **MEI 0.90%** (100% borne by autónomo). Final quotas are reconciled (*regularización*) annually by TGSS against AEAT IRPF data.

| Table | Bracket | Monthly Net Income (`Rendimientos Netos`) | Min Base (€/mo) | Max Base (€/mo) | Min Quota (€/mo @ 31.50%) |
| --- | --- | --- | --- | --- | --- |
| **Reduced** | R1 | `≤ €670` | €653.59 | €718.94 | €205.88 |
| **Reduced** | R2 | `€670.01 – €900` | €718.95 | €900.00 | €226.47 |
| **Reduced** | R3 | `€900.01 – < €1,166.70` *(€1,166.70 enters G1)* | €849.67 | €1,166.70 | €267.65 |
| **General** | G1 | `€1,166.70 – €1,300` | €950.98 | €1,300.00 | €299.56 |
| **General** | G2 | `€1,300.01 – €1,500` | €960.78 | €1,500.00 | €302.65 |
| **General** | G3 | `€1,500.01 – €1,700` | €960.78 | €1,700.00 | €302.65 |
| **General** | G4 | `€1,700.01 – €1,850` | **€1,143.79** | €1,850.00 | **€360.29** |
| **General** | G5 | `€1,850.01 – €2,030` | **€1,209.15** | €2,030.00 | **€380.88** |
| **General** | G6 | `€2,030.01 – €2,330` | **€1,274.51** | €2,330.00 | **€401.47** |
| **General** | G7 | `€2,330.01 – €2,760` | **€1,356.21** | €2,760.00 | **€427.21** |
| **General** | G8 | `€2,760.01 – €3,190` | **€1,437.91** | €3,190.00 | **€452.94** |
| **General** | G9 | `€3,190.01 – €3,620` | **€1,519.61** | €3,620.00 | **€478.68** |
| **General** | G10 | `€3,620.01 – €4,050` | **€1,601.31** | €4,050.00 | **€504.41** |
| **General** | G11 | `€4,050.01 – €6,000` | €1,732.03 | **€5,101.20** | €545.59 |
| **General** | G12 | `> €6,000` | €1,928.10 | **€5,101.20** | €607.35 |

- **Tarifa Plana (New Autónomo Flat Rate):** **€80/month** (+ applicable MEI surcharge, ~€88.50–€88.60 total depending on reference base) for the first **12 months** (extendable **+12 months** if annual net income remains below **SMI €17,094**).

---

### 3.4 Employment & Social Security (*Régimen General* — 2026)

Governed by **RD 126/2026** (SMI, [`BOE-A-2026-3815`](https://boe.es/buscar/act.php?id=BOE-A-2026-3815&lang=es&p=&tn=1)) and **Orden PJC/297/2026** (30 Mar 2026, published 31 Mar 2026, retroactive to **1 Jan 2026**).

- **2026 Statutory Minimum Wage (SMI):** **€1,221/month × 14 payments = €17,094/year** (€1,424.50/mo prorated over 12 payments).
- **Contribution Bases (2026):**
  - **Maximum Base (*Tope Máximo*):** **€5,101.20/month** (€170.04/day; **€61,214.40/year**).
  - **Minimum Base (*Tope Mínimo*, Groups 4–7):** **€1,424.40/month** (€47.48/day). Group 1 (graduates/engineers/executives): **€1,989.30/mo**; Group 2: **€1,649.70/mo**; Group 3: **€1,435.20/mo**.
- **Working Hours, Leave & Sick Pay:** Max average **40 hrs/week** annualized; minimum **30 calendar days** annual leave; non-work sick pay begins **day 4**, with employer bearing **days 4–15 inclusive** (check *convenio colectivo* for supplements).

#### 2026 Contribution Rates (Standard Indefinite Contract)

| Component | Employer | Employee | Total |
| --- | --- | --- | --- |
| Contingencias Comunes (Common contingencies) | 23.60% | 4.70% | 28.30% |
| Desempleo (Unemployment — indefinite) *(temp: 6.70% / 1.60%)* | 5.50% | 1.55% | 7.05% |
| FOGASA (Wage Guarantee Fund) | 0.20% | — | 0.20% |
| Formación Profesional (Training) | 0.60% | 0.10% | 0.70% |
| **MEI 2026** (*Mecanismo de Equidad Intergeneracional*) | **0.75%** | **0.15%** | **0.90%** |
| **Subtotal (excl. AT/EP)** | **30.65%** | **6.50%** | **37.15%** |
| AT/EP — Office Code `a` (0.80% IT + 0.70% IMS; varies by CNAE) | 1.50% | — | 1.50% |
| **Total Standard Office Employee** | **32.15%** | **6.50%** | **38.65%** |

> *Note on 2025 vs 2026 employee rate:* Because **MEI** stepped up from **0.80%** (2025: 0.67% / 0.13%) to **0.90%** (2026: 0.75% / 0.15%), the exact 2026 standard employee rate is **6.50%** (up from **6.48%** in 2025).

#### 2026 Solidarity Surcharge (*Cuota Adicional de Solidaridad*) — Excess Above €5,101.20/mo

| Monthly Excess Over Max Base (€5,101.20) | Employer | Employee | Total |
| --- | --- | --- | --- |
| **Bracket 1:** `€5,101.21 – €5,611.32` (up to +10% above max base) | 0.96% | 0.19% | **1.15%** |
| **Bracket 2:** `€5,611.33 – €7,651.80` (+10% to +50% above max base) | 1.04% | 0.21% | **1.25%** |
| **Bracket 3:** `> €7,651.80` (above +50% above max base) | 1.22% | 0.24% | **1.46%** |

- **Reporting:** **SILTRA / CRETA** direct settlement (*Sistema de Liquidación Directa*) via Sistema RED monthly; TGSS *alta* submitted before worker start date; *baja* & *finiquito* upon termination.

---

### 3.5 Investments, Capital Gains, Rental & Crypto

- **Dividends, Interest & Capital Gains:** Taxed in the **Base del Ahorro** (**19% / 21% / 23% / 27% / 30% > €300k**). Primary residence capital gain **100% exempt** if full proceeds are reinvested in a new EU/EEA primary residence within **2 years** (or seller is aged **≥ 65**).
- **Residential Rental IRPF Reduction (Art. 23.2 LIRPF):**
  - Contracts **before 26 May 2023:** Legacy **60%** reduction on net rental income.
  - Contracts **26 May 2023 – 30 Nov 2026 (Ley 12/2023):** **50%** general; **60%** (rehab within 2 yrs); **70%** (tensioned zone first-time tenant aged 18–35 or social housing); **90%** (tensioned zone with `> 5%` rent cut).
  - Contracts **from 1 Dec 2026 (RDL 29/2026):** Variable **11-tier reduction grid: `100% / 95% / 90% / 85% / 70% / 50% / 40% / 30% / 25% / 20% / 15%`** rewarding pricing below the official reference index / rent cuts (up to **100%** exempt) and penalising rent increases (down to **15%**). Large landlords (*grandes tenedores*) excluded from top bonuses. Paired with a **10% tenant IRPF deduction (max €1,163)** on qualifying rent paid.
- **Foreign Asset & Crypto Reporting:**
  - **Modelo 720** (foreign bank accounts, securities, real estate `> €50,000` per asset class at 31 Dec): Due **1 Jan – 31 Mar** following year.
  - **Modelo 721** (virtual currencies / crypto held on foreign custodial exchanges `> €50,000` at 31 Dec): Due **1 Jan – 31 Mar** following year.
  - **EU DAC8 (Directive (EU) 2023/2226):** Mandatory automatic exchange of crypto-asset transaction and balance information across EU tax authorities (effective from 1 Jan 2026 reporting cycle), enabling automated AEAT cross-matching with Modelo 721 & Modelo 100.

---

### 3.6 Wealth, Solidarity & Inheritance/Gift Taxes

- **Impuesto sobre el Patrimonio (IP):** Regional net wealth tax; national default allowance €700,000 + €300,000 primary home. **Madrid** applies a **100% regional rebate** (effectively zero IP).
- **Impuesto Temporal de Solidaridad de las Grandes Fortunas (ITSGF — Ley 38/2022, Modelo 718):** **Indefinitely extended / in force in 2026.** National wealth tax floor on net wealth (after **€700,000** general allowance + **€300,000** main home exemption), neutralizing regional 100% rebates in Madrid/Andalusia/etc. (net of IP actually paid):
  - `€0 – €3,000,000`: **0%**
  - `€3,000,000.01 – €5,347,998.03`: **1.7%**
  - `€5,347,998.04 – €10,695,996.06`: **2.1%**
  - `> €10,695,996.06`: **3.5%**
- **Inheritance & Gift Tax (*ISD*):** Regionalized. **Madrid 2026:** **99% rebate** for Groups I & II (spouses, parents, children) and up to **99%** family-business relief.

---

### 3.7 Inbound / Expat Regime (*Ley Beckham* — Art. 93 LIRPF)

- **Eligibility:** Non-tax-resident in Spain during the **5 prior tax periods** (reduced from 10 by Ley de Startups 28/2022). Expanded to cover **remote workers (*digital nomads*)**, **entrepreneurs**, **highly qualified professionals**, and **company directors** (**≥ 25%** stake disqualifies directors of *entidades patrimoniales* per Art. 5.2 LIS; directors of operating/non-patrimonial companies may hold ≥ 25%). **Family opt-in** allows spouse and children aged `< 25` (or disabled) to elect in if relocating with the principal taxpayer (in the same or following tax year) and meeting qualifying income thresholds.
- **Duration:** Year of relocation + **5 subsequent tax years** (**6 years total**). Must elect via **Modelo 149** within **6 months** of TGSS registration / start of activity.
- **Taxation (IRNR Rules, Modelo 151):**
  - Spanish-source employment/director income (**worldwide** for employment): **24%** flat up to **€600,000**; **47%** on excess **`> €600,000`**.
  - Foreign-source dividends, interest, capital gains, and rental income: **Exempt** from Spanish tax under the regime.
  - Spanish-source dividends/interest/capital gains: Standard savings rates (19%–30%).
  - Wealth tax applies only to assets located in Spain.

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 Structured Parameter Table for `EsCountryFinanceHandler`

| Key | Value / Rule (2026) |
| --- | --- |
| `countryCode` | `"ES"` |
| `currency` | `"EUR"` |
| `fiscalYearStart` | `"01-01"` (configurable override for non-calendar IS) |
| `territories` | `["ES_COMMON", "ES_FORAL_ALAVA", "ES_FORAL_BIZKAIA", "ES_FORAL_GIPUZKOA", "ES_FORAL_NAVARRA", "ES_CANARY_IGIC", "ES_CEUTA_MELILLA_IPSI"]` |
| `taxIdRegex.dni` | `/^[0-9]{8}[TRWAGMYFPDXBNJZSQVHLCKE]$/` |
| `taxIdRegex.nie` | `/^[XYZ][0-9]{7}[TRWAGMYFPDXBNJZSQVHLCKE]$/` |
| `taxIdRegex.cif` | `/^[ABCDEFGHJNPQRSUVW][0-9]{7}[0-9A-J]$/` |
| `taxIdRegex.nif` | `/^([0-9]{8}[TRWAGMYFPDXBNJZSQVHLCKE]\|[XYZ][0-9]{7}[TRWAGMYFPDXBNJZSQVHLCKE]\|[ABCDEFGHJKLMNPQRSUVW][0-9]{7}[0-9A-J])$/` |
| `taxIdRegex.euVat` | `/^ES[A-Z0-9][0-9]{7}[A-Z0-9]$/` |
| `vat.standard` | `0.21` |
| `vat.reduced` | `0.10` |
| `vat.superReduced` | `0.04` (includes olive oil permanently) |
| `vat.igicStandard` | `0.07` (route outside Modelo 303) |
| `vat.registrationThreshold` | `0` (mandatory from €1; EU OSS B2C `€10,000`) |
| `vat.siiTurnoverThreshold` | `6010121.04` (4 calendar days excl. Sat/Sun/national holidays; 8d third-party/self-billing; hard cap before 16th of following month for issued & received) |
| `vat.modelo347Threshold` | `3005.06` |
| `vat.fxSource` | `"ECB"` (at `devengo` tax-point date) |
| `cit.2026.micro` | `[{ upTo: 50000, rate: 0.19 }, { upTo: null, rate: 0.21 }]` (`INCN < €1M`) |
| `cit.2026.erd` | `0.23` (`€1M ≤ INCN < €10M`; 2027=`0.22`, 2028=`0.21`, 2029+=`0.20`) |
| `cit.2026.general` | `0.25` |
| `cit.2026.startup` | `0.15` (1st profitable yr + next yr) |
| `cit.participationExemption` | `0.95` (5% deemed non-deductible) |
| `cit.pillarTwoThreshold` | `750000000` (15% min effective rate) |
| `irpf.2026.stateScale` | `[{12450:0.095},{20200:0.12},{35200:0.15},{60000:0.185},{300000:0.225},{null:0.245}]` |
| `irpf.2026.madridScale` | `[{13362.22:0.085},{19004.63:0.107},{35425.68:0.128},{57320.40:0.174},{null:0.205}]` |
| `irpf.2026.savingsScale` | `[{6000:0.19},{50000:0.21},{200000:0.23},{300000:0.27},{null:0.30}]` |
| `irpf.minimoPersonal.state` | `5550` (`+1150` ≥65, `+1400` ≥75); `madrid: 5956.65` |
| `irpf.employmentGeneralExpense` | `2000` |
| `irpf.beckham` | `{ flatRate: 0.24, cap: 600000, excessRate: 0.47, years: 6 }` |
| `autonomo.2026.retaRate` | `0.3150` (incl. `MEI: 0.0090`); `tarifaPlana: 80` (+MEI) |
| `autonomo.2026.withholding` | `{ standard: 0.15, newActivity: 0.07 }` |
| `autonomo.2026.difJustif` | `{ baselinePct: 0.05, baselineCap: 2000, rdl43_2026Pct: 0.10, rdl43_2026Cap: 3000, ceutaEdsPct: 0.15 }` |
| `autonomo.2026.modelo130` | `{ rate2026: 0.20, rate2027Under250k: 0.19 }` |
| `payroll.2026.smiAnnual` | `17094` (`1221 × 14`, RD 126/2026) |
| `payroll.2026.maxBaseMonthly` | `5101.20` (`minBaseGroups4_7: 1424.40`, `group1: 1989.30`) |
| `payroll.2026.ssEmployee` | `0.0650` (`cc: 0.0470, unempIndef: 0.0155, fp: 0.0010, mei: 0.0015`) |
| `payroll.2026.ssEmployerExclATEP` | `0.3065` (`cc: 0.2360, unempIndef: 0.0550, fogasa: 0.0020, fp: 0.0060, mei: 0.0075`) |
| `payroll.2026.atepOfficeA` | `0.0150` (`it: 0.0080, ims: 0.0070`) |
| `payroll.2026.solidarity` | `[{5611.32: {ee:0.0019,er:0.0096}},{7651.80: {ee:0.0021,er:0.0104}},{null: {ee:0.0024,er:0.0122}}]` |
| `wht.domesticRent` | `0.19` (Modelo 115/180) |
| `wht.domesticDivInt` | `0.19` (Modelo 123/193) |
| `wht.domesticRoyalty` | `{ capitalMobiliario: 0.19 (Modelo 123/193), professionalAuthor: 0.15 (Modelo 111/190) }` |
| `wht.directors` | `{ general: 0.35, priorIncnUnder100k: 0.19 }` (Modelo 111/190 clave E) |
| `wht.nonResident` | `{ euEea: 0.19, nonEu: 0.24, euIrd: 0.0 }` |
| `retentionYears` | `{ taxLgt: 4, workingTime: 4, commercialCode: 6, lossCarryforwardsAndAml: 10 }` |
| `auditThresholds` | `{ assets: 2850000, turnover: 5700000, employees: 50, consecutiveYears: 2, criteriaRequired: 2 }` |
| `eInvoicing` | `{ faceB2G: "Facturae-3.2.2-XAdES-DIR3", sii: "AEAT-SII-XML-4cal-excl-wknd-hol-cap-16th", b2bGt8M: "2027-10-06", b2bLe8M: "2028-10-06", veriFactuUnified: "2028-10-06", veriFactuArtifacts: ["sha256-chain", "qr-code", "event-log"], foral: ["TicketBAI", "LROE"] }` |
| `exportDialects` | `["modelo-303-csv", "modelo-349-txt", "sii-xml", "facturae-3.2.2", "verifactu-xml", "es-issued-invoice-book-evidence.json", "es-rectifying-document-links.csv", "d2-xbrl"]` |

#### Nessie Spanish Monthly Accountant Handoff Artifacts & Fields
- **`es-issued-invoice-book-evidence.json`:** Issued/received invoice series and number, invoice and supply (`devengo`) dates, counterparty NIF/VAT ID, taxable base, rate, tax charged, recoverable tax, deduction period, investment/cash-basis adjustments, SII record key/timestamp/AEAT status, and linked customs/credit-note evidence.
- **`es-rectifying-document-links.csv`:** Links every corrective invoice (*factura rectificativa*) or credit note to its original invoice number/receipt, reason, tax delta, affected period, and SII/Modelo 303 amendment status.
- **Territorial & Fiscalization Metadata:** Route **Canary Islands IGIC** and **Ceuta/Melilla IPSI** separately outside Modelo 303; capture **TicketBAI / Batuz / LROE** province, obligation date, and receipt; preserve **Veri\*Factu** chained SHA-256 hash, QR code, and event log; populate **Facturae 3.2.2** XML with **DIR3** codes (`OC`, `OG`, `UT`) for B2G.

---

### 4.2 Worked 2026 Demo Scenario — Madrid S.L. (Micro-Enterprise)

**Entity Profile:** `Demo Tech Iberia, S.L.` (NIF `B12345674`, Madrid, common territory, calendar year 2026, prior-year turnover `< €1M`, not in SII, 100% owned by a Madrid-resident individual shareholder).  
**Inputs:**
- **B2B Sales (21% IVA):** **€250,000.00** net (`+ €52,500.00` IVA)
- **Office Rent (21% IVA, 19% Modelo 115 WHT):** **€24,000.00** net (`+ €5,040.00` IVA; `- €4,560.00` WHT)
- **Other Supplier Invoices (21% IVA):** **€66,000.00** net (`+ €13,860.00` IVA)
- **IVA-Exempt Operating Expenses (bank fees / municipal / insurance):** **€532.50**
- **1 Full-Time Indefinite Employee (Group 1, Office AT/EP `a` = 1.50%, single < 65, no dependents):** **€45,000.00/yr** gross (`€3,750.00/mo` prorated 12 payments — below €5,101.20/mo max base, so solidarity surcharge = €0.00)

#### A. Payroll & Seguridad Social (2026 — Orden PJC/297/2026)

| Component | Rate | Annual Amount (EUR) | Monthly (÷12) |
| --- | --- | --- | --- |
| **Gross Salary** | — | **€45,000.00** | €3,750.00 |
| *Employer SS:* Contingencias Comunes | 23.60% | €10,620.00 | €885.00 |
| *Employer SS:* Desempleo (indefinite) | 5.50% | €2,475.00 | €206.25 |
| *Employer SS:* FOGASA | 0.20% | €90.00 | €7.50 |
| *Employer SS:* Formación Profesional | 0.60% | €270.00 | €22.50 |
| *Employer SS:* MEI 2026 | 0.75% | €337.50 | €28.13 |
| *Employer SS:* AT/EP Office `a` | 1.50% | €675.00 | €56.25 |
| **Total Employer SS Cost** | **32.15%** | **€14,467.50** | **€1,205.63** |
| **Total Employer Payroll Cost** | — | **€59,467.50** | **€4,955.63** |
| *Employee SS:* Contingencias Comunes | 4.70% | €2,115.00 | €176.25 |
| *Employee SS:* Desempleo | 1.55% | €697.50 | €58.13 |
| *Employee SS:* Formación Profesional | 0.10% | €45.00 | €3.75 |
| *Employee SS:* MEI 2026 | 0.15% | €67.50 | €5.63 |
| **Total Employee SS Deduction** | **6.50%** | **€2,925.00** | **€243.75** |

#### B. Employee IRPF 2026 (Madrid — State + Regional Scales)

- **Base Liquidable General:** `€45,000.00 − €2,925.00 (EE SS) − €2,000.00 (Art. 19.2.f general expense)` = **€40,075.00** (Art. 20 low-income reduction = €0).

| State Scale Band | Taxable Slice | Rate | State Tax |
| --- | --- | --- | --- |
| `€0 – €12,450.00` | €12,450.00 | 9.50% | €1,182.75 |
| `€12,450.00 – €20,200.00` | €7,750.00 | 12.00% | €930.00 |
| `€20,200.00 – €35,200.00` | €15,000.00 | 15.00% | €2,250.00 |
| `€35,200.00 – €40,075.00` | €4,875.00 | 18.50% | €901.88 |
| *Less State Mínimo Personal* (`€5,550.00 × 9.50%`) | — | — | `-€527.25` |
| **Net State Quota (*Cuota Estatal*)** | — | — | **€4,737.38** |

| Madrid Regional Scale Band | Taxable Slice | Rate | Regional Tax |
| --- | --- | --- | --- |
| `€0 – €13,362.22` | €13,362.22 | 8.50% | €1,135.79 |
| `€13,362.22 – €19,004.63` | €5,642.41 | 10.70% | €603.74 |
| `€19,004.63 – €35,425.68` | €16,421.05 | 12.80% | €2,101.89 |
| `€35,425.68 – €40,075.00` | €4,649.32 | 17.40% | €808.98 |
| *Less Madrid Mínimo Personal* (`€5,956.65 × 8.50%`) | — | — | `-€506.32` |
| **Net Madrid Quota (*Cuota Autonómica*)** | — | — | **€4,144.08** |

- **Total Employee IRPF (Modelo 111 / 190):** `€4,737.38 + €4,144.08` = **€8,881.46** (effective **19.74%** of €45k gross)
- **Employee Net Take-Home Pay:** `€45,000.00 − €2,925.00 − €8,881.46` = **€33,193.54/yr** (**€2,766.13/mo**)

#### C. VAT / IVA (Modelo 303 & 390) & Rent Withholding (Modelo 115)

- **Output IVA (*IVA Repercutido*):** `€250,000.00 × 21%` = **€52,500.00**
- **Input IVA (*IVA Soportado*):** `(€24,000.00 + €66,000.00) × 21%` = `€5,040.00 + €13,860.00` = **€18,900.00**
- **Net IVA Payable (Modelo 303 sum across Q1–Q4):** `€52,500.00 − €18,900.00` = **€33,600.00**
- **Modelo 115 Rent Withholding:** `€24,000.00 × 19%` = **€4,560.00** (remitted by S.L. to AEAT; landlord receives €24,480.00 cash net of WHT + IVA).

#### D. Corporate Income Tax (IS 2026 — Modelo 200)

- **Taxable Profit (*Base Imponible*):** `€250,000.00 − €24,000.00 − €66,000.00 − €532.50 − €45,000.00 − €14,467.50` = **€100,000.00**
- **Micro-Enterprise Progressive IS (2026):**
  - First `€50,000.00 × 19%` = **€9,500.00**
  - Remaining `€50,000.00 × 21%` = **€10,500.00**
  - **Total IS Payable:** **€20,000.00** (**20.00%** effective rate)
  - **After-Tax Corporate Profit:** **€80,000.00**
- *(Note on optional **Reserva de Capitalización**: If the S.L. retained €80,000 into reserves rather than distributing it, equity growth of €80,000 in the *following* year qualifies for a 20% reduction = **€16,000** — within the 25% micro-enterprise cap of €25,000 — lowering IS on €100k to `€9,500 + €34,000 × 21%` = **€16,640.00**, saving **€3,360.00**.)*

#### E. Full Dividend Distribution to Individual Shareholder (€80,000.00)

- **Gross Dividend Distributed:** **€80,000.00**
- **Withholding at Source (Modelo 123, 19%):** **€15,200.00** (shareholder receives **€64,800.00** immediate cash)
- **Final *Base del Ahorro* IRPF (2026 Savings Scale on Modelo 100):**
  - `€0 – €6,000.00 × 19%` = **€1,140.00**
  - `€6,000.00 – €50,000.00` (`€44,000.00 × 21%`) = **€9,240.00**
  - `€50,000.00 – €80,000.00` (`€30,000.00 × 23%`) = **€6,900.00**
  - **Total Savings Tax:** **€17,280.00** (**21.60%** effective rate)
  - **Additional Balance Due on Modelo 100:** `€17,280.00 − €15,200.00` = **€2,080.00**
- **Net Cash Retained by Shareholder:** `€80,000.00 − €17,280.00` = **€62,720.00**
- **Combined IS + Dividend IRPF Burden:** `€20,000.00 + €17,280.00` = **€37,280.00** (**37.28%** combined effective rate on €100,000.00 pre-tax profit).

---

## 5. Official Sources & Verification Date

**Verified:** 20 December 2026

- **AEAT — Sede Electrónica:** [sede.agenciatributaria.gob.es](https://sede.agenciatributaria.gob.es/)
- **AEAT — Modelo 303 Deadlines & Corrections:** [Plazos](https://sede.agenciatributaria.gob.es/Sede/iva/presentar-declaracion-iva-modelo-303/plazo-presentacion-modelo-303.html) · [Rectificaciones](https://sede.agenciatributaria.gob.es/Sede/iva/presentar-declaracion-iva-modelo-303/errores-declaracion.html)
- **AEAT — SII Real-Time VAT Ledgers:** [SII FAQ](https://sede.agenciatributaria.gob.es/Sede/en_gb/impuestos-tasas/iva/iva-libros-registro-iva-traves-aeat/preguntas-frecuentes/1-cuestiones-generales.html)
- **AEAT — Veri\*Factu / RRSIF FAQ:** [SIF/Veri\*Factu](https://sede.agenciatributaria.gob.es/Sede/iva/sistemas-informaticos-facturacion-verifactu/preguntas-frecuentes.html)
- **AEAT — 2026 Employment Withholding Algorithm:** [ALGORITMO_2026.pdf](https://sede.agenciatributaria.gob.es/static_files/Sede/Programas_ayuda/Retenciones/2026/ALGORITMO_2026.pdf)
- **AEAT — Modelo 111 Procedure:** [GH01.shtml](https://sede.agenciatributaria.gob.es/Sede/procedimientos/GH01.shtml)
- **BOE — Real Decreto-ley 43/2026 (24 Nov 2026; Veri\*Factu → 6 Oct 2028 & 2026 tax measures):** [BOE-A-2026-24701 (PDF)](https://www.boe.es/boe/dias/2026/11/25/pdfs/BOE-A-2026-24701.pdf)
- **BOE — Real Decreto 238/2026 (B2B E-Invoicing):** [eli/es/rd/2026/03/25/238/con](https://www.boe.es/eli/es/rd/2026/03/25/238/con)
- **BOE — Orden HAC/1028/2026 (B2B Public Platform, effective 6 Oct 2026):** [eli/es/o/2026/10/02/hac1028/con](https://www.boe.es/eli/es/o/2026/10/02/hac1028/con)
- **BOE — Real Decreto 126/2026 (2026 SMI €1,221 × 14):** [BOE-A-2026-3815](https://boe.es/buscar/act.php?id=BOE-A-2026-3815&lang=es&p=&tn=1)
- **BOE — Orden PJC/297/2026 (30 Mar 2026; 2026 SS Bases, MEI 0.90%, Solidarity Surcharge)**
- **BOE — Ley 7/2024 (Pillar Two, IS 2025–2029 SME/Micro Cuts, Capitalisation Reserve, IRPF 30% Savings >€300k)**
- **BOE — Real Decreto-ley 29/2026 (6 Oct 2026; IRPF Rental Reductions from 1 Dec 2026)**
- **BOE — Ley 37/1992 (IVA):** [eli/es/l/1992/12/28/37/con](https://www.boe.es/eli/es/l/1992/12/28/37/con)
- **BOE — Commercial Code (Arts. 25–30):** [eli/es/rd/1885/08/22/(1)/con](https://www.boe.es/eli/es/rd/1885/08/22/%281%29/con)
- **BOE — Workers' Statute:** [BOE-A-2015-11430](https://www.boe.es/buscar/act.php?id=BOE-A-2015-11430&p=20261118&tn=0)
- **BOE — Basque Economic Agreement (Art. 7):** [BOE-A-2002-9969](https://boe.es/buscar/act.php?id=BOE-A-2002-9969&lang=es&p=20220209&tn=1)
- **Seguridad Social — Employer Registration & Alta/Baja:** [seg-social.es](https://www.seg-social.es/wps/portal/wss/internet/Empresarios/Inscripcion/30608)
- **Ministry of Finance — IPSI (Ceuta & Melilla):** [hacienda.gob.es](https://www.hacienda.gob.es/es-ES/Areas%20Tematicas/Impuestos/Impuestos/paginas/otros%20impuestos%20indirectos.aspx)
- **Bizkaia — Batuz / TicketBAI / LROE:** [bizkaia.eus](https://www.bizkaia.eus/documents/d/departamento-euskera-y-cultura/batuz_presentacion_24112025_entidadesambitodeporte)

---

## Independent Grok 4.7 Review Verification (2026-12-20)

All findings from the independent Grok 4.7 adversarial review have been incorporated and reconciled in this dossier:
- **RETA 2026 (Orden PJC/297/2026 Art. 18):** Expanded General Brackets G4–G10 with exact minimum bases (€1,143.79–€1,601.31) and quotas at 31.50% (€360.29–€504.41); clarified R3 ends `< €1,166.70` (€1,166.70 enters G1).
- **ITSGF (Ley 38/2022, Modelo 718):** Updated exact breakpoints (€3M / €5,347,998.03 / €10,695,996.06) and allowances (€700k + €300k main home).
- **Withholding & Solidarity:** Corrected domestic royalty WHT (19% Modelo 123/193 or 15% Modelo 111/190; 24% non-EU non-resident only), added directors' fees WHT (35% / 19% clave E), aligned monthly large-company threshold to €6,010,121.04, and fixed solidarity surcharge lower bounds (`€5,101.21` / `€5,611.33`).
- **SII, Modelo 202/347 & RDL 43/2026:** Harmonized SII rule across §2.2, §2.6, and §4.1 (4 calendar days excl. Sat/Sun/national holidays; 8d third-party/self-billing; hard cap before 16th of following month for issued & received), corrected Modelo 202 Art. 40.3 (`5/7 = 17.857%`, min 23% accounting result ≥€10M) and Modelo 347 2026-year deadline (`1 March 2027`), and clarified RDL 43/2026 voluntary annual IVA (2027 natural persons/atribución de rentas), Modelo 130 (20% → 19% in 2027 `< €250k`), Módulos 2027 limits (€250k/€125k), and Ceuta 15% EDS.
- **Additional Statutory Rules & Nessie Artifacts:** Fixed CIF odd-position doubling wording, added RDL 29/2026 11-tier rental grid + 10% tenant deduction (max €1,163), IAE natural-person exemption, capitalisation reserve interval boundaries (`[2%, 5%)`, `[5%, 10%]`, `> 10%`), Beckham ≥25% patrimonial director bar & family opt-in, and full Nessie handoff/export requirements (`es-issued-invoice-book-evidence.json`, `es-rectifying-document-links.csv`, TicketBAI/LROE, Veri\*Factu SHA-256/QR/event log, Facturae 3.2.2, DIR3, IGIC/IPSI exclusion from Modelo 303).
