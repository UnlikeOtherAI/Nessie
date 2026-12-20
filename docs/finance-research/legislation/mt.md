# Malta (MT) — 2026 Commercial & Personal Financial and Tax Legislation Dossier

> **Prepared for:** Nessie CFO & Finance (`MtCountryFinanceHandler`)
> **Verification date:** 20 December 2026
> **Legislative baseline:** Income Tax Act (Cap. 123), Income Tax Management Act (Cap. 372), Value Added Tax Act (Cap. 406), Duty on Documents and Transfers Act (Cap. 364), Companies Act (Cap. 386), Social Security Act (Cap. 318), Employment and Industrial Relations Act (Cap. 452), **Budget 2025 & Budget 2026 measures**, **LN 188 of 2025** (Final Income Tax Without Imputation 15% regime), **LN 139 of 2025** (S.L. 372.33 audit exemption rules), **LN 20 of 2026** (S.L. 123.219 Highly Skilled Individuals Rules), **Act III of 2026** (qualifying child, 175% R&D&I, care-home deduction), **LN 39 of 2026** (CSRD), **LN 48 of 2026** (Pillar Two filing relief), **Act No. I of 2026 & LN 61 of 2026** (EU Directive 2023/2775 thresholds), **LN 84/2026 & LN 86/2026** (gaming tax & gambling VAT eff. 1 Oct 2026), **LN 162 of 2026** (DAC8 crypto reporting, S.L. 123.127), and **LN 195 of 2026** (Individual Tax Programme effective 1 Jan 2027).
> **Existing country skill references:** [SKILL.md](../../platform-skills/finance-accounting-mt/SKILL.md) · [employment.md](../../platform-skills/finance-accounting-mt/employment.md)

Where a rule changed in 2025/2026 (e.g., unified €35,000 Article 11 VAT threshold, EU SME €100k scheme, FITWI 15% option, Budget 2026 family PIT bands, LN 20/2026 unified Highly Skilled Individuals regime, DAC8 from 1 Jan 2026) or transitions on **1 January 2027** (Individual Tax Programme under LN 195 of 2026), exact effective dates and statutory citations are stated.

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Field | Value / Specification |
| --- | --- |
| **ISO 3166-1 alpha-2 / alpha-3** | `MT` / `MLT` (EU Member State, Eurozone) |
| **Currency** | Euro (`EUR`, `€`, minor unit 2 decimals) |
| **Personal tax year (PIT)** | Calendar year: `1 January – 31 December` (basis year *T*; Year of Assessment *T+1*) |
| **Corporate tax year (CIT)** | Company accounting period (max 12 months; default calendar year; non-calendar FYEs permitted) |
| **Tax & customs authority** | **Malta Tax and Customs Administration (MTCA)** *(formerly Office of the Commissioner for Revenue / CFR; `cfr.gov.mt` redirects to `mtca.gov.mt`)* — <https://mtca.gov.mt/> |
| **Mandatory e-filing portal** | **MTCA eServices** (`servizz.gov.mt` / e-ID login; VAT, FSS, CIT, Personal Self-Assessment) — <https://mtca.gov.mt/1/top-level-menu-bar/eservices/vat> |
| **Company registry** | **Malta Business Registry (MBR)** — <https://mbr.mt/> (BAROS portal) |
| **Social security authority** | **Department of Social Security (DSS)** — <https://socialsecurity.gov.mt/> *(contributions collected via MTCA FSS)* |
| **Employment & labour regulators** | **Jobsplus** (engagement/termination forms) — <https://jobsplus.gov.mt/> · **Department for Industrial and Employment Relations (DIER)** — <https://dier.gov.mt/> |
| **Financial & crypto regulator** | **Malta Financial Services Authority (MFSA)** — <https://www.mfsa.mt/> |
| **EU VAT ID format** | `MT` + 8 digits (often printed with hyphen as `MT1234-5678`); last 2 digits are a weighted **mod-37** check digit |
| **EU VAT regex (exact)** | `^MT[1-9]\d{7}$` *(strict)* / `^MT\d{8}$` *(permissive structural match; strip spaces/hyphens before validating + mod-37 check)* |
| **EU SME Cross-Border VAT ID** | Same base number with **`EX` suffix** allocated under Art. 11A VAT Act (e.g., `MT12345678EX` / SME EX ID per EU SME portal) |
| **Tax Registration Number (TIN)** | **9 numeric digits** for companies, bodies of persons, and non-Maltese individuals without a Maltese ID card |
| **TIN regex (companies / expats)** | `^\d{9}$` |
| **MBR Company Registration Number** | Prefix letter (`C` for limited liability companies; other prefixes e.g. `P` partnerships, `E` European companies, `F` overseas branches) + sequential numeric ID (1–6 digits; e.g., `C12345`, `C109876`) |
| **MBR Company Number regex** | `^C\d{1,6}$` *(limited liability companies; general entity regex: `^[A-Z]\d{1,6}$`)* |
| **Maltese ID Card / Resident TIN / SSN** | 7 digits + 1 letter (`M`, `G`, `L`, `H`, `A`, `P`, `B`, `Z` etc.; e.g., `1234567M`). Since Oct 2016, permanent ID cards (`M`, `L`, `G`, `H`) double as **both TIN and Social Security Number (SSN)** |
| **Maltese ID Card regex** | `^\d{7}[A-Za-z]$` *(often unpadded 1–7 digits on legacy paper cards; normalize with zero-padding to 7 digits)* |
| **Social Security Number (SSN / NI)** | Maltese citizens/permanent residents (`M`/`L`/`G`/`H`): identical to **ID Card number**. Non-Maltese / `A`-series residence card holders: distinct **DSS-issued SSN**, issued automatically post-July 2025 upon Jobsplus engagement submission |
| **IBAN format** | `MT` + 2 check digits + 4-char BIC bank code + 5-digit sort code + 18-char account (`^MT\d{2}[A-Z]{4}\d{5}[A-Z0-9]{18}$`, **31 chars**) |
| **Default VAT FX source** | **European Central Bank (ECB)** reference exchange rate (or Central Bank of Malta / MTCA-published rate) applicable on the date the tax becomes chargeable |

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporation Tax (CIT) — 2026 Rates & Dual-Track Regimes

Since basis year 2024 (Year of Assessment 2025), Malta operates a **dual-track corporate tax system**: the traditional **Full Imputation System** (35% headline with shareholder refunds) alongside the **Optional Final Income Tax Without Imputation (FITWI)** 15% flat regime introduced by **Legal Notice 188 of 2025**.

| Regime / Feature | 2026 Rate / Rule | Statutory Basis & Mechanics |
| --- | --- | --- |
| **Headline Corporate Tax Rate** | **35%** | Income Tax Act (Cap. 123). Applies to worldwide income of companies incorporated in Malta, and Malta-source + remitted foreign income of foreign-incorporated companies managed & controlled in Malta. |
| **Full Imputation System — Shareholder Credits** | **100% imputation credit** | Tax paid by the company is fully imputed to shareholders on distribution; prevents economic double taxation (0% additional Maltese tax on domestic/foreign shareholders upon dividend distribution). |
| **Trading Profits Refund (6/7ths)** | **5.0% effective tax** | Shareholders registered with MTCA claim a refund of **6/7ths** of the 35% Malta tax paid on trading profits allocated to the **Maltese Taxed Account (MTA)** or **Foreign Income Account (FIA)**: `35% − (6/7 × 35%) = 5%`. |
| **Passive Interest & Royalties Refund (5/7ths)** | **10.0% effective tax** | Applies to passive interest and royalty income (not actively derived from trade): `35% − (5/7 × 35%) = 10%`. |
| **Treaty / Double-Tax Relief Refund (2/3rds)** | **11.67% effective (or lower)** | Applies to profits allocated to the FIA where the company has claimed double taxation relief (treaty relief, unilateral relief, or FRFTC): shareholder claims **2/3rds** of Malta tax paid (max 2/3rds of residual Malta tax after foreign tax credit). |
| **Participating Holding Exemption (100% refund / exempt)** | **0% effective tax** | Dividends and capital gains derived from a qualifying **Participating Holding** (typically ≥ 5% equity holding + voting/profit/assets tests, or ≥ €1,164,000 invested ≥ 183 days, meeting EU/anti-abuse conditions) are exempt at company level *or* qualify for a **100% shareholder refund**. |
| **Fiscal Unit (Consolidated Group Regime)** | **Net 5% direct payment** | **LN 110 of 2019 (S.L. 123.189)**. Maltese parent holding **≥ 95%** of a subsidiary (2 of 3 tests: voting rights, profit entitlement, winding-up assets) elects transparent consolidation. Eliminates 35% upfront cash-flow lag — principal taxpayer pays the **effective net rate directly** (e.g., 5% trading / 10% passive). Intercompany transactions (excl. Maltese immovable property) disregarded; single consolidated return. |
| **Optional Final Income Tax (FITWI — 15%)** | **15% flat (final, non-refundable)** | **LN 188 of 2025** (under Art. 22B ITA; effective basis year 2024 / YA 2025 onwards). Qualifying companies, bodies of persons, and trusts treated as companies may elect via MTCA Election Form to pay a **15% final flat tax**. Profits are allocated to the **Final Tax Account (FTA)** — **no shareholder refunds or imputation credits** apply on distribution. **5-year binding lock-in** (and 5-year wait before re-entering if exited). **Safeguard ("higher of") test:** final tax payable cannot be lower than the net effective tax due under the standard full imputation system after refunds. Excludes dividends from non-FTA accounts of other Maltese companies and income already subject to final tax. *(Initial YA 2025 election deadline was 28 Nov 2025.)* |
| **Notional Interest Deduction (NID)** | **Risk-free rate + 5% premium** | Allows deduction on qualifying **risk capital** (share capital, share premium, positive retained earnings, interest-free shareholder loans). Reference rate = yield to maturity on ~20-year Malta Government Stocks (MGS) published quarterly by the Central Bank of Malta + **5% premium** (combined rate typically ~7%–8% depending on period-end quarter). **Capped at 90% of chargeable income**; excess carries forward indefinitely. Deemed interest is taxable on shareholders (matching refund rules available). |
| **Pillar Two (GloBE Minimum Tax — 15%)** | **Article 50 Deferral (through 2029)** | Under **Art. 50(1) of EU Directive 2022/2523**, Malta **deferred IIR and UTPR** for 6 consecutive fiscal years starting 31 Dec 2023 (calendar-year groups covered through **2029**). **No QDMTT** enacted. **LN 48 of 2026** provides targeted relief exempting Maltese constituent entities from local GloBE Information Return filing/notification with MTCA where statutory conditions are met *(still verify foreign-parent UPE filings, non-deferring jurisdiction top-ups, and exact LN 48/2026 notification scope)*. |
| **R&D&I Super-Deduction (Act III/2026)** | **175% deduction** | Enhanced **175%** deduction on qualifying R&D and innovation expenditure enacted via **Act III of 2026** (subject to statutory qualifying criteria). |
| **Capital Gains (Corporate)** | **35%** (or 8%/5%/10% PTT on property) | Gains on trading assets, non-exempt shares, IP, goodwill, and business transfers included in chargeable income at 35% (subject to MTA/imputation refunds if non-property). Gains on qualifying participating holdings and MSE-listed securities are **exempt**. |
| **Tax Account Allocation** | **5 Statutory Tax Accounts** | Every Maltese company tracks profits in: (1) **Final Tax Account (FTA)**, (2) **Immovable Property Account (IPA)**, (3) **Foreign Income Account (FIA)**, (4) **Maltese Taxed Account (MTA)**, and (5) **Untaxed Account (UA)**. Dividend distribution order and refund eligibility depend on the account. |
| **Losses Carry-Forward** | **Indefinite** | Trading losses carry forward indefinitely against future trading profits (no carry-back). Capital losses offset only capital gains and carry forward indefinitely. |
| **Interest Limitation (ATAD)** | **30% EBITDA / €3M de minimis** | Exceeding borrowing costs capped at higher of 30% tax-EBITDA or €3,000,000 (group/standalone exemptions apply). |
| **CIT Return & Payment Deadlines** | **9 months post-FYE or 31 Mar of YOA *(T+1)*** | Statutory deadline: **9 months after FYE** or **31 March of the Year of Assessment (`T+1`)**, whichever is later *(NOT `T+2`; for 31 Dec 2026 FYE: **30 September 2027**)*. Electronic filing administrative extensions are issued annually by MTCA (for filing only — tax balance must still be paid by the statutory date to avoid interest). |
| **Corporate Provisional Tax** | **30 Apr / 31 Aug / 21 Dec** | Three instalments during basis year (**20% / 30% / 50%** of benchmark tax). Companies eligible for Fiscal Unit or trading/non-resident refund streamlining may qualify for reduced provisional tax or deferrals per MTCA rules. |

*MTCA CIT Refund Claim Deadline:* Shareholder refunds under Art. 48(4)/48(4A) ITMA are typically processed via MTCA within 14 days of receipt of a valid claim (Form FS/refund claim filed after dividend distribution and company tax settlement).

### 2.2 Value-Added Tax (VAT) — 2026 Rates, Thresholds & Compliance

Governed by the **Value Added Tax Act (Cap. 406)** and EU Directive 2006/112/EC (as amended by SME Directive (EU) 2020/285).

| VAT Rate | 2026 Scope & Examples |
| --- | --- |
| **18%** *(Standard)* | Default rate for most goods and services supplied in Malta. |
| **12%** *(Intermediate)* | Custody and management of securities; management of credit/credit guarantees by non-lending third parties; certain non-exempt healthcare services; short-term pleasure boat/yacht hiring (≤ 5 weeks, not falling under passenger transport). |
| **7%** *(Reduced)* | Licensed tourist/holiday accommodation (hotels, guesthouses, short-let MTA-licensed premises) and use of sporting/fitness facilities (e.g., gyms). |
| **5%** *(Reduced)* | Domestic electricity supply; printed and electronic books, newspapers, and periodicals; confectionery and certain prepared foodstuffs; medical accessories and aids for persons with disabilities; admissions to cultural events, museums, and concerts; minor repair services (bicycles, shoes, clothing); care/domestic services. |
| **0%** *(Exempt with credit)* | Exports outside the EU; intra-Community supplies of goods; international passenger/goods transport; basic foodstuffs (unprocessed meat, milk, bread, vegetables); prescription pharmaceuticals; supply/repair of qualifying commercial vessels and aircraft. |
| **Exempt without credit** | Financial services, insurance, medical/dental/education, immovable property sales and long-term residential leases (commercial leases may opt to tax), **Article 11 small undertakings**. **Gambling VAT (LN 86/2026, eff. 1 Oct 2026):** gambling is **no longer generally exempt-without-credit** — exemption is narrowed strictly to **Minister-approved low-risk, occasional, or on-site sports betting**. *(Separate **gaming tax** under **LN 84/2026**: **Type 1: 15%**, **Types 2/3: 10%**.)* |

#### Key 2026 Registration Articles & Thresholds

| Article / Scheme | 2026 Threshold | Rules & Obligations |
| --- | --- | --- |
| **Article 10** *(Standard taxable registration)* | **Default mandatory** within **30 days** of starting taxable supplies *(unless electing Art. 11 ≤ €35,000)* | Every taxable supplier must register under Article 10 within 30 days UNLESS electing **Article 11** while Malta turnover ≤ €35,000 (NOT merely "voluntary below €35k"). Charges output VAT; recovers input VAT on taxable business costs; quarterly VAT returns (monthly for specific exporters/refund claimants). |
| **Article 11** *(Domestic small undertaking exemption)* | **€35,000 unified annual threshold** *(effective 1 Jan 2025; replaced legacy split goods/services limits)* | No VAT charged; no input VAT recovery. Proportional aggregation applies to related entities. **Annual declaration** ordinarily due **15 February** (MTCA electronic submission grace to **22 March** without administrative penalties). |
| **Article 11A** *(EU Cross-Border SME — outbound MT businesses)* | **€100,000 total EU-wide turnover** *(current & prior calendar year)* + destination Member State's domestic threshold | Maltese SMEs apply exemption in other EU Member States. Assigned **`EX` identification suffix**. Must file **quarterly EU SME turnover reports** (values supplied in Malta + each participating Member State). |
| **Article 11B** *(EU Cross-Border SME — inbound EU businesses)* | **€100,000 total EU-wide turnover** + **€35,000** Malta domestic limit | Non-Maltese EU SMEs claim Art. 11-equivalent exemption on supplies into Malta via home-state notification to MTCA. |
| **Article 12** *(Non-taxable / Art. 11 cross-border acquisitions & B2B services)* | **€10,000** intra-EU goods acquisition threshold (nil for cross-border B2B services received/supplied) | Reverse-charge registration solely to account for VAT on intra-EU acquisitions/services without recovering input VAT. |
| **Distance Sales (EU OSS)** | **€10,000** EU-wide B2C threshold | Standard EU One-Stop Shop (OSS) applies above €10,000 total cross-border EU B2C supplies of goods and TBE services. |
| **Intrastat Thresholds** *(NSO)* | **€700/year** Arrivals · **€700/year** Dispatches | Exceptionally low threshold — captures nearly all intra-EU goods traders. Monthly submission due by the **10th business day** of the following month via NSO (`nso.gov.mt`). |
| **Recapitulative Statement (VIES / EU Sales List)** | Required for any intra-EU B2B goods/services supply | Due by the **15th day of the month** following the reporting period (monthly; quarterly permitted for services only or goods below €50,000/quarter threshold). |

#### VAT Returns, Fiscal Receipts & Record Retention

- **Article 10 Quarterly VAT Return Deadline:** Statutory deadline is the **15th day of the 2nd month** after the end of the 3-month tax period. **Electronic filing & payment** benefits from a **7-day extension to the 22nd day** of the 2nd month (e.g., Q1 ended 31 Mar → paper 15 May / online **22 May**). Always verify the taxpayer's exact period and due date displayed in the MTCA portal.
- **VAT Corrections:** Post-filing errors require MTCA's online **VAT Correction** service (distinct from internal adjustment schedules), preserving the original acknowledgement and receipt.
- **Fiscal Receipts:** B2C/cash-basis supplies (unless covered by a full VAT tax invoice or approved exemption) require **sequentially numbered fiscal receipts** from an MTCA-approved fiscal cash register/receipt book (daily Z-totals and void logs reconciled).
- **Retention Periods:**
  - **Ordinary VAT records (VAT Act Cap. 406, Art. 48 & 11th Schedule):** **6 years** minimum from year-end (for late/corrected returns, 6 years from submission/correction).
  - **Capital Goods Adjustment Period:** 6 years *after* end of adjustment period (**5 years** for movable capital goods; **20 years** for immovable property).
  - **Intra-EU distance sales of goods:** **10 years** electronic retention.
  - **Company accounting records (Companies Act Cap. 386, Art. 163):** **10 years** (always apply the longest overlapping period).

### 2.3 Outbound Withholding Taxes (WHT)

| Payment Type to Non-Residents | 2026 WHT Rate | Notes / Anti-Abuse |
| --- | --- | --- |
| **Dividends** | **0%** | Unconditional domestic exemption under Art. 12(1)(c) ITA for non-resident individuals and companies (subject to EU/defensive measures if paid to EU blacklisted non-cooperative jurisdictions). |
| **Interest** | **0%** | Exempt for non-residents (provided interest is not effectively connected with a Maltese PE and recipient is not controlled by Maltese residents). |
| **Royalties** | **0%** | Exempt for non-residents (same PE / resident-control conditions). |
| **Technical / Management Fees** | **0%** | Outside Maltese source scope where performed outside Malta. |

### 2.4 Local & Transaction Taxes

#### Duty on Documents and Transfers (DDT / Stamp Duty — Cap. 364)

| Transaction | 2026 Rate | Notes & Reliefs |
| --- | --- | --- |
| **Immovable property (standard)** | **5%** | Paid by buyer on higher of price or market value (1% provisional on *Konvenju* / promise of sale; 4% on final deed). |
| **Sole ordinary residence (standard)** | **3.5%** on first **€200,000**; **5%** excess | Applies to qualifying residential acquisitions. |
| **First-time buyers** | **0%** on first **€200,000**; **5%** excess | Saves up to €10,000 in stamp duty. |
| **UCA / Vacant & Historic Property (20+ yrs built, 7+ yrs vacant)** | **0%** on first **€750,000** | Applies to qualifying Urban Conservation Area (UCA) and scheduled/old vacant properties *(**31 Dec 2026 sunset** unless renewed)*. |
| **Inherited own residence (*causa mortis*)** | **3.5%** on first **€400,000** | Concessionary duty rate on inherited qualifying ordinary residence (excess at 5%). |
| **Share transfers — standard company** | **2%** | On higher of consideration or "real value" (NAV adjusted for market value of underlying property/goodwill). |
| **Share transfers — property-rich company** | **5%** | Applies when immovable property in Malta represents the company's primary/dominant asset. |
| **Intra-family business / share donation** | **1.5%** | Concessionary rate subject to qualifying conditions (holding period, family relationship; **31 Dec 2026 sunset** unless renewed). |

*Exemptions:* Transfers of shares in qualifying **non-Maltese-asset holding companies** with >90% foreign business interests/non-resident shareholders routinely obtain a **DDT Exemption Determination (Art. 47(3))** from MTCA (0% stamp duty on share transfers).

#### Property Transfer Tax (PTT — Art. 5A Income Tax Act, Final WHT)

Withheld by the notary on the **gross transfer value** (higher of deed price or market value) and remitted to MTCA:

| Property Scenario | 2026 Final WHT Rate |
| --- | --- |
| **Standard sale** (acquired ≥ 1 Jan 2004, held ≥ 5 yrs) | **8%** |
| **Historical acquisition** (acquired before 1 Jan 2004) | **10%** |
| **Short-term non-project sale** (sold within **5 years** of acquisition; no development permit) | **5%** |
| **Sole ordinary residence sold within 3 yrs** of acquisition | **2%** |
| **Sole ordinary residence exempt** (owned & occupied **≥ 3 consecutive years**, sold within 12 months of vacating) | **0% (Exempt)** |
| **Promise of sale (*Konvenju*) assignment** | **7%** *(applicable provisional/final regime per Art. 5A)* |

*Note:* Malta levies **no annual municipal property tax** (no council tax / recurring real estate tax).

### 2.5 Statutory Accounting, Audit & MBR Filing

- **Reporting Frameworks:** **GAPSME** (General Accounting Principles for Small and Medium-sized Entities — default for micro/small/medium private companies) or **EU-adopted IFRS** (mandatory for PIEs & large undertakings; voluntary opt-in for others).
- **Updated Size Thresholds — Act No. I of 2026 & LN 61 of 2026 (transposing EU Delegated Directive 2023/2775):** Mandatory for financial periods starting **on or after 20 March 2026** *(early/retroactive adoption prohibited)*. Entity qualifies if it does **not exceed 2 of 3 criteria**:

| Entity Category | Balance Sheet Total | Net Turnover | Average Employees |
| --- | --- | --- | --- |
| **Micro-undertaking** | ≤ **€450,000** *(was €350k)* | ≤ **€900,000** *(was €700k)* | ≤ **10** |
| **Small undertaking** | ≤ **€5,000,000** *(was €4M)* | ≤ **€10,000,000** *(was €8M)* | ≤ **50** |
| **Medium-sized** | ≤ **€25,000,000** *(was €20M)* | ≤ **€50,000,000** *(was €40M)* | ≤ **250** |
| **Large undertaking** | > **€25,000,000** | > **€50,000,000** | > **250** |

*(Group **gross** size tests also apply on an unconsolidated basis: e.g., **+20% gross** thresholds before intercompany eliminations under EU Directive 2023/2775 transposition. **CSRD sustainability reporting:** implemented via **LN 39 of 2026**, applying phased reporting obligations to in-scope large undertakings and PIEs.)*

- **Statutory & Tax Audit Exemptions — Legal Notice 139 of 2025 (S.L. 372.33):** Distinct from EU accounting size thresholds above! Aligns Companies Act (Cap. 386, Art. 185(2)) with Income Tax Management Act (Art. 19(4)(a)):
  - **Small/Micro private company (accounting periods starting ≥ 1 Jan 2025):** Benchmarks are **Balance Sheet ≤ €46,600**, **Net Turnover ≤ €93,000**, **Average Employees ≤ 2**:
    - Meets **2 of 3 criteria:** Full audit replaced by an **ISRE 2400 (Revised) Review Report**.
    - Meets **all 3 criteria:** **Fully exempt** from both statutory audit and review report.
  - **Start-up audit waiver (accounting periods starting ≥ 1 Jan 2024):** First **2 accounting periods** exempt if 100% owned by natural persons holding **MQF Level 3+** qualifications obtained within 3 years prior to incorporation, and annual turnover ≤ **€80,000**. If voluntarily audited instead, **120% tax deduction** on audit fees capped at **€700/period**.
  - **Companies above those limits:** Full statutory audit by a Malta-warranted Certified Public Accountant / audit firm remains mandatory.
- **MBR Annual Accounts Filing ("10 Months + 42 Days"):**
  - **Private companies:** Accounts must be approved within **10 months** of FYE, then delivered to MBR within **42 days** thereafter *(for 31 Dec 2026 FYE: approve by 31 Oct 2027, file by **12 Dec 2027**)*.
  - **Public companies:** **7 months** approval + **42 days** filing.
  - **MBR Annual Return (Form Annual Return):** Annually within 42 days of incorporation anniversary (fee scaled by authorised share capital). Automated daily late penalties apply.
- **Record Retention:** **10 years** for company accounting records (Cap. 386, Art. 163).

### 2.6 E-Invoicing & Digital Tax Exports

- **B2G E-Invoicing:** Mandatory for public contracting authorities to *receive* under EU Directive 2014/55/EU. Network: **Peppol eDelivery**. Format: **EN 16931 / Peppol BIS Billing 3.0 (UBL XML)** with no national CIUS extensions.
- **B2B / B2C E-Invoicing (2026):** **Voluntary** (no domestic continuous transaction control mandate yet). MTCA is conducting EU-backed readiness work for **ViDA (VAT in the Digital Age)** intra-EU digital reporting targeting **July 2030**.
- **MTCA Electronic Formats:**
  - **FSS Payroll:** Monthly **FS5**, annual employee **FS3**, and annual reconciliation **FS7** filed online via MTCA eServices (supports structured spreadsheet/electronic uploads; no universal SAF-T mandate).
  - **VAT:** Quarterly Art. 10 / annual Art. 11 returns filed via MTCA VAT portal; structured CSV/XML exports used in accounting software handoffs (note Nessie's existing `mt-purchase-document-reconciliation.json` and `mt-sales-turnover-evidence.csv`).
  - **DAC8 / CARF (LN 162 of 2026):** XML reporting schema aligned to OECD CARF/DAC8 due to MTCA (see Section 3.5).

---

## 3. Personal Taxes

### 3.1 Residency, Domicile & the Remittance Basis

| Status | Tax Scope |
| --- | --- |
| **Ordinarily Resident & Domiciled** | Worldwide income and worldwide capital gains. |
| **Resident (Ordinarily) & Non-Domiciled** *(Remittance Basis)* | Malta-source income & capital gains **plus** foreign-source income **only if remitted/received in Malta**. **Foreign-source capital gains are completely exempt**, even if remitted to Malta! |
| **Non-Dom Minimum Tax (€5,000 Rule)** | Applies under narrow statutory conditions where an ordinarily resident non-dom individual (not participating in a separate minimum-tax special programme) derives **foreign-source income ≥ €35,000/year** (combined for married couples): **€5,000 minimum annual Malta tax** (offset by Malta tax paid excl. PTT, and DTR linked to remittances; opt-out to worldwide taxation available if lower). |
| **Non-Resident** | Malta-source income and Malta-source capital gains only. Uses non-resident rate table (0%–35%). |

*Residency test:* > **183 days** in Malta in a calendar year creates tax residence; habitual/ordinary residence may also arise through regular ties across consecutive years.

### 3.2 Personal Income Tax (PIT) — 2026 Progressive Brackets

Following **Budget 2025** (widening base thresholds), **Budget 2026**, and **Act III of 2026** (introducing child-dependent family brackets for qualifying children **not over 18**, or **not over 23 in full-time education** — *inclusive of age 18/23, NOT "under 18 / under 23"*), Malta computes progressive tax via:

$$\text{Tax} = (\text{Chargeable Income} \times \text{Rate}) - \text{Subtract}$$

#### Single Rates (Unmarried / Separate Computation)

| Chargeable Income (€) | Rate | Subtract (€) |
| --- | --- | --- |
| €0 – €12,000 | **0%** | €0 |
| €12,001 – €16,000 | **15%** | €1,800 |
| €16,001 – €60,000 | **25%** | €3,400 |
| €60,001 and over | **35%** | €9,400 |

#### Married Rates (Joint Computation — 2026 Budget Bands)

| Category | 0% Band | 15% Band *(Subtract)* | 25% Band *(Subtract)* | 35% Band *(Subtract)* |
| --- | --- | --- | --- | --- |
| **Standard (No children)** | €0 – **€15,000** | €15,001 – €23,000 *(€2,250)* | €23,001 – €60,000 *(€4,550)* | €60,001+ *(€10,550)* |
| **With 1 qualifying child** | €0 – **€17,500** | €17,501 – €26,500 *(€2,625)* | €26,501 – €60,000 *(€5,275)* | €60,001+ *(€11,275)* |
| **With 2+ qualifying children** | €0 – **€22,500** | €22,501 – €32,000 *(€3,375)* | €32,001 – €60,000 *(€6,575)* | €60,001+ *(€12,575)* |

#### Parent Rates (Existing Parent Computation — 2026 Budget Bands)

| Category | 0% Band | 15% Band *(Subtract)* | 25% Band *(Subtract)* | 35% Band *(Subtract)* |
| --- | --- | --- | --- | --- |
| **Existing parent computation** *(no child-band uplift / `parent_existing`)* | €0 – **€13,000** | €13,001 – €17,500 *(€1,950)* | €17,501 – €60,000 *(€3,700)* | €60,001+ *(€9,700)* |
| **With 1 qualifying child** | €0 – **€14,500** | €14,501 – €21,000 *(€2,175)* | €21,001 – €60,000 *(€4,275)* | €60,001+ *(€10,275)* |
| **With 2+ qualifying children** | €0 – **€18,500** | €18,501 – €25,500 *(€2,775)* | €25,501 – €60,000 *(€5,325)* | €60,001+ *(€11,325)* |

> **2026 Statutory Deductions & Budget 2027 Speech Note (Announced, NOT Yet Enacted):**
> - **2026 employment deduction:** **€12,000** (for qualifying single income **≤ €12,445**).
> - **2026 pension income exclusion:** **100% up to €37,104** (capped statutory exclusion).
> - **Care-home fees deduction (Act III/2026):** Up to **€4,500** deduction for qualifying elderly/residential care-home fees.
> - **Budget 2027 speech (announced, NOT enacted as of 20 Dec 2026):** proposed higher child zero-tax bands (**€20,000** married 1 child / **€16,000** parent 1 child / **€30,000** married 2+ children / **€24,000** parent 2+ children) and a **€6.41/week COLA**. Do **not** hardcode into live 2026 calculations until enacted by Act/Legal Notice.

#### Non-Resident Rates (Unchanged)

| Chargeable Income (€) | Rate | Subtract (€) |
| --- | --- | --- |
| €0 – €700 | **0%** | €0 |
| €701 – €3,100 | **20%** | €140 |
| €3,101 – €7,800 | **30%** | €450 |
| €7,801 and over | **35%** | €840 |

#### Special Flat Personal Rates & Key Filing Deadlines

- **Qualifying Overtime:** **15%** flat on first **€10,000/yr** (non-managerial full-time staff meeting wage rules; excess taxed at main progressive rates).
- **Qualifying Part-Time Work:** **10%** flat up to **€10,000/yr** (employment) or **€12,000/yr** (self-employment).
- **Self-Assessment Return & Balance Payment:** Statutory deadline **30 June** of Year of Assessment *(for YA 2026 / basis year 2025, MTCA granted an administrative e-filing extension to **31 July 2026**)*.
- **Provisional Tax (Self-Employed / Unwithheld Income):** **30 April** (20%), **31 August** (30%), **21 December** (50%).

*Note:* Employee Class 1 Social Security Contributions are **not** tax-deductible when computing PIT chargeable income in Malta.

### 3.3 Self-Employed — 2026 Class 2 Social Security Contributions

Applies to self-employed/self-occupied persons earning **> €910/year** net income from economic activity (based on **preceding year's** net income). Payable across three provisional instalments (**30 April / 31 August / 21 December**).

| Birth Cohort | Category & Annual Net Income (€) | 2026 Weekly Rate (Standard) | Full-Time Farmer Weekly Rate |
| --- | --- | --- | --- |
| **Born ≥ 1 Jan 1962** | **SA:** €910 – €12,543.72 | **€36.18 / wk** | €24.12 / wk |
| **Born ≥ 1 Jan 1962** | **SB:** €12,543.73 – €29,083.35 | **15%** of weekly net income | 10% |
| **Born ≥ 1 Jan 1962** | **SC (Cap):** €29,083.36 and over | **€83.89 / wk** *(€4,362.28 / 52 wks)* | €55.93 / wk |
| **Born ≤ 31 Dec 1961** | **SA:** €910 – €12,543.72 | **€36.18 / wk** | €24.12 / wk |
| **Born ≤ 31 Dec 1961** | **SB:** €12,543.73 – €25,499.99 | **15%** of weekly net income | 10% |
| **Born ≤ 31 Dec 1961** | **SC (Cap):** €25,500.00 and over | **€73.56 / wk** *(€3,825.12 / 52 wks)* | €49.04 / wk |

*(Self-employed individuals do not pay the 0.3% Maternity Leave Fund levy. **Class 2 SP** reduced category rate: **€31.97/week** for qualifying low-income/special cases under DSS schedules.)*

### 3.4 Employment, Payroll & 2026 Class 1 Social Security (FSS)

- **National Minimum Wage (2026):** **€229.44/week** (ordinary adult whole-time, incl. 2026 COLA; youth bands: **€222.66/week** aged 17, **€219.82/week** under 17 — check sector Wage Regulation Order first).
- **2026 COLA (Cost of Living Adjustment):** **€4.66/week** (**€242.32/year** full-time 52 weeks; ~€0.12/hr part-time), folded permanently into basic wage from **1 January 2026**. *(Budget 2027 speech announced **€6.41/week** — pending enactment.)*
- **2026 Mandatory Statutory Bonuses & Weekly Allowances (Total: €512.52/yr full-time; pro-rata part-time):**
  - **Weekly Allowances (€242.32/yr):** **€121.16** (end of March) + **€121.16** (end of September)
  - **Statutory Bonuses (€270.20/yr):** **€135.10** (end of June) + **€135.10** (15–23 December)
  - *Tax & SSC treatment:* **Fully taxable under FSS/PIT**, **EXEMPT from Class 1 Social Security** (SSC applies strictly to basic weekly wage).
- **Annual Vacation Leave (2026):** **216 hours/year** (40-hour week base: **192 hours** statutory leave + **24 hours** credit for **3 public holidays** falling on weekly rest days in 2026).
- **2026 Monday Count (for monthly FS5 SSC remittances):** **52 Mondays in 2026** (first: 5 Jan 2026; last: 28 Dec 2026). Monthly distribution: Jan `4`, Feb `4`, Mar `5`, Apr `4`, May `4`, Jun `5`, Jul `4`, Aug `5`, Sep `4`, Oct `4`, Nov `5`, Dec `4`.

#### 2026 Class 1 Social Security Contribution Table (Employee & Employer)

| Birth Cohort | Category | Basic Weekly Wage (€) | Employee / wk | Employer / wk | Maternity Leave Fund (Employer, 0.3%) |
| --- | --- | --- | --- | --- | --- |
| **Born ≥ 1 Jan 1962** | **A** *(Under 18)* | Up to €229.44 | €6.62 | €6.62 | 0.3% of basic wage |
| **Born ≥ 1 Jan 1962** | **B** *(18+)* | Up to €229.44 | €22.94 *(or 10% opt.)* | €22.94 | 0.3% of basic wage |
| **Born ≥ 1 Jan 1962** | **C** | €229.45 – €559.30 | **10%** | **10%** | **0.3%** of basic wage |
| **Born ≥ 1 Jan 1962** | **D (Cap)** | **€559.31+** | **€55.93** *(€2,908.36 / 52 wks)* | **€55.93** *(€2,908.36 / 52 wks)* | **€1.68 / wk** *(€87.36 / 52 wks)* |
| **Born ≤ 31 Dec 1961** | **A** *(Under 18)* | Up to €229.44 | €6.62 | €6.62 | 0.3% of basic wage |
| **Born ≤ 31 Dec 1961** | **B** *(18+)* | Up to €229.44 | €22.94 *(or 10% opt.)* | €22.94 | 0.3% of basic wage |
| **Born ≤ 31 Dec 1961** | **C** | €229.45 – €490.38 | **10%** | **10%** | **0.3%** of basic wage |
| **Born ≤ 31 Dec 1961** | **D (Cap)** | **€490.39+** | **€49.04** *(€2,550.08 / 52 wks)* | **€49.04** *(€2,550.08 / 52 wks)* | **€1.47 / wk** *(€76.44 / 52 wks)* |
| **Special categories** | **E / F** | Student / part-time / special schedules | DSS Cat E / F rates | DSS Cat E / F rates | 0.3% where applicable |

#### FSS & Jobsplus Employer Deadlines

- **Jobsplus Engagement / Termination Form:** Same day as start (max **4 working days** from effective date) / within **4 working days** of termination.
- **FS4 (Payee Status Declaration):** Collected from every employee upon hiring before first payroll run.
- **FS5 (Monthly Payer's Payment Advice):** Due by the **last day of the following month** (remits FSS tax, employee + employer Class 1 SSC, and 0.3% Maternity Leave Fund).
- **FS3 (Annual Employee Statement) & FS7 (Annual Reconciliation):** Due **15 February** of *T+1* (employee copy + MTCA electronic submission).

### 3.5 Investments, Capital Gains, Rental & Crypto (DAC8 2026)

| Asset / Income Type | 2026 Tax Treatment | Notes |
| --- | --- | --- |
| **Maltese Company Dividends** | **0% extra tax** (Full imputation credit) | Profits taxed under MTA/FIA carry 35% credit (and shareholder refund if eligible); profits taxed under FTA (incl. 15% FITWI) carry no extra tax and no refund. |
| **Local Bank Interest / Qualifying Bonds** | **15% final WHT** *(Investment Income Provisions)* | Optional election; taxpayer may instead declare at marginal PIT rates if lower (e.g., inside 0% band). |
| **Capital Gains (General)** | **Marginal PIT rates (0%–35%)** | No separate CGT rate in Malta — specified capital gains (non-exempt shares, businesses, IP, goodwill, usufructs) are aggregated into chargeable income. |
| **MSE-Listed / Recognized Exchange Securities** | **0% (Exempt)** | Capital gains on securities listed on the Malta Stock Exchange (or qualifying recognized exchanges) are exempt under ITA. |
| **Primary Residence (3-Year Rule)** | **0% (Exempt)** | Owned and occupied as sole ordinary residence for **≥ 3 consecutive years**, sold within **12 months** of vacating. |
| **Immovable Property Sales** | **Art. 5A PTT (8% / 5% / 10% / 2%)** | See Section 2.4. Final withholding tax on gross price. |
| **Rental Income (Residential & Commercial)** | **15% flat option on gross** *(Form TA24)* | No expense deductions allowed; residential leases **must be registered with the Housing Authority**. Alternative: aggregate net rental profit at marginal 0%–35% PIT rates. |
| **Crypto — Coins (BTC, ETH, etc.)** | **Trading: 0%–35% PIT** · **Long-term store of value: 0% (outside Art. 5 CGT)** | MTCA DLT guidelines distinguish *coins* (medium of exchange/store of value — no CGT on long-term holding), *utility tokens* (not Art. 5 securities — exempt unless traded), and *financial/security tokens* (treated like securities; subject to CGT unless MSE-listed/exempt). Frequent/commercial trading = business income (up to 35%). Staking/lending yields = ordinary income at receipt FMV. Non-doms enjoy blanket exemption on foreign-situs capital gains. |
| **DAC8 / CARF Reporting (2026)** | **Effective 1 January 2026** (**LN 162 of 2026**, amending S.L. 123.127) | Reporting Malta CASPs (MFSA MiCA-authorised or Malta-established/managed) must execute due diligence & collect TIN/transaction data from **1 Jan 2026**. First annual DAC8 report for FY 2026 due to MTCA by **30 September 2027** *(check MTCA portal guidance for potential **April 2027** vs **30 September 2027** filing-window distinction for registration/initial notifications vs annual XML report)*. |

### 3.6 Wealth, Estate & Inheritance Taxes

- **Net Wealth Tax:** **None** (0%).
- **Inheritance / Estate Tax:** **None** (0% succession tax).
- **Transfer Duty on Death (*causa mortis*):** Only **Duty on Documents and Transfers (DDT)** applies on inheritance of Maltese immovable property (standard 5% / exemptions for surviving spouse & primary residence) or Maltese company shares (2% / 5% property-rich).

### 3.7 Inbound Expatriate & Special Tax Regimes (2026)

| Regime | 2026 Tax Rate | Key Conditions & 2026/2027 Status |
| --- | --- | --- |
| **Highly Skilled Individuals Rules, 2026** *(replaces legacy HQP & sector rules)* | **15% flat** *(up to €7M income; excess at 35%)* | **LN 20 of 2026 (S.L. 123.219), effective 1 Jan 2026.** Unified replacement for HQP, aviation, maritime, family offices, innovation/creativity rules. Eligible sectors: financial services, gaming, aviation/maritime, STEM, oil & gas ancillary, family/back/treasury offices, software/life sciences *(standalone "Manufacturing" removed)*. Minimum base salary: **€65,000/yr** (excl. fringe benefits; rises €10k every 5 yrs). Non-dom; **professional qualifications OR ≥ 5 yrs' comparable experience** (alternative test). Term: **5 + 5 + 5 years (max 15 yrs)**. |
| **Nomad Residence Permit (MRP)** | **0% (first 12 months)** → **10% flat** | Non-EU/EEA/Swiss remote workers employed/contracted outside Malta. 12-month exemption on authorised remote work (unless opted out), then **10% flat** on authorised work income. Automatic MTCA tax registration; foreign employers exempt from FSS if no Malta PE. |
| **Global Residence Programme (GRP)** *(and TRP / MRP / UNPP)* | **15% flat on remitted foreign income** | Minimum annual tax: **€15,000** in 2026 (plus qualifying property purchase/rental + €6,000/€5,500 admin fee). Foreign capital gains exempt. **2027 transition notice:** **LN 195 of 2026** introduces the unified **Individual Tax Programme (ITP)** from **1 January 2027** with tiered minima: **€35,000** (GRP / EU-EEA-Swiss), **€15,000** (Retired Pensioner), **€20,000** (UN Pensioner). Applications submitted by **31 December 2026** keep old rules. |

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 Structured Parameter Table — `MtCountryFinanceHandler` (2026)

| Parameter Key | Type | 2026 Value / Expression | Validation / Notes |
| --- | --- | --- | --- |
| `countryCode` | `string` | `"MT"` | ISO 3166-1 alpha-2 |
| `currency` | `string` | `"EUR"` | Minor unit 2 decimals |
| `taxYearModel` | `enum` | `"calendar"` | PIT: `01-01`..`12-31`; CIT: entity FYE |
| `vatIdRegex` | `RegExp` | `/^MT[1-9]\d{7}$/` | Strip spaces/hyphens; verify last 2 digits mod-37 |
| `vatIdSmeSuffix` | `string` | `"EX"` | Art. 11A cross-border EU SME ID |
| `tinRegex` | `RegExp` | `/^(\d{9}|\d{7}[A-Za-z])$/` | 9-digit corporate/expat TIN or Maltese ID card |
| `mbrCompanyRegex` | `RegExp` | `/^C\d{1,6}$/` | General entity registry regex: `/^[A-Z]\d{1,6}$/` |
| `ssnRegex` | `RegExp` | `/^\d{7}[A-Za-z]$/` | Permanent ID card (`M/L/G/H`); DSS-assigned for `A`/expats |
| `ibanRegex` | `RegExp` | `/^MT\d{2}[A-Z]{4}\d{5}[A-Z0-9]{18}$/` | 31 chars |
| `vatRates` | `number[]` | `[0.18, 0.12, 0.07, 0.05, 0]` | Standard 18%, intermediate 12%, reduced 7% & 5%, zero 0% |
| `vatArt11Threshold` | `number` | `35000` | EUR unified limit; Art. 10 mandatory within 30 days UNLESS electing Art. 11 ≤€35k |
| `vatGamblingLN86_2026` | `object` | `{ effective: "2026-10-01", exemptOnlyApprovedLowRiskOrOnSiteSports: true, gamingTaxType1: 0.15, gamingTaxTypes2And3: 0.10 }` | LN 86/2026 & LN 84/2026 |
| `vatEuSmeThreshold` | `number` | `100000` | EUR EU-wide turnover cap (Art. 11A/11B) |
| `intrastatThreshold` | `{ arrivals: number; dispatches: number }` | `{ arrivals: 700, dispatches: 700 }` | Monthly by 10th business day (NSO) |
| `vatQuarterDueRule` | `object` | `{ paperMonthOffset: 2, paperDay: 15, efileDay: 22 }` | Always prefer exact MTCA portal due date if supplied |
| `vatArt11DueRule` | `object` | `{ month: 2, paperDay: 15, efileGraceMonth: 3, efileGraceDay: 22 }` | 15 Feb (22 Mar e-filing penalty-free) |
| `citHeadlineRate` | `number` | `0.35` | Full imputation headline |
| `citRefundFractions` | `object` | `{ trading: 6/7, passive: 5/7, treaty: 2/3, participatingHolding: 1.0 }` | Effective: trading 5%, passive 10%, treaty ≤ 11.67%, PH 0% |
| `citFiscalUnitMinOwnership` | `number` | `0.95` | 2 of 3 tests (votes, profits, assets); net rate paid directly |
| `citFitwiOptionalRate` | `number` | `0.15` | LN 188 of 2025; 5-yr lock-in; no refunds; higher-of safeguard |
| `citNidPremium` | `number` | `0.05` | Plus 20-yr MGS quarterly rate; capped at `0.90` of chargeable income |
| `citDeadlineRule` | `string` | `"max(FYE+9m, T+1-03-31)"` | 31 March of YOA (`T+1`), NOT `T+2` (31 Dec 2026 FYE → `2027-09-30`) |
| `citRdiSuperDeduction` | `number` | `1.75` | Act III/2026 (175% qualifying R&D&I deduction) |
| `pillarTwoStatus` | `object` | `{ deferredArt50: true, deferredUntil: 2029, qdmtt: false, localFilingExemptLN48_2026: "conditional" }` | Verify LN 48/2026 scope & foreign-parent top-ups separately |
| `outboundWht` | `object` | `{ dividends: 0, interest: 0, royalties: 0 }` | Blacklisted-jurisdiction anti-abuse flag recommended |
| `ddtRates` | `object` | `{ property: 0.05, soleResidenceFirst200k: 0.035, firstTimeBuyerFreeCap: 200000, ucaFreeCap: 750000, ucaSunset: "2026-12-31", inheritedOwnRes35PctCap: 400000, shares: 0.02, sharesPropertyRich: 0.05, familyDonation: 0.015, familyDonationSunset: "2026-12-31" }` | Cap. 364 |
| `pttRates` | `object` | `{ standard: 0.08, pre2004: 0.10, within5yNonProject: 0.05, soleResUnder3y: 0.02, soleRes3yPlus: 0, promiseAssignment: 0.07 }` | Art. 5A final WHT |
| `auditExemptMicro` | `object` | `{ balanceSheet: 46600, turnover: 93000, employees: 2 }` | LN 139/2025 (2/3 = ISRE 2400 review, 3/3 = full waiver) |
| `accountingThresholds2026` | `object` | `{ micro: [450000, 900000, 10], small: [5000000, 10000000, 50], medium: [25000000, 50000000, 250], csrdLN39_2026: true }` | Act I/2026 & LN 61/2026 (periods ≥ 20 Mar 2026; +20% group gross tests) |
| `pitBrackets2026` | `Record<string, Bracket[]>` | `single` (0–12k/16k/60k+), `married_0` (0–15k/23k/60k+), `married_1` (0–17.5k/26.5k/60k+), `married_2+` (0–22.5k/32k/60k+), `parent_existing` (0–13k/17.5k/60k+), `parent_1` (0–14.5k/21k/60k+), `parent_2+` (0–18.5k/25.5k/60k+), `nonResident` (0–700/3.1k/7.8k+) | Rates `0 / 0.15 / 0.25 / 0.35` (NR: `0 / 0.20 / 0.30 / 0.35`); child = `<=18` or `<=23` FT edu (Act III/2026); Budget 2027 bands announced, not enacted |
| `pit2026Deductions` | `object` | `{ empDeduction: 12000, empIncomeCap: 12445, pensionExclusionCap: 37104, careHomeCap: 4500 }` | Act III/2026 care-home deduction |
| `class1Ssc2026` | `object` | `{ rate: 0.10, minAdultWage: 229.44, youth17Wage: 222.66, youthUnder17Wage: 219.82, born1962PlusCapWage: 559.30, born1962PlusWeeklyCap: 55.93, bornPre1962CapWage: 490.38, bornPre1962WeeklyCap: 49.04, catB10PctOpt: true, catEF: true, maternityRate: 0.003, maternityCap1962Plus: 1.68, maternityCapPre1962: 1.47, mondays2026: 52, annualLeaveHours2026: 216 }` | Employee + Employer each pay 10% capped; Employer pays Maternity 0.3%; bonuses exempt from SSC |
| `class2Ssc2026` | `object` | `{ minIncome: 910, rate: 0.15, saWeekly: 36.18, spWeekly: 31.97, scCap1962Plus: 83.89, scCapPre1962: 73.56 }` | Based on prior-year net income |
| `statutoryBonuses2026` | `object` | `{ marAllowance: 121.16, junBonus: 135.10, sepAllowance: 121.16, decBonus: 135.10, annualTotal: 512.52, colaWeekly: 4.66 }` | Taxable PIT/FSS; excluded from Class 1 SSC (`6.41` Budget 2027 COLA not enacted) |
| `investmentFlatRates` | `object` | `{ bankInterestWht: 0.15, rentalGrossOption: 0.15, overtimeCap10k: 0.15, partTimeEmpCap10k: 0.10, partTimeSeCap12k: 0.10 }` | Rental requires Housing Authority registration |
| `inboundRegimes2026` | `object` | `{ hsiLN20_2026: { rate: 0.15, minSalary: 65000, cap: 7000000, maxYears: 15, qualOr5YrExp: true }, nomad: { yr1Rate: 0, postYr1Rate: 0.10 }, grp2026: { rate: 0.15, minTax: 15000 }, itp2027LN195_2026: { effective: "2027-01-01", minTaxGrpEuEeaCh: 35000, minTaxRetiredPensioner: 15000, minTaxUnPensioner: 20000 }, nonDomMinTax: { foreignIncomeThreshold: 35000, minTax: 5000 } }` | Apps by `2026-12-31` keep old rules |
| `exportDialect` | `object` | `{ vat: "mtca-vat-portal-csv-xml", payroll: "mtca-fss-fs5-fs3-fs7", b2gEinvoice: "peppol-bis-3.0-en16931", dac8: "mtca-carf-xml-ln162-2026" }` | Plus existing `mt-purchase-document-reconciliation.json` & `mt-sales-turnover-evidence.csv` |
| `retentionYears` | `object` | `{ companyRecords: 10, vatOrdinary: 6, vatDistanceSales: 10, capitalGoodsMovable: 11, capitalGoodsImmovable: 26 }` | 6 yrs post-adjustment period (5+6 / 20+6) |

### 4.2 Complete 2026 Worked Demo Scenario

**Entity:** Harbourline Tech Ltd (`C123456`, TIN `991234567`, VAT `MT12345678`, Art. 10 registered, active software/consulting trade)
**Accounting Period:** 1 January 2026 – 31 December 2026 (52 Mondays; standard calendar FYE)
**Staff:** 1 full-time employee (born ≥ 1962, Single tax rate, no qualifying children, resident in Malta)
**Shareholder:** Qualifying non-resident holding parent (eligible for 6/7ths trading refund; alternatively modelled under Fiscal Unit and 15% FITWI)

#### Step A — Revenue, OpEx & 18% VAT Summary

| Line Item | Net (ex-VAT, €) | VAT @ 18% (€) | Gross (incl. VAT, €) |
| --- | ---: | ---: | ---: |
| Taxable domestic B2B consulting sales | **160,000.00** | **28,800.00** | 188,800.00 |
| Taxable operating expenses (cloud, rent/services, SaaS) | **16,491.76** | **2,968.52** | 19,460.28 |
| Employee payroll & employer contributions *(outside scope of VAT)* | **43,508.24** | 0.00 | 43,508.24 |
| **Net Pre-Tax Trading Profit** (`160,000.00 − 16,491.76 − 43,508.24`) | **100,000.00** | — | — |
| **Net VAT Payable to MTCA** (`28,800.00 − 2,968.52`) | — | **25,831.48** | *(across 4 quarterly Art. 10 returns, due 22nd of 2nd following month online)* |

#### Step B — Employee Payroll (Class 1 SSC + Statutory Bonuses + FSS PIT)

Basic annual salary = **€40,000.00** → weekly basic = `€40,000.00 ÷ 52 = €769.23/wk` → exceeds **€559.31/wk** (Category D cap, born ≥ 1962).

| Payroll Component | Calculation | Annual Amount (€) |
| --- | --- | ---: |
| Gross basic salary | Given | 40,000.00 |
| Mandatory Weekly Allowances (Mar + Sep) | `€121.16 × 2` *(taxable PIT; exempt SSC)* | 242.32 |
| Mandatory Statutory Bonuses (Jun + Dec) | `€135.10 × 2` *(taxable PIT; exempt SSC)* | 270.20 |
| **Total Gross Taxable Emoluments** | `40,000.00 + 512.52` | **40,512.52** |
| Employee Class 1 SSC *(non-deductible for PIT)* | `€55.93 × 52 Mondays` | **−2,908.36** |
| Employee FSS Income Tax (Single 2026: `25% − €3,400`) | `(€40,512.52 × 0.25) − €3,400.00 = €10,128.13 − €3,400.00` | **−6,728.13** |
| **Employee Net Take-Home Pay (annual)** | `€40,512.52 − €2,908.36 − €6,728.13` | **30,876.03** |
| *(Comparison: excl. €512.52 bonuses)* | *PIT `(40,000 × 0.25) − 3,400 = €6,600.00`; net `40,000 − 6,600 − 2,908.36`* | *30,491.64* |
| Employer Class 1 SSC | `€55.93 × 52 Mondays` | +2,908.36 |
| Employer Maternity Leave Fund (0.3% Cat D cap) | `€1.68 × 52 Mondays` | +87.36 |
| **Total Employer Payroll Cost (P&L expense)** | `€40,512.52 + €2,908.36 + €87.36` | **43,508.24** |

*Monthly FS5 remittances:* 8 months with 4 Mondays (`€55.93 × 2 + €1.68 = €113.54/wk × 4 = €454.16` SSC+MLF) and 4 months with 5 Mondays (Mar, Jun, Aug, Nov: `€113.54 × 5 = €567.70` SSC+MLF), plus withheld FSS PIT. Year-end **FS3** & **FS7** filed by **15 February 2027**.

#### Step C — Corporate Income Tax & Full-Imputation Dividend on €100,000.00 Profit

| Metric | Option 1: Standard Full Imputation + 6/7ths Refund | Option 2: Fiscal Unit *(LN 110/2019)* | Option 3: Optional 15% FITWI *(LN 188/2025)* |
| --- | ---: | ---: | ---: |
| Taxable trading profit | €100,000.00 | €100,000.00 | €100,000.00 |
| Statutory CIT rate applied | 35.0% | Net effective 5.0% direct | 15.0% final flat |
| **Upfront CIT paid by company** | **€35,000.00** *(MTA)* | **€5,000.00** | **€15,000.00** *(FTA)* |
| Cash dividend distributed to shareholder | €65,000.00 | €95,000.00 | €85,000.00 |
| Imputation credit / Gross dividend | €35,000.00 / €100,000.00 | Consolidated | None (final tax) |
| Outbound Malta dividend WHT | **€0.00 (0%)** | **€0.00 (0%)** | **€0.00 (0%)** |
| **Shareholder MTCA refund (6/7ths of €35k)** | **+€30,000.00** | €0.00 *(already net)* | **€0.00** *(no refund)* |
| **Effective Net Malta Corporate Tax** | **€5,000.00 (5.0%)** | **€5,000.00 (5.0%)** | **€15,000.00 (15.0%)** |
| **Total Net Cash Retained by Shareholder** | **€95,000.00** | **€95,000.00** | **€85,000.00** |
| **LN 188 Safeguard / Key Note** | Cash-flow lag until refund | Requires ≥ 95% Maltese parent | 5-yr lock-in; €15k ≥ €5k passes safeguard |

*CIT Return & Payment Deadline (31 Dec 2026 FYE):* **30 September 2027** (payment due 30 Sep 2027; e-filing extension if announced by MTCA).
*MBR Annual Accounts Deadline:* Approve by **31 October 2027** (10 months); file with MBR by **12 December 2027** (+42 days). *(LN 139/2025 audit note: turnover €160k fails 1 limb (`> €93k`), staff 1 passes (`≤ 2`) — if balance sheet **≤ €46,600**, an **ISRE 2400 (Revised) Review Report** applies rather than a full audit; full audit is mandatory only if **2 of 3** limbs fail. Startup waiver is unavailable because turnover > €80k and shareholder is a corporate parent.)*

---

## 5. Official Sources & Verification Date

**Verification Date:** **20 December 2026**

| Authority / Resource | Official URL |
| --- | --- |
| **MTCA — Official Tax Portal** *(replaces CFR)* | <https://mtca.gov.mt/> |
| **MTCA — 2026 Personal Income Tax Rates (Single / Married / Parent / Non-Resident)** | <https://mtca.gov.mt/personal-tax/individual/tax-rates> |
| **MTCA — 2026 Class 1 Social Security Contribution Rates** | <https://mtca.gov.mt/personal-tax/fss/social-security-contribution-rates/class-1---social-security-contribution-rates/2026> |
| **MTCA — FSS Employer Registration & Reporting Obligations (FS3/FS4/FS5/FS7)** | <https://mtca.gov.mt/personal-tax/fss-system/reporting-obligations> |
| **MTCA — FSS Manual (PDF)** | <https://mtca.gov.mt/docs/default-source/documents/manual-final-settlement-system.pdf> |
| **MTCA — VAT eServices & Corrections** | <https://mtca.gov.mt/1/top-level-menu-bar/eservices/vat> |
| **MTCA — VAT Registration & EU SME Guidance FAQs (PDF)** | <https://mtca.gov.mt/docs/default-source/documents/registrations-and-de-registrations-faqs.pdf> |
| **MTCA — VAT Return Cycle** | <https://mtca.gov.mt/personal-tax/self-employed/vat-return-cycle> |
| **MTCA — VAT Record-Keeping & Retention** | <https://mtca.gov.mt/business-tax/vat1/vat-compliance/vat-records> |
| **MTCA — Notional Interest Deduction (NID) Guidance** | <https://mtca.gov.mt/business-tax/corporate/notional-interest-deduction> |
| **MTCA — DLT / Crypto Guidelines** | <https://mtca.gov.mt/business-tax/dlt-assets> |
| **Malta Business Registry (MBR) — Thresholds & Filing** | <https://mbr.mt/> |
| **Legislation Malta — Official Statutes & Legal Notices** *(LN 188/2025, LN 139/2025, LN 20/2026, LN 48/2026, LN 61/2026, LN 162/2026, LN 195/2026)* | <https://legislation.mt/> |
| **Department of Social Security (DSS) — SSN & Contributions** | <https://socialsecurity.gov.mt/> |
| **DIER — Minimum Wage, Statutory Bonuses, COLA, Leave & Payslips** | <https://dier.gov.mt/en/services/employment-conditions/wages/national-minimum-wage/> |
| **Jobsplus — Engagement & Termination Forms** | <https://jobsplus.gov.mt/knowledge-base-employer/employment-forms> |
| **National Statistics Office (NSO) — Intrastat** | <https://nso.gov.mt/> |
| **Malta Financial Services Authority (MFSA) — MiCA / CASP** | <https://www.mfsa.mt/> |

---

## Independent Grok 4.7 Review Verification (2026-12-20)

All findings from the independent Grok 4.7 adversarial review were verified and incorporated into this dossier:
- **VAT & gambling (LN 86/2026, LN 84/2026):** clarified Article 10 is **mandatory within 30 days** for taxable suppliers *unless* electing Article 11 while Malta turnover ≤€35,000; removed general gambling exemption from 1 Oct 2026 (only Minister-approved low-risk/occasional/on-site sports betting) and noted gaming tax (**Type 1: 15%**, **Types 2/3: 10%**).
- **CIT, audit & regulatory:** fixed CIT return deadline label to **31 March of YOA (`T+1`)** or 9 months post-FYE (NOT `T+2`); refined **LN 48/2026** Pillar Two relief caveat; corrected demo **LN 139/2025** note (turnover €160k fails 1 limb, staff 1 passes → **ISRE 2400 review** if BS ≤€46,600; full audit only if 2/3 fail; startup waiver unavailable); added **175% R&D&I** deduction (Act III/2026), **CSRD LN 39/2026** & group gross size tests, and **DAC8 April vs September 2027** filing-window caveat.
- **PIT, deductions & Budget 2027:** updated qualifying child (Act III/2026) to **not over 18** / **not over 23** in full-time education; renamed `parent_0` to **`parent_existing`** (existing parent computation, not childless); added non-dom €5,000 narrow-conditions note, 2026 **€12,000** employment deduction (single income ≤€12,445), **100% pension exclusion up to €37,104**, **€4,500 care-home deduction** (Act III/2026), and **Budget 2027 speech** items clearly marked *announced, not enacted* (child zero bands €20k/€16k/€30k/€24k & €6.41 COLA).
- **Inbound regimes & property reliefs:** updated **LN 195/2026 ITP** (eff. 1 Jan 2027) minima to **€35,000** (GRP / EU-EEA-Swiss), **€15,000** (Retired Pensioner), **€20,000** (UN Pensioner) with apps by 31 Dec 2026 keeping old rules; fixed **LN 20/2026 Highly Skilled** (qualifications **OR** ≥5 yrs' comparable experience; removed standalone "Manufacturing" & unverified ">25% equity"); added **31 Dec 2026 sunset** on UCA €750k & 1.5% intra-family reliefs + **€400k inherited own-residence 3.5%** duty.
- **Payroll, SSC & parameter regex:** added **Class 1 Cat E/F**, **Cat B 10% option** (pre-1962 cohort too), **Class 2 SP €31.97**, youth min wages **€222.66 / €219.82**, and 2026 annual leave **216 hours** (`192 + 24` for 3 rest-day holidays); fixed literal backslash escape in `tinRegex` (`/^(\d{9}|\d{7}[A-Za-z])$/`).
