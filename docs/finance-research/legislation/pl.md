# Poland (PL) — 2026 Commercial & Personal Financial and Tax Legislation Dossier

> **Verification date:** 2026-12-20
> **Purpose:** Authoritative reference and implementation spec for Nessie CFO & Finance (`PlCountryFinanceHandler`).
> **Scope:** Laws in force for calendar/tax year **2026**, plus enacted **2027** transitions already on the statute book. Figures verified against `podatki.gov.pl`, `ksef.podatki.gov.pl`, `zus.pl`, `eli.gov.pl` (ISAP), `biznes.gov.pl`, and the existing country skill files (`docs/platform-skills/finance-accounting-pl/`).

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Attribute | Value |
| --- | --- |
| Country / ISO | Poland — ISO 3166-1 alpha-2: `PL`, alpha-3: `POL`, numeric: `616` |
| Currency | Polish złoty — `PLN` (ISO 4217), subunit: grosz (`1 PLN = 100 gr`) |
| EU / EEA / Eurozone | EU Member State (`EUR` not adopted; NBP mid-rates apply to statutory FX conversions) |
| Tax & Fiscal Calendar | **CIT / Accounting year:** 12 consecutive months (calendar year default, or elected fiscal year; Art. 8 CIT Act / Art. 3(1)(9) Accounting Act). **PIT year:** strict calendar year (`01-01` to `12-31`). **ZUS health contribution year (Skala/Liniowy/Ryczałt):** `01-02` to `31-01` of following year. |
| Tax Authority | **KAS** (*Krajowa Administracja Skarbowa* — National Revenue Administration), subordinate to **MF** (*Ministerstwo Finansów* — Ministry of Finance). Local units: *Urząd Skarbowy* (US) / First Mazovian Tax Office for large entities. |
| Social Security Authority | **ZUS** (*Zakład Ubezpieczeń Społecznych*) |
| Company & Business Registers | **KRS** (*Krajowy Rejestr Sądowy* — National Court Register for companies, partnerships, foundations; `ekrs.ms.gov.pl`) and **CEIDG** (*Centralna Ewidencja i Informacja o Działalności Gospodarczej* — sole proprietors / JDG; `biznes.gov.pl`). |
| Central Bank (FX Rates) | **NBP** (*Narodowy Bank Polski* — `api.nbp.pl`, Table A mid-rates for EUR/USD/etc.) |
| Primary Tax Portals | `https://www.podatki.gov.pl` · e-Urząd Skarbowy (`https://www.podatki.gov.pl/e-urzad-skarbowy/`) · KSeF (`https://ksef.podatki.gov.pl`) · `https://www.zus.pl` |

### Statutory Identifiers, Regexes & Checksums

| Identifier | Usage | Normalized Regex | Formatted Example | Checksum / Validation Rule |
| --- | --- | --- | --- | --- |
| **NIP** (*Numer Identyfikacji Podatkowej*) | Domestic tax ID (businesses, VAT payers, employers) | `^\d{10}$` | `526-025-02-74` (normalized `5260250274`) | **Weighted mod-11:** weights `[6, 5, 7, 2, 3, 4, 5, 6, 7]` on digits `d[0..8]`. `rem = sum % 11`. Invalid if `rem === 10`; otherwise valid iff `rem === d[9]`. |
| **EU VAT (NIP UE)** | Intra-EU transactions (VAT-UE / VIES) | `^PL\d{10}$` | `PL5260250274` | Strip `PL` prefix and apply exact NIP mod-11 checksum. |
| **EU SME VAT ID** | Cross-border EU SME VAT exemption | `^PL\d{10}-EX$` | `PL5260250274-EX` | Issued under Art. 113b VAT Act (effective 1 Jan 2025). Validate NIP core. |
| **REGON (9-digit)** | Statistical ID for legal entities / JDG | `^\d{9}$` | `012345675` | **Weighted mod-11:** weights `[8, 9, 2, 3, 4, 5, 6, 7]` on `d[0..7]`. `c = sum % 11; if (c === 10) c = 0;`. Valid iff `c === d[8]`. |
| **REGON (14-digit)** | Local branch / sub-unit ID | `^\d{14}$` | `01234567500015` | First 9 digits must pass REGON-9. Weights `[2, 4, 8, 5, 0, 9, 7, 3, 6, 1, 2, 4, 8]` on `d[0..12]`. `c = sum % 11; if (c === 10) c = 0;`. Valid iff `c === d[13]`. |
| **KRS** | Court register number (Sp. z o.o., S.A., PSA, etc.) | `^\d{10}$` | `0000123456` | Left-padded to 10 digits with zeros. No mathematical check digit. |
| **PESEL** | Individual national ID (employees, sole proprietors, PIT) | `^\d{11}$` | `90010112349` | **Weighted mod-10:** `d[0..5]` encodes `YYMMDD` with century offset in month (`+80` 1800s, `+00` 1900s, `+20` 2000s, `+40` 2100s, `+60` 2200s); `d[9]` odd=M, even=F. Weights `[1, 3, 7, 9, 1, 3, 7, 9, 1, 3]` on `d[0..9]`. Valid iff `(10 - (sum % 10)) % 10 === d[10]`. |
| **Polish IBAN** | Bank account (White List / split payment) | `^PL\d{26}$` | `PL61109010140000071219812874` | Standard ISO 13616 mod-97 = 1 (plus internal 8-digit bank sort code checksum). |

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporate Income Tax (CIT)

Legal basis: *Ustawa z dnia 15 lutego 1992 r. o podatku dochodowym od osób prawnych* (CIT Act). Separate income baskets apply: **operating income** vs. **capital gains** (*zyski kapitałowe*). Losses may be carried forward for **5 consecutive tax years** (up to 50% per year, or one-time up to **PLN 5,000,000** in any of the 5 years, within the same basket).

| Regime / Feature | 2026 Rate / Rule | Threshold / Conversion (2026 & Enacted 2027) | Notes |
| --- | --- | --- | --- |
| **Standard CIT** | **19%** | Default (always applies to capital gains basket) | Monthly advances due by 20th of next month (quarterly option for small taxpayers & startups). |
| **Small Taxpayer / Startup CIT** | **9%** (operating basket only) | **Both** tests required: (1) Prior-year gross revenue incl. VAT ≤ **€2,000,000** (2026: **PLN 8,517,000** at NBP `2025-10-01` = `4.2586`; 2027: **PLN 8,754,000** at NBP `2026-10-01` = `4.3770`). (2) Current-year net revenue excl. VAT ≤ **€2,000,000** (2026: **PLN 8,431,000** at NBP `2026-01-02` = `4.2156`). | Year-1 startups qualify regardless of test (1) (anti-abuse exclusions for restructurings). From **2026**, current-year €2M cap is pro-rated if tax year ≠ 12 months. |
| **Estonian CIT** (*Ryczałt od dochodów spółek*) | **10%** (small/startup) or **20%** (other) — **taxed only on distribution** (dividends, hidden profits, non-business expenses) | Simple equity structure (only natural persons), <50% passive revenue, full books, **ZAW-RD**. **Art. 28j employment rule:** ≥3 non-shareholder FTEs for ≥300 days/yr, *or* civil-contract spend ≥3× enterprise avg wage (**PLN 26,563.83/mo**). Small taxpayer yr 1 = **1 FTE**; startups exempt yrs 1–3; **2027:** mix of employment + civil contracts permitted. | **Combined effective CIT + PIT rate** (via Art. 30a(19) PIT credit of **90%** / **70%** of company CIT): **20.00%** (small/startup) vs. **25.00%** (standard), compared to **26.29%** / **34.39%** classical. |
| **Minimum CIT** (*Podatek minimalny*) | **10%** of statutory minimum base (e.g., 1.5% of revenue + excess debt/intangible costs, or simplified 3% of revenue) | Triggered by **operating tax loss** OR **profitability ≤ 2%** (income / operating revenue). | Exempt: small taxpayers, startups (first 3 years), companies >30% revenue drop YoY, simple shareholder structures meeting statutory tests, ≥2% margin in any 1 of 3 preceding years. |
| **Polish Holding Company** (*PSH*) | **95% dividend exemption** (5% taxed → eff. 0.95%) / **100% share-disposal gain exemption** | Direct ≥10% holding for ≥2 yrs in qualifying subsidiary (excl. real-estate-heavy disposals); not in PGK/estonian CIT. | Requires real business substance; does not apply to tax-haven subsidiaries. |
| **Debt-Financing Cap** (Art. 15c) & **Diverted Profits** | **Art. 15c cap:** higher of **PLN 3,000,000** or **30% tax EBITDA**. **Diverted profits tax:** **19%** flat on qualifying low-tax related-party costs. | Art. 15c excess carries forward 5 yrs. Diverted profits targets cross-border passive payments taxed at effective rate <14.25% with ≥50% pass-through. | Separate from thin-cap history; monitor TPR/TP documentation thresholds alongside real-estate company rules. |
| **Pillar Two (GloBE)** (*Podatek wyrównawczy*) | **15% minimum ETR** — Domestic Top-Up (**QDMTT / *podatek krajowy wyrównawczy***), **IIR** (*globalny*), **UTPR** (*od niedostatecznie opodatkowanych zysków*) | Consolidated group revenue **≥ €750,000,000** in at least 2 of the preceding 4 fiscal years. | Enacted by Act of 6 Nov 2024; mandatory from **1 Jan 2025** (optional opt-in for 2024). In 2026, amendments align Polish rules with updated OECD administrative guidance / accounting rules. |
| **IP Box** | **5%** flat on qualified IP income | Applies to qualifying IP rights (patents, utility models, **copyright to computer programs**, etc.) via Nexus ratio. | Available under CIT and PIT. Separate accounting record required; interacts with Pillar Two ETR for large MNEs. |
| **R&D Relief** (*Ulga B+R*) | **100%–200% extra deduction** (double dip) from tax base | **200%** extra deduction on R&D **employment / civil-law labor costs** (gross + employer ZUS); **100%** on materials, expert opinions, depreciation, specialized software. | Combinable with IP Box (for income derived from qualifying IP) and Robotization / Prototype reliefs. |
| **Filing & Payment Deadline** | **CIT-8** (electronic via e-Deklaracje) | End of 3rd month after tax year end — **31 March 2027** for calendar year 2026 (balance payment same day). | Estonian CIT uses **CIT-8E** (same 3-month deadline). |

### 2.2 JPK_CIT / JPK_PD Phased Rollout (2025–2027)

Structured annual accounting-ledger XML reporting (**JPK_KR_PD** for full-books ledger + **JPK_ST_KR** for fixed-asset/intangible register) to KAS:

| Cohort | First Tax Year Covered | First Submission Deadline | Statutory Scope |
| --- | --- | --- | --- |
| **Phase 1** | Years starting **> 31 Dec 2024** (i.e. 2025) | **31 July 2026** *(extended from 31 Mar 2026 by MF regulation)* | Tax Capital Groups (PGK) and CIT taxpayers with prior-year revenue **> €50 million**. |
| **Phase 2** | Years starting **> 31 Dec 2025** (i.e. 2026) | **Monday 2 August 2027** *(31 Jul 2027 is Saturday → Art. 12 § 5 Ordynacja; end of 7th month after year-end)* | Other CIT taxpayers filing **JPK_V7M** (monthly VAT). **Data tagging required from 1 Jan 2026.** *(PIT **JPK_PKPIR** / **JPK_EWP** records for monthly-VAT sole proprietors are due **30 April 2027** with the PIT return.)* |
| **Phase 3** | Years starting **> 31 Dec 2026** (i.e. 2027) | **31 July 2028** | Remaining CIT taxpayers (incl. quarterly **JPK_V7K** filers) and other entities keeping full accounting books. |

> **Important 2026–2028 relief on JPK_ST_KR:** By Ministry of Finance regulation, CIT taxpayers are **temporarily exempt from submitting `JPK_ST_KR`** (fixed assets & intangibles subledger XML) for tax years starting **1 Jan 2026 – 31 Dec 2028**. The exemption does **not** waive `JPK_KR_PD` (general ledger & tax-reconciliation tags).

Official guidance: [JPK_PD Q&A](https://www.podatki.gov.pl/podatki-firmowe/jednolity-plik-kontrolny/jpk_pd/pytania-i-odpowiedzi-jpk_pd)

### 2.3 Value Added Tax (VAT / PTU)

Legal basis: *Ustawa z dnia 11 marca 2004 r. o podatku od towarów i usług* (VAT Act).

- **Rates (2026):**
  - **23%** — Standard rate (temporary-since-2011 statutory rate remains in force in 2026).
  - **8%** — Reduced rate (residential housing ≤150 m² / ≤300 m² houses, catering/HoReCa, passenger transport, selected medical/hygiene/agricultural goods).
  - **5%** — Super-reduced rate (basic foodstuffs, books, periodicals, selected infant/hygiene items).
  - **0%** — Exports, intra-EU supplies of goods (WDT), international transport.
  - **`zw`** (exempt) — Healthcare, education, financial/insurance services, qualifying residential leasing, and subjective exemption below PLN 240,000.
- **Subjective VAT Exemption Threshold (*Zwolnienie podmiotowe*, Art. 113(1) VAT Act):**
  - Raised from PLN 200,000 to **PLN 240,000** net annual sales effective **1 January 2026** (pro-rated for businesses commencing mid-year). Exclusions remain for legal/advisory/jewelry/debt-collection/excise goods.
- **EU Cross-Border SME Scheme (Art. 113b VAT Act, effective 1 Jan 2025):**
  - EU-wide annual turnover ceiling **≤ €100,000** (current and prior year) allows Polish SMEs to claim domestic VAT exemptions in other EU Member States (using `PL<NIP>-EX` ID and quarterly reporting) and vice versa up to Poland's PLN 240,000 threshold.
- **Reporting — JPK_V7M / JPK_V7K (Schema version `(3)` from Feb 2026):**
  - **JPK_V7M** (monthly): XML combining sales/purchase registers + declaration. Due **25th of following month** (next working day if weekend/holiday).
  - **JPK_V7K** (quarterly, available to small taxpayers ≤ €2M): **filed every month** — months 1 & 2 contain registers only; month 3 contains register + quarterly declaration (due **25th of following month**).
  - Version `(3)` adds mandatory **KSeF reference fields** or statutory markers (`OFF`, `BFK`, `DI`) for periods from February 2026 onwards, plus **deposit-return scheme (*system kaucyjny*)** reporting fields. **Namespaces:** monthly `JPK_V7M(3)` = `http://crd.gov.pl/wzor/2025/12/19/14090/`; quarterly `JPK_V7K(3)` = `http://crd.gov.pl/wzor/2025/12/19/14089/`.
  - **GTU codes** (`GTU_01`–`GTU_13`) and procedure tags (`TP`, `MPP`, `SW`, `EE`, `RO`, `WEW`, `FP`, etc.) remain mandatory.
  - **KAS on-demand JPK files:** Tax authorities may additionally request `JPK_FA` (invoices), `JPK_MAG` (warehouse/inventory movements), and `JPK_WB` (bank statements) on audit/verification demand (typically within 3+ days).
- **VAT-UE (EC Sales/Purchase List):** Separate monthly electronic filing due **25th of following month** for intra-EU goods (WDT/WNT) and B2B services (Art. 28b).
- **Mandatory Split Payment (*Mechanizm Podzielonej Płatności*, MPP):**
  - Applies to **B2B invoices > PLN 15,000 gross** containing goods/services listed in **Annex 15** to the VAT Act (electronics, steel, scrap, fuel, construction services, coal, automotive parts, etc.). Invoice must carry `"mechanizm podzielonej płatności"`.
- **White List (*Biała lista podatników VAT*):**
  - KAS public registry of active/exempt/deregistered VAT taxpayers and verified bank accounts (`https://www.podatki.gov.pl/wykaz-podatnikow-vat-wyszukiwarka`).
  - **2026 rule:** B2B payments **> PLN 15,000 gross** to an active VAT payer must go to a White List bank account; otherwise payer loses PIT/CIT tax deductibility and faces joint-and-several VAT liability. Safe harbors: (1) file **ZAW-NR** within **7 days**, or (2) pay using **MPP**.
  - **Enacted 2027 change:** From **1 Jan 2027**, enacted rules repeal the PIT/CIT non-deductibility sanction for *bank-transfer* payments outside the White List / without MPP on post-2026 invoices — **however**, **B2B cash payments > PLN 15,000 remain non-deductible**, and **ZAW-NR (7 days)**, VAT joint-and-several liability, and the **30% MPP VAT sanction** (Annex 15) all remain in force.
- **FX Conversion Rule (Art. 31a VAT Act):**
  - Use **NBP Table A mid-rate** from the **last business day preceding the tax point** (or last business day preceding invoice date if issued earlier). Optional alternative: align VAT FX rate with income-tax FX rule (last business day prior to invoice/revenue date) consistently for 12 months.

### 2.4 Withholding Tax (WHT / *Podatek u źródła*)

| Payment Type | Statutory Domestic Rate | EU Directive / DTT |
| --- | --- | --- |
| **Dividends** (Art. 22 CIT) | **19%** | **0%** under EU Parent-Subsidiary Directive (≥10% holding for ≥2 years, beneficial owner / substance) or reduced DTT rate (often 5%/15%). |
| **Interest & Royalties** (Art. 21 CIT) | **20%** | **0%** under EU Interest-Royalties Directive (≥25% direct holding for ≥2 years) or reduced DTT rate. |
| **Intangible Services** (advisory, accounting, legal, market research, advertising, management, data processing, guarantees) | **20%** | Exempt if valid Certificate of Tax Residence (CoR) + DTT applies (no Polish PE). |
| **Air/Sea Transport** | **10%** | DTT override typically 0%. |

- **Pay & Refund Mechanism (> PLN 2,000,000):**
  - Applies when **passive payments** (dividends, interest, royalties) to a **single foreign related entity** exceed **PLN 2,000,000** per tax year. Polish payer must withhold full 19%/20% statutory rate on the excess and either apply for a **refund** or rely on (a) a valid **WHT clearance opinion** (*opinia o stosowaniu preferencji*, valid 36 months) or (b) a **Management Board statement** (**WH-OSC**) confirming due diligence and beneficial ownership.
- **Filings & Real-Estate Company Rules:** **IFT-2R** (annual foreign corporate recipient report, due end of 3rd month), **CIT-10Z** (annual WHT summary, due end of 1st month). **Real-estate companies (*spółki nieruchomościowe*):** 19% share-disposal WHT collected by the company as tax remitter where seller is non-resident, annual ownership-structure filing (**CIT-N1** / **PIT-N1**) to KAS, plus **TP/TPR** (*TPR-C*/*TPR-P*) transfer-pricing disclosures for controlled transactions (thresholds: PLN 10M goods/financing, PLN 2M services; tax-haven PLN 2.5M/500k).

### 2.5 Local & Transaction Taxes

- **Civil Law Transactions Tax (PCC):**
  - Share capital formation / increase (Sp. z o.o. / S.A.): **0.5%**.
  - Unsecured loans (non-VAT-exempt, non-bank): **0.5%** (exempt for shareholder loans to capital companies!).
  - Sale of real estate (secondary market): **2%**. **0% exemption** applies to an individual buyer's **first residential property** (since 31 Aug 2023; confirmed by NSA rulings in 2026 to apply per eligible co-buyer's share). **Standalone 6% rate (Art. 7a PCC Act):** applies to the **6th and subsequent VAT-charged residential units** purchased in one building/plot investment (secondary-market purchases stay at 2%).
  - Sale of movable property / property rights: **2%** / **1%** (exempt if subject to VAT, or transaction value ≤ **PLN 1,000** prior to 3 Nov 2026 / **≤ PLN 3,000 from 3 Nov 2026**, *Dz.U. 2026 poz. 1354*).
  - Filing: **PCC-3** within **14 days** (unless collected by notary).
- **Real Estate Tax (*Podatek od nieruchomości* — post-2025 reform):**
  - Major reform effective **1 Jan 2025** (Act of 19 Nov 2024, Dz.U. 2024 poz. 1757) introduced **autonomous definitions** of *budynek* (building) and *budowla* (structure, closed list in Annex 4 + construction parts of energy/industrial facilities & foundations) directly in the Local Taxes and Fees Act (UPOL), decoupling from Construction Law. Container/silo-type storage objects whose primary technical parameter is capacity are excluded from *budynek* classification.
  - **2026 statutory maximum rates** (actual rates set by each municipality):
    - Residential buildings: **PLN 1.25 / m²** (2025: 1.19)
    - Business buildings: **PLN 35.53 / m²** (2025: 34.00)
    - Business land: **PLN 1.45 / m²** (2025: 1.38)
    - Other land: **PLN 0.77 / m²** (2025: 0.73)
    - Structures (*budowle*, business only): **2%** of initial/depreciable value (unchanged).
  - Corporate filing: **DN-1** by **31 January** each year.
- **Retail Sales Tax (*Podatek od sprzedaży detalicznej*):**
  - Progressive monthly levy on B2C retail turnover exceeding **PLN 17,000,000 / month**:
    - **0.8%** on monthly revenue between PLN 17M and PLN 170M.
    - **1.4%** on monthly revenue above PLN 170M.
  - Form **PSD-1** and payment due by 25th of following month.

### 2.6 Statutory Accounting, Audit & Retention

Legal basis: *Ustawa o rachunkowości* (Accounting Act; consolidated text e.g. Dz.U. 2026 poz. 522). **2025/2026 thresholds were increased by 25%** to implement EU Directive 2023/2775:

| Threshold | Statutory Value (EUR) | 2026 PLN Equivalent | Reference Rule |
| --- | --- | --- | --- |
| **Mandatory Full Books** (JDG, civil/registered/professional partnerships — *Sp. z o.o. / S.A. / PSA always keep full books*) | **€2,500,000** net revenue | **PLN 10,646,500** *(for 2026, from 2025 revenue at NBP `2025-10-01` = `4.2586`)* | Art. 2(1)(2) Accounting Act (up from €2M). |
| **Mandatory Statutory Audit** (meet **≥ 2 of 3** criteria in preceding year; banks/insurers/public-interest always audited) | Assets **≥ €3,125,000**; Net sales (goods & products) **≥ €6,250,000**; Average FTEs **≥ 50** | **PLN 13,208,437.50** assets / **PLN 26,416,875.00** sales *(exact at 31 Dec 2025 NBP rate `4.2267`)* | Art. 64(1)(4) Accounting Act (assets up from €2.5M, sales up from €5M; 50 FTE unchanged). |

- **Annual Financial Statements (*e-Sprawozdania Finansowe*):**
  - Structured **XML** in Polish & PLN, signed with qualified electronic signature / Trusted Profile (*Profil Zaufany*) / e-dowód.
  - **Preparation:** within 3 months of year-end (**31 March**).
  - **Approval:** by shareholders' meeting within 6 months (**30 June**).
  - **Filing:** **KRS** entities upload to **RDF** (*Repozytorium Dokumentów Finansowych*) within **15 days of approval** (latest **15 July** if approved 30 June). Non-KRS CIT entities submit to Head of KAS via `podatki.gov.pl` e-Sprawozdania portal within 15 days of approval.
- **Retention Periods:**
  - **Accounting books & ordinary vouchers:** **5 years** from start of year following the period (Accounting Act Art. 74). Verify tax limitation period (5 years from end of calendar year in which tax payment deadline fell).
  - **KSeF structured invoices:** stored centrally in KSeF for **10 years** from end of year of issue (taxpayer must retain outside KSeF if limitation period runs longer).
  - **Payroll / personnel files:** **10 years** (for hires from 1 Jan 2019, or post-1998 with ZUS OSW/RIA reports); **50 years** for legacy pre-2019 cohorts without RIA election.

### 2.7 E-Invoicing (Mandatory KSeF 2.0) & Fiscalization

- **KSeF 2.0 (*Krajowy System e-Faktur*):**
  - Mandatory structured XML format: **`FA(3)`** logical schema.
  - **Phase-in schedule (2026–2027):**
    - **1 February 2026:** Mandatory **receipt** of structured invoices for covered buyers; mandatory **issuance** for large taxpayers with 2024 VAT-inclusive sales **> PLN 200 million**.
    - **1 April 2026:** Mandatory **issuance** for **all other businesses** (both active VAT taxpayers and VAT-exempt taxpayers on domestic B2B transactions).
    - **Transitional micro-exception (through 31 Dec 2026):** Issuers whose total monthly gross invoice sales do not exceed **PLN 10,000** (and qualifying cash-register receipt-invoices with NIP) may stay outside KSeF until **31 December 2026**. **Expires 1 Jan 2027**, when KSeF becomes universally mandatory for domestic B2B (and fiscal receipts with NIP cease functioning as simplified invoices).
  - **Offline / Outage Modes:** Retain mode indicator, issue/delivery evidence, QR verification codes, upload deadline, and final KSeF acceptance ID. JPK_V7 `(3)` maps non-KSeF rows using `OFF`, `BFK`, or `DI` markers.
  - **Administrative Penalties:** Heavy statutory fines (**up to 100% of VAT amount** on VAT invoices, **or 18.7% of total invoice value** on non-VAT invoices — second statutory limb) have been **deferred via grace-period legislation** (soft landing; administrative sanctions pushed to **1 January 2028** — monitor MF updates closely in 2027).
  - Official portal: [KSeF 2.0 Scope](https://ksef.podatki.gov.pl/informacje-ogolne-ksef-20/zakres-obowiazkowego-ksef/) · [FA(3) Schema](https://ksef.podatki.gov.pl/informacje-ogolne-ksef-20/faktura-ustrukturyzowana-i-struktura-logiczna-fa/)
- **Online Fiscal Cash Registers (*Kasy online*):**
  - Mandatory for **B2C** sales to non-business individuals and flat-rate farmers once annual B2C turnover exceeds **PLN 20,000** (pro-rated for mid-year start; 2-month grace period after exceeding).
  - Mandatory from **PLN 0** (first sale) for listed sectors (hair/beauty, catering/HoReCa, medical/dental, legal/tax advisory, passenger transport/taxis, motor fuels, car repair, tobacco).

---

## 3. Personal Taxes (PIT, ZUS & Wealth)

Legal basis: *Ustawa z dnia 26 lipca 1991 r. o podatku dochodowym od osób fizycznych* (PIT Act) and *Ustawa o systemie ubezpieczeń społecznych*.

### 3.1 Tax Residency & Filing

- **Residency (Art. 3(1a) PIT Act):** Worldwide taxation if individual (1) has a **centre of personal or economic interests** (*ośrodek interesów życiowych*) in Poland, **OR** (2) stays in Poland **> 183 days** in the tax year (subject to DTT tie-breakers).
- **Annual Returns (via *Twój e-PIT* on `podatki.gov.pl`):**
  - Window: **15 February – 30 April** following tax year (**30 April 2027** for 2026 income; balance due same day).
  - Forms: **PIT-37** (employees/contractors via payer), **PIT-36** (sole proprietors on Skala, foreign income, unregistered activity), **PIT-36L** (19% flat business), **PIT-28** (ryczałt / private rental), **PIT-38** (capital gains & crypto), **PIT-39** (real estate disposal), **DSF-1** (solidarity levy).
  - **Joint spousal filing** (*wspólne rozliczenie małżonków*) & **single-parent filing**: available for Skala taxpayers (effectively doubles brackets & tax-free allowance; unavailable if either spouse uses flat 19% or ryczałt on business income, except private rental ryczałt).

### 3.2 PIT Progressive Scale (*Skala podatkowa*, 2026)

| Taxable Income Band (PLN / yr) | Marginal Rate | Formula / Notes |
| --- | --- | --- |
| `0 – 30,000` | **0%** | Tax-free allowance (*kwota wolna* = **PLN 30,000**; tax-reducing amount = **PLN 3,600 / yr**, or **PLN 300 / mo** with `PIT-2`). |
| `30,000.01 – 120,000` | **12%** | `12% × base − PLN 3,600` (max **PLN 10,800** at PLN 120,000). |
| `> 120,000` | **32%** | `PLN 10,800 + 32% × (base − PLN 120,000)`. |
| **Solidarity Levy** (*Danina solidarnościowa*) | **+4%** | On combined qualifying annual income (Skala, PIT-36L, PIT-38, IP Box, CFC) exceeding **PLN 1,000,000** (**DSF-1** due 30 April). |

- **PIT-0 Exemptions (shared cap of PLN 85,528 / yr across all 4 reliefs):**
  - **Youth relief (*Ulga dla młodych*, < 26 yrs):** Employment, mandate (*zlecenie*), graduate internships, student placements (up to PLN 85,528 gross/yr).
  - **Return relief (*Ulga na powrót*):** Individuals moving tax residency to Poland after ≥3 years abroad — **PLN 85,528 / yr × 4 consecutive tax years** (covers employment, *zlecenie*, and business income under Skala/Liniowy/Ryczałt).
  - **Family 4+ relief (*Ulga dla rodzin 4+*):** Parents raising ≥4 children (PLN 85,528 per parent).
  - **Working seniors relief (*Ulga dla pracujących seniorów*):** Eligible retirees deferring pension receipt.
- **Child Relief (*Ulga prorodzinna*, Art. 27f PIT Act):** Annual tax credit deducted from Skala PIT tax — **1st child:** **PLN 1,112.04**, **2nd child:** **PLN 1,112.04**, **3rd child:** **PLN 2,000.04**, **4th+ child:** **PLN 2,700.00** (income cap PLN 112,000 married/single parent or PLN 56,000 single for 1 child only; refundable portion capped at paid ZUS/health).
- **Note:** Employee health contribution (9%) is **not** tax-deductible under Skala.

### 3.3 Self-Employed / Sole Proprietors (*JDG* — 3 Tax Forms)

| Tax Form | Rate(s) | Cost Deduction | 2026 Health Contribution (*Składka zdrowotna*) |
| --- | --- | --- | --- |
| **Skala podatkowa** (`PIT-36`) | 0% / 12% / 32% (kwota wolna PLN 30,000) | Yes (full actual business costs) | **9% of net income** (min **PLN 419.94 / mo** in Jan 2026 [prior health year, 9% × PLN 4,666]; **PLN 432.54 / mo** from Feb 2026 [9% × PLN 4,806]; **PLN 445.50 / mo** enacted 2027; **not deductible**). |
| **Podatek liniowy** (`PIT-36L`) | **19% flat** (no kwota wolna, no joint filing) | Yes (full actual business costs) | **4.9% of net income** (min **PLN 419.94 / mo** Jan 2026; **PLN 432.54 / mo** from Feb 2026; **PLN 445.50 / mo** enacted 2027). **Deductible / expensible up to PLN 14,100 / yr in 2026** *(rises to PLN 15,100 in 2027)*. |
| **Ryczałt ewidencjonowany** (`PIT-28`) | **2%–17%** on **gross revenue** (e.g. **12%** IT/software, **8.5%** general services / rental up to PLN 100k then 12.5%, **14%** architects/engineers, **15%** B2B advisory/marketing, **17%** liberal professions, **3%** trade/gastronomy) | No costs; revenue cap **€2,000,000** (2026/2027 threshold maintained after presidential veto of proposed €250k cut) | **3 fixed bands** (9% × % of GUS Q4 2025 enterprise-sector avg wage **PLN 9,228.64**):<br>• Revenue ≤ PLN 60k/yr: **PLN 498.35 / mo** (60% base = 5,537.18)<br>• Revenue PLN 60k–300k/yr: **PLN 830.58 / mo** (100% base = 9,228.64)<br>• Revenue > PLN 300k/yr: **PLN 1,495.04 / mo** (180% base = 16,611.55)<br>**50% of paid health contribution deductible from revenue.** |

#### 2026 Entrepreneur ZUS Social Contributions (Monthly PLN)

*(Note: proposed health-contribution overhaul was vetoed in 2025, so the 9% / 4.9% / 3-band ryczałt system remains in force in 2026. Minimum wage 2026 = **PLN 4,806.00**; forecast average wage 2026 = **PLN 9,420.00**.)*

| ZUS Stage / Scheme | Duration / Eligibility | Social Base (2026) | Pension (19.52%) | Disability (8.00%) | Sickness* (2.45%) | Accident** (1.67%) | FP + FS (2.45%) | Total w/ Sickness | Total w/o Sickness |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Ulga na start** | First **6 full months** | Exempt | — | — | — | — | — | **PLN 0.00** | **PLN 0.00** *(health only)* |
| **Preferencyjny ZUS** | Next **24 months** | **PLN 1,441.80** (30% min wage) | 281.44 | 115.34 | 35.32 | 24.08 | 0.00 | **PLN 456.18** | **PLN 420.86** |
| **Mały ZUS Plus** | Up to 36/60 mos (prior-yr rev ≤ PLN 120k) | Income-based (`1,441.80 – 5,652.00`) | Variable | Variable | Variable | Variable | Variable | `456.18 – 1,926.76` | Variable |
| **Duży ZUS** (Full) | After reliefs expire | **PLN 5,652.00** (60% avg wage) | 1,103.27 | 452.16 | 138.47 | 94.39 | 138.47 | **PLN 1,926.76** | **PLN 1,788.29** |

\* Sickness insurance is **voluntary** for entrepreneurs. \*\* Default accident rate `1.67%` for ≤9 insured persons. Add health contribution separately.
*ZUS deadlines:* **5th** (budget units), **15th** (legal persons, e.g. Sp. z o.o.), **20th** (other payers, e.g. JDG).

### 3.4 Employment & Payroll Social Security (2026)

| Key Parameter | 2026 Value | Enacted 2027 Value |
| --- | --- | --- |
| **Statutory Minimum Wage** (full-time *Umowa o pracę*) | **PLN 4,806.00 / mo** (Dz.U. 2025 poz. 1242) | **PLN 4,950.00 / mo** (from 1 Jan 2027) |
| **Minimum Hourly Rate** (qualifying civil contracts *zlecenie*) | **PLN 31.40 / hr** | **PLN 32.30 / hr** (from 1 Jan 2027) |
| **Forecast Average Wage** (*Prognozowane przeciętne wynagrodzenie*) | **PLN 9,420.00 / mo** | **PLN 10,033.00 / mo** *(full ZUS base 60%: **PLN 6,019.80**)* |
| **30× Annual Pension & Disability Cap** | **PLN 282,600.00 / yr** (M.P. 2025 poz. 1206) | **PLN 300,990.00 / yr** *(min health 9% × 4,950 = **PLN 445.50**)* |
| **Employee KUP** (flat work expense deduction) | **PLN 250 / mo** (PLN 3,000/yr; max 4,500 multi-job) · **PLN 300 / mo** commuter (PLN 3,600/yr; max 5,400 multi-job) | — |
| **Wage payment deadline** | Monthly in arrears by **10th of next month** | — |
| **Annual leave** | **20 days** (<10 yrs qualifying service) / **26 days** (≥10 yrs) | — |
| **Employer-paid sick leave** | First **33 days/yr** (80% pay, 100% accident/pregnancy); **14 days/yr** if age >50 from following year; ZUS pays thereafter | — |

#### Mandatory Payroll Contribution Rates (Employment Contract — *Umowa o pracę*)

| Contribution | Employee Share | Employer Share | Cap / Condition |
| --- | --- | --- | --- |
| **Pension** (*emerytalne*) | **9.76%** | **9.76%** | **30× cap: PLN 282,600 / yr** |
| **Disability** (*rentowe*) | **1.50%** | **6.50%** | **30× cap: PLN 282,600 / yr** |
| **Sickness** (*chorobowe*) | **2.45%** | — | Uncapped |
| **Accident** (*wypadkowe*) | — | **1.67%** *(default ≤9 staff; 0.67%–3.33% risk-rated >9 staff)* | Uncapped |
| **Labour Fund + Solidarity Fund** (*FP + FS*) | — | **2.45%** *(1.00% FP + 1.45% FS)* | Exempt below min wage or over 55F/60M |
| **Guaranteed Employee Benefits Fund** (*FGŚP*) | — | **0.10%** | Exempt over 55F/60M |
| **Total Social ZUS** | **13.71%** | **20.48%** *(standard ≤9 staff)* | — |
| **Health Insurance** (*NFZ zdrowotne*) | **9.00%** *(of gross − 13.71% social ZUS)* | — | Uncapped; non-deductible |
| **PPK** (*Pracownicze Plany Kapitałowe*, auto-enrol 18–55, opt-out allowed) | **2.00%** basic *(up to +2.00% extra)* | **1.50%** basic *(up to +2.50% extra)* | Employer share = taxable PIT income only (no ZUS) |

#### Payroll & Employer Reporting Forms & Deadlines
- **ZUS ZUA:** Employee registration within **7 days** of starting work.
- **ZUS DRA / RCA / RSA:** Monthly aggregate & person-level social/health reports + payment due **15th** of next month (legal persons) / **20th** (other payers / JDG); electronic interchange via **ZUS PUE / Płatnik `KEDU` XML** format.
- **Civil-Law Contracts:**
  - ***Umowa zlecenie* (mandate):** Subject to minimum hourly floor (**PLN 31.40 / hr** in 2026; **PLN 32.30 / hr** in 2027) and full ZUS (optional sickness) unless covered by another title ≥ min wage. **Students/pupils under age 26:** fully exempt from ZUS & health (and PIT up to PLN 85,528).
  - ***Umowa o dzieło* (specific-task contract):** No ZUS (must be reported on **RUD** within 7 days to ZUS) unless concluded with own employer; flat **20%** KUP (or **50%** KUP for qualifying creative IP up to PLN 120,000/yr cap).
- **PIT-4R:** Annual payer summary of withheld PIT advances — electronic by **31 Jan** (for 2026: **1 Feb 2027**, Monday).
- **PIT-11:** Annual employee income statement — to Tax Office by **31 Jan** (**1 Feb 2027**); to employee by **28 Feb** (**1 Mar 2027**).

### 3.5 Investments, Capital Gains, Crypto & Retirement Wrappers

- **Belka Tax (*Podatek Belki*):** **19% flat** on:
  - Dividends, bank deposit interest, bonds (withheld at source by Polish payer/broker).
  - Capital gains on shares, ETFs, derivatives (**PIT-38**, due 30 April; 5-year loss carry-forward within capital-gains basket, up to 50%/yr or PLN 5M one-off).
  - **Cryptocurrencies:** **19% flat** (**PIT-38**). Crypto-to-crypto swaps are tax-neutral; only disposal for fiat, goods, services, or settling liabilities is taxable. Acquisition costs roll forward indefinitely (cannot offset against stocks/shares).
- **Private Real Estate Sale:** **19%** on gain (**PIT-39**), **fully exempt after 5 calendar years** measured from end of acquisition year (or exempt if reinvested in own residential housing within 3 years).
- **Private Rental Income:** Mandatory **ryczałt** — **8.5%** up to **PLN 100,000 / yr** (PLN 200,000 jointly for spouses), **12.5%** above.
- **Tax-Advantaged Retirement Wrappers (2026 Limits):**
  - **IKE:** **PLN 28,260** annual deposit cap (3× forecast avg wage). Exempt from 19% Belka tax on withdrawal after age 60.
  - **IKZE:** **PLN 11,304** standard / **PLN 16,956** for JDG (1.2× / 1.8× forecast avg wage). Deposits deductible from PIT taxable base; flat **10%** exit tax after age 65.
- **EU DAC8 / CARF Crypto Reporting (Enacted in Poland):**
  - Polish implementing act (amending Act on Exchange of Tax Information) entered into force **18 March 2026**.
  - **Data collection active from 1 January 2026** (CASPs/exchanges track identity, fiat trades, crypto swaps, and external wallet transfers).
  - **First reporting deadline:** **30 June 2027** to KAS (EU automatic exchange by **30 September 2027**), cross-checked against **PIT-38**.

### 3.6 Wealth, Inheritance & Gift Tax (IHT)

- **Net Wealth Tax:** **None** in Poland.
- **Inheritance & Gift Tax (*Podatek od spadków i darowizn*):**
  - **Group 0 (immediate family — spouse, children, grandchildren, parents, grandparents, siblings, stepchildren, stepparents):** **100% unlimited exemption** if reported on **`SD-Z2` within 6 months** of receipt (or court inheritance decree / APD registration), **and** cash gifts > free allowance are transferred via bank/postal account (no cash!). *(2025/2026 rule permits reinstatement of missed 6-month deadline where late filing was without taxpayer fault.)*
  - **5-year tax-free allowances (per donor):** Group I: **PLN 36,120** (3% / 5% / 7%) · Group II: **PLN 27,090** (7% / 9% / 12%) · Group III: **PLN 5,733** (12% / 16% / 20%). Excess reported on **SD-3** within 1 month.

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 Parameter Table — `PlCountryFinanceHandler`

| Config Key | Value / Specification |
| --- | --- |
| `countryCode` / `currency` | `'PL'` / `'PLN'` (precision: 2 dp for money & ZUS; full-PLN rounding for PIT base, PIT advance, and VAT declaration boxes) |
| `identifierValidators.nip` | `/^\d{10}$/` + mod-11 weights `[6,5,7,2,3,4,5,6,7]`, reject `rem === 10` |
| `identifierValidators.euVat` | `/^PL\d{10}$/` + strip `PL` + NIP mod-11 |
| `identifierValidators.euSmeVat` | `/^PL\d{10}-EX$/` + strip `PL`/`-EX` + NIP mod-11 |
| `identifierValidators.regon` | `/^\d{9}$/` (weights `[8,9,2,3,4,5,6,7]`, `10→0`) or `/^\d{14}$/` (REGON-9 + weights `[2,4,8,5,0,9,7,3,6,1,2,4,8]`, `10→0`) |
| `identifierValidators.krs` | `/^\d{10}$/` |
| `identifierValidators.pesel` | `/^\d{11}$/` + century-offset date check + mod-10 weights `[1,3,7,9,1,3,7,9,1,3]` |
| `vatRates` | `{ standard: 0.23, reduced: 0.08, superReduced: 0.05, zero: 0.00, exempt: 'zw', outOfScope: 'np' }` |
| `vatThresholds.subjectiveExempt2026` | `240_000` PLN (pro-rated mid-year; was `200_000` pre-2026) |
| `vatThresholds.euSmeCapEur` | `100_000` EUR |
| `vatThresholds.mppAndWhiteListGross` | `15_000` PLN (Annex 15 MPP mandatory; White List PIT/CIT sanction active in 2026, repealed 2027) |
| `citRates` | `{ standard: 0.19, small: 0.09, estonianSmall: 0.10, estonianStandard: 0.20, minimumCit: 0.10, ipBox: 0.05, dividendWht: 0.19, interestRoyaltyWht: 0.20 }` |
| `citThresholds2026` | `{ smallPriorGrossPln: 8_517_000, smallCurrentNetPln: 8_431_000, small2027PriorGrossPln: 8_754_000, whtPayRefundPln: 2_000_000, pillarTwoEur: 750_000_000 }` |
| `accountingThresholds2026` | `{ fullBooksNetRevEur: 2_500_000, fullBooks2026Pln: 10_646_500, auditAssetsEur: 3_125_000, auditAssets2026Pln: 13_208_437.50, auditSalesEur: 6_250_000, auditSales2026Pln: 26_416_875.00, auditNbp20251231: 4.2267, auditFte: 50 }` |
| `pitScale2026` | `{ taxFree: 30_000, reducingAmountAnnual: 3_600, reducingAmountMonthly: 300, band1Max: 120_000, rate1: 0.12, rate2: 0.32, flatBusiness: 0.19, solidarityThreshold: 1_000_000, solidarityRate: 0.04, pit0Cap: 85_528 }` |
| `zusEmployee2026` | `{ pension: 0.0976, disability: 0.0150, sickness: 0.0245, totalSocial: 0.1371, health: 0.09, annualPensionCap: 282_600, ppkDefault: 0.02 }` |
| `zusEmployer2026` | `{ pension: 0.0976, disability: 0.0650, accidentDefault: 0.0167, fpFs: 0.0245, fgsp: 0.0010, totalDefault: 0.2048, ppkDefault: 0.015 }` |
| `zusEntrepreneur2026` | `{ minWage: 4_806.00, avgWageForecast: 9_420.00, gusQ42025Wage: 9_228.64, prefBase: 1_441.80, prefTotalWithSick: 456.18, fullBase: 5_652.00, fullTotalWithSick: 1_926.76, fullTotalNoSick: 1_788.29, healthMinJan2026: 419.94, healthMin: 432.54, liniowyHealthCap: 14_100, ryczaltHealth: [498.35, 830.58, 1_495.04], y2027: { avgWage: 10_033, cap30x: 300_990, fullBase: 6_019.80, healthMin: 445.50, minWage: 4_950, minHourly: 32.30 } }` |
| `fxProvider` | **NBP Web API** — `https://api.nbp.pl/api/exchangerates/rates/a/{iso}/{date}/?format=json` (last published business day strictly prior to tax point / invoice date; fallback walk back over weekends/Polish holidays). |
| `exportDialects.jpkV7` | **`JPK_V7M (3)`** (`http://crd.gov.pl/wzor/2025/12/19/14090/`) / **`JPK_V7K (3)`** (`http://crd.gov.pl/wzor/2025/12/19/14089/`) XML (schema v3 from Feb 2026). Emit `NrKSeF` when present, else mandatory `OFF`/`BFK`/`DI` marker, deposit-return (`system kaucyjny`) fields, `GTU_*`, and procedure flags (`TP`, `MPP`, etc.). Plus on-demand **`JPK_FA`**, **`JPK_MAG`**, **`JPK_WB`** and **ZUS `KEDU` XML** exports. |
| `exportDialects.ksef` | **KSeF 2.0 `FA(3)`** structured XML (mandatory from 1 Feb 2026 >PLN 200M / 1 Apr 2026 all; micro ≤PLN 10k/mo until 31 Dec 2026). Store `ksefNumber`, `issueTimestamp`, `acquisitionTimestamp`, UPO acknowledgement, and offline QR metadata. |
| `exportDialects.jpkCit` | **`JPK_KR_PD`** (annual general ledger + tax tags; Phase 2 live for 2026 monthly-VAT CIT companies, due **Monday 2 Aug 2027**; PIT `JPK_PKPIR`/`JPK_EWP` due **30 Apr 2027**). Defer `JPK_ST_KR` through 2028 tax years. |
| `exportDialects.eSprawozdania` | MF **XML** (`JednostkaInna` / `JednostkaMala` / `JednostkaMikro`) for RDF/KRS submission within 15 days of approval. |

### 4.2 Worked 2026 Demo Scenario — Polish Sp. z o.o.

**Assumptions:**
- Entity: Polish *Spółka z o.o.* (calendar year 2026, active VAT taxpayer filing monthly `JPK_V7M (3)`, KSeF 2.0 mandatory from 1 Apr 2026, ≤9 insured persons → standard accident rate `1.67%`).
- 1 full-time domestic employee (*Umowa o pracę*): gross **PLN 12,000.00 / mo** (**PLN 144,000.00 / yr**), age ≥26, standard local `KUP` **PLN 250 / mo**, `PIT-2` submitted (`−PLN 300 / mo`), PPK opted out *(optional PPK noted separately)*.
- Pre-tax operating profit: **PLN 400,000.00** (e.g., domestic B2B revenue **PLN 650,000.00 net** + 23% VAT **PLN 149,500.00**; payroll cost **PLN 173,491.20**; other domestic 23%-VAT operating expenses **PLN 76,508.80 net** + 23% VAT **PLN 17,597.02** → profit `650,000.00 − 173,491.20 − 76,508.80 = 400,000.00`).
- Shareholder: 1 Polish resident natural person taking 100% profit as dividend.

#### Step 1 — Employee Payroll (ZUS + Health + PIT)

*(30× pension cap of PLN 282,600 is not reached since annual gross = PLN 144,000.)*

| Line Item | Monthly (Months 1–11) | Month 12 (Threshold Split) | Annual Total (2026) |
| --- | --- | --- | --- |
| **Gross Salary** | 12,000.00 | 12,000.00 | **144,000.00** |
| Employee Pension (9.76%) | −1,171.20 | −1,171.20 | −14,054.40 |
| Employee Disability (1.50%) | −180.00 | −180.00 | −2,160.00 |
| Employee Sickness (2.45%) | −294.00 | −294.00 | −3,528.00 |
| **Total Employee Social ZUS (13.71%)** | **−1,645.20** | **−1,645.20** | **−19,742.40** |
| Health Base (`Gross − 13.71%`) | 10,354.80 | 10,354.80 | 124,257.60 |
| **Health Contribution (9.00%)** | **−931.93** | **−931.93** | **−11,183.16** |
| KUP deduction (standard local) | −250.00 | −250.00 | −3,000.00 |
| PIT Base (rounded to full PLN) | 10,105 | 10,105 *(cum. 121,260)* | 121,258 *(exact annual)* |
| **PIT Advance Withheld** *(rounded PLN)* | **−913** | **−1,165**\* | **−11,208** *(annual due: 11,203 → **PLN 5 refund**)* |
| **Net Take-Home Pay** | **8,509.87** | **8,257.87** | **101,866.44** |

\* Month 12 crosses PLN 120,000: cumulative after Month 11 = `11 × 10,105 = 111,155`. So `8,845 × 12% = 1,061.40` + `1,260 × 32% = 403.20` − `300.00` = `1,164.60 → 1,165 PLN`.

#### Step 2 — Employer Cost (Employer ZUS 20.48%)

| Line Item | Monthly | Annual Total (2026) |
| --- | --- | --- |
| Gross Salary | 12,000.00 | 144,000.00 |
| Employer Pension (9.76%) | 1,171.20 | 14,054.40 |
| Employer Disability (6.50%) | 780.00 | 9,360.00 |
| Employer Accident (1.67% default) | 200.40 | 2,404.80 |
| FP + FS (2.45%) | 294.00 | 3,528.00 |
| FGŚP (0.10%) | 12.00 | 144.00 |
| **Total Employer ZUS (20.48%)** | **2,457.60** | **29,491.20** |
| **Total Cost to Company** | **14,457.60** | **173,491.20** |

*(Optional if employee stayed in PPK: employee `2%` = PLN 240.00/mo / PLN 2,880/yr; employer `1.5%` = PLN 180.00/mo / PLN 2,160/yr, adding ~PLN 21.60/mo to employee PIT base at 12%.)*

#### Step 3 — VAT 23% Summary (`JPK_V7M (3)`)

| VAT Position | Net Base (PLN) | VAT @ 23% (PLN) | Gross (PLN) |
| --- | --- | --- | --- |
| Output VAT (Domestic B2B sales via KSeF FA(3)) | 650,000.00 | +149,500.00 | 799,500.00 |
| Input VAT (Deductible domestic costs) | 76,508.80 | −17,597.02 | 94,105.82 |
| **Net VAT Payable** *(rounded to full PLN)* | — | **131,903.00** | — |

#### Step 4 — Corporate Profit & Dividend Extraction Comparison (Profit = PLN 400,000.00)

| Metric | Classical CIT **9%** (Small/Startup) | Classical CIT **19%** (Standard) | Estonian CIT **10%** (Small/Startup) | Estonian CIT **20%** (Standard) |
| --- | --- | --- | --- | --- |
| Pre-tax Profit | 400,000.00 | 400,000.00 | 400,000.00 | 400,000.00 |
| Company CIT | **36,000.00** | **76,000.00** | **40,000.00** *(on dist.)* | **80,000.00** *(on dist.)* |
| Distributable Dividend | 364,000.00 | 324,000.00 | 400,000.00 *(gross base)* | 400,000.00 *(gross base)* |
| Shareholder Dividend PIT (19%) | **69,160.00** | **61,560.00** | **40,000.00** *(76,000 − 90%×40,000)* | **20,000.00** *(76,000 − 70%×80,000)* |
| **Total CIT + Dividend Tax** | **105,160.00** | **137,560.00** | **80,000.00** | **100,000.00** |
| **Effective Combined Rate** | **26.29%** | **34.39%** | **20.00%** | **25.00%** |
| **Net Cash to Shareholder** | **294,840.00** | **262,440.00** | **320,000.00** | **300,000.00** |

> **Estonian CIT eligibility caveat (Art. 28j):** This 1-employee demo qualifies for Estonian CIT **only** as a **year-1 small taxpayer (1 FTE)** or a **startup (years 1–3 exempt)**. An established non-startup entity must employ **≥3 non-shareholder FTEs for ≥300 days/yr** (or spend ≥3× avg enterprise wage = **PLN 26,563.83/mo** on civil contracts; from 2027 a mix of employment + civil contracts is allowed).

---

## 5. Official Sources & Verification Date

- **Verification Date:** `2026-12-20`
- **Existing Repository Skill Files:**
  - [SKILL.md](../../platform-skills/finance-accounting-pl/SKILL.md) (reviewed 2026-12-07)
  - [employment.md](../../platform-skills/finance-accounting-pl/employment.md) (reviewed 2026-12-07)
- **Ministry of Finance / KAS (`podatki.gov.pl` & `ksef.podatki.gov.pl`):**
  - VAT Overview & Calendar: `https://www.podatki.gov.pl/podatki-firmowe/vat/informacje-podstawowe`
  - JPK_VAT Downloads (`JPK_V7M (3)` / `JPK_V7K (3)`): `https://www.podatki.gov.pl/podatki-firmowe/jednolity-plik-kontrolny/jpk_vat-z-deklaracja/pliki-do-pobrania`
  - JPK_VAT Brochure (effective 1 Feb 2026): `https://podatki.gov.pl/media/wgbkrejs/broszura-jpk_vat-z-deklaracj%C4%85-od-1-lutego-2026-r.pdf`
  - JPK_PD (JPK_CIT) Q&A & Rollout: `https://www.podatki.gov.pl/podatki-firmowe/jednolity-plik-kontrolny/jpk_pd/pytania-i-odpowiedzi-jpk_pd`
  - KSeF 2.0 Scope & Mandatory Dates: `https://ksef.podatki.gov.pl/informacje-ogolne-ksef-20/zakres-obowiazkowego-ksef/`
  - KSeF 2.0 FA(3) Structured Invoice Schema: `https://ksef.podatki.gov.pl/informacje-ogolne-ksef-20/faktura-ustrukturyzowana-i-struktura-logiczna-fa/`
  - KSeF Numbers & JPK Markers: `https://ksef.podatki.gov.pl/informacje-ogolne-ksef-20/numer-ksef-i-zbiorczy-identyfikator/`
  - VAT White List Search: `https://www.podatki.gov.pl/wykaz-podatnikow-vat-wyszukiwarka`
  - Twój e-PIT & Annual Returns: `https://www.podatki.gov.pl/pit/twoj-e-pit/`
  - e-Sprawozdania Finansowe: `https://www.podatki.gov.pl/e-sprawozdania-finansowe/`
  - Estonian CIT (*Ryczałt od dochodów spółek*): `https://www.podatki.gov.pl/cit/`
  - Inheritance & Gift Tax (SD-Z2 / SD-3): `https://www.podatki.gov.pl/pcc-sd/`
- **ZUS (Social Insurance Institution):**
  - Contribution Rates: `https://www.zus.pl/firmy/rozliczenia-z-zus/skladki-na-ubezpieczenia/spoleczne`
  - Filing & Payment Deadlines: `https://www.zus.pl/firmy/rozliczenia-z-zus/dokumenty-rozliczeniowe/termin-skladania-dokumentow-i-oplacania-skladek`
  - Document Corrections: `https://www.zus.pl/firmy/rozliczenia-z-zus/dokumenty-rozliczeniowe/korekta-dokumentow`
- **Legislation (`eli.gov.pl` / ISAP & Government):**
  - Accounting Act (consolidated text): `https://eli.gov.pl/api/acts/DU/2026/522/text.pdf`
  - 2026 Minimum Wage Regulation (PLN 4,806 / PLN 31.40): `https://eli.gov.pl/api/acts/DU/2025/1242/text.pdf`
  - 2026 ZUS 30× Pension Cap Notice (PLN 282,600): Monitor Polski 2025, poz. 1206
  - Real Estate Tax Reform (Act of 19 Nov 2024): Dz.U. 2024, poz. 1757
  - Business & CEIDG Guides: `https://www.biznes.gov.pl`
  - Labour Ministry Personnel Record Retention: `https://www.gov.pl/web/rodzina/akta-osobowe`
  - NBP Exchange Rate API: `https://api.nbp.pl/`

---

## Independent Grok 4.7 Review Verification (2026-12-20)

All findings from the independent Grok 4.7 adversarial review were verified and incorporated into this dossier:
- Checksums fixed and verified mathematically: PESEL `90010112349` (mod-10 check `9`), REGON-9 `012345675` (mod-11 check `5`), REGON-14 `01234567500015` (mod-11 check `5`).
- `JPK_V7M(3)` (`.../14090/`) and `JPK_V7K(3)` (`.../14089/`) namespaces corrected; `system kaucyjny`, KAS on-demand `JPK_FA`/`JPK_MAG`/`JPK_WB`, and ZUS `KEDU` export notes added.
- PCC 6% standalone Art. 7a rule (6th+ VAT-charged residential unit in one building/plot) and PLN 3,000 movable-property exemption (from 3 Nov 2026, Dz.U. 2026 poz. 1354) corrected.
- Phase 2 `JPK_KR_PD` deadline shifted to Monday **2 August 2027** (Art. 12 § 5 Ordynacja); PIT `JPK_PKPIR`/`JPK_EWP` **30 April 2027** deadline noted.
- Estonian CIT Art. 28j employment thresholds (incl. PLN 26,563.83/mo civil-contract test and 2027 mixed-contract rule) clarified and applied as a caveat to the 1-employee demo.
- Missing regimes and enacted 2027 parameters added: Child relief Art. 27f, civil contracts (*zlecenie*/*dzieło*), PSH 95% exemption, Art. 15c debt-financing cap, 19% diverted-profits tax, real-estate company WHT & TP/TPR, 2027 White List cash/ZAW-NR/30% MPP nuances, KSeF 18.7% second fine limb, Jan 2026 health floor PLN 419.94, 2027 ZUS parameters (`10,033` / `300,990` / `6,019.80` / `445.50`), and exact 31 Dec 2025 NBP `4.2267` audit thresholds (`PLN 13,208,437.50` / `PLN 26,416,875.00`).
