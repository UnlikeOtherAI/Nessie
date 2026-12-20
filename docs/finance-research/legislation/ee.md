# Estonia (EE) — 2026 Commercial & Personal Financial & Tax Legislation Dossier

> **Verification Date:** 2026-12-20
> **Tax Year Covered:** 2026 (including mid-2025 permanent reforms, 1 October 2026 data-based TSD go-live, and enacted 2027 changes)
> **Scope:** Nessie CFO & Finance statutory reference and implementation specification
> **Companion Country Skills:** [SKILL.md](../../platform-skills/finance-accounting-ee/SKILL.md) · [employment.md](../../platform-skills/finance-accounting-ee/employment.md)

---

## Key 2025–2026 Reforms & Enacted 2027 Changes at a Glance

Estonia underwent a major wave of enacted and repealed fiscal changes between 2025 and 2026. Do **not** rely on stale 2024 news articles announcing a 2% corporate profit security tax or a 24% income tax rate for 2026:

| Measure | Prior Rule (≤ 2024 / 2025) | 2026 Rule (In Force 2026) | Enacted / Upcoming Change |
| --- | --- | --- | --- |
| **Corporate Income Tax (Distributed)** | 20/80 (14/86 regular dividends) | **22/78** (28.205% of net / **22%** of gross); **14/86 abolished 1 Jan 2025** | Planned 24% hike **cancelled** (Dec 2025) |
| **Corporate Income Tax (Retained)** | 0% | **0%** (deferred distribution model) | Proposed 2% security tax on profits **repealed mid-2025** |
| **2% Security / Defence Tax (*Julgeolekumaks*)** | Proposed 2% on salaries & profits | **CANCELLED / REPEALED** before taking effect | Only the 24% VAT increase survived permanently |
| **Standard VAT (*Käibemaks*)** | 20% (≤ 2023) / 22% (2024–H1 2025) | **24%** permanent (eff. **1 July 2025**) | 24% continues permanently |
| **Reduced VAT (Accommodation / Press)** | 9% / 5% (≤ 2024) | **13%** accommodation · **9%** press/books/pharma | Cash-basis legacy 9%/5% transitional window ends **31 Dec 2026** |
| **Personal Income Tax (*Tulumaks*)** | 20% (≤ 2024) / 22% (2025) | **22%** flat (planned 24% hike **cancelled**) | 22% continues |
| **PIT Basic Exemption (*Maksuvaba tulu*)** | Sliding scale €0–€654/mo (*maksuküür*) | **€700/mo (€8,400/yr) uniform** (eff. **1 Jan 2026**); **€776/mo (€9,312/yr)** pensionable age | "Tax hump" (*maksuküür*) **eliminated** |
| **National Minimum Wage** | €886/mo (2025 – Mar 2026) | **€946/mo (€5.67/hr)** eff. **1 April 2026** | Social tax min base stays **€886/mo** for all of 2026 |
| **Motor Vehicle Tax (*Automaks*)** | None | **In force** (eff. 1 Jan 2025): annual tax + one-time reg. fee | Continues |
| **E-Invoicing (B2B Buyer's Choice)** | B2G only (since 2019) | **EN 16931 right on demand** if buyer registered in Äriregister (eff. **1 July 2025**) | Continues (no central clearance hub) |
| **Data-Based TSD (Payroll)** | XML / manual Annexes 1 & 2 | **Live 1 October 2026** for Annexes 1 & 2 (**XBRL GL XML**, first due 10 Nov 2026; CSV upload continues through **31 Dec 2027**) | Annexes 3–8 conversion planned **2028** |
| **Data-Based VAT Return (KMD)** | Monthly KMD + KMD INF + VD | Still KMD/INF/VD for all of 2026 | **1 April 2027** (XBRL GL XML, absorbs VD; first due 20 May 2027) |
| **Audit / Review Thresholds** | Old lower thresholds | Increased under EU 2023/2775 (eff. Jan 2025, retro. FY 2024+) | Audit: > €5M rev / €2.5M assets / 50 emp |
| **Notary Fees (Real Estate)** | 2026 fee schedule | Valid through **31 Dec 2026** | **New higher notary fee schedule eff. 1 Jan 2027** |

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Attribute | Value / Detail |
| --- | --- |
| **Country Name** | Republic of Estonia (*Eesti Vabariik*) |
| **ISO 3166-1 Codes** | Alpha-2: `EE` · Alpha-3: `EST` · Numeric: `233` |
| **Currency** | Euro (`EUR`, `€`, ISO 4217 numeric `978`) |
| **Tax / Fiscal Year** | Individuals: calendar year (`1 Jan – 31 Dec`). Companies: 12-month financial year (*majandusaasta*), normally calendar year (up to 18 months on incorporation or fiscal-year change). |
| **Tax Authority** | Estonian Tax and Customs Board — **Maksu- ja Tolliamet (EMTA)** ([emta.ee/en](https://www.emta.ee/en)) |
| **Primary Tax Portal** | **e-MTA** ([emta.ee](https://www.emta.ee/en)) — digital filing, XML uploads, M2M data-based APIs, Employment Register (*TÖR*) |
| **Commercial Register** | **Äriregister** / e-Business Register ([ariregister.rik.ee](https://ariregister.rik.ee/eng)), Centre of Registers and Information Systems (**RIK**) |
| **Statistics Authority** | **Statistikaamet** / Statistics Estonia ([stat.ee/en](https://stat.ee/en)) — Intrastat dispatches |
| **Vehicle / Registration** | **Transpordiamet** / Transport Administration ([transpordiamet.ee](https://www.transpordiamet.ee/en)) — *Automaks* registration fee & technical specs |
| **Legal Gazette / Statutes** | **Riigi Teataja** ([riigiteataja.ee/en](https://www.riigiteataja.ee/en/)) |
| **EU Status** | EU Member State, Eurozone, Schengen; **no special VAT exclaves** |

### Statutory Identifiers, Validation Regexes & Checksum Algorithms

> [!IMPORTANT]
> **Critical Validation Note (`KMKR` vs `Registrikood`):**
> Estonia's **VAT number (`KMKR`) uses Modulo 10** (`[3, 7, 1, 3, 7, 1, 3, 7, 1]`), **NOT** Modulo 11! It is assigned sequentially upon VAT registration and **cannot** be derived mathematically from the 8-digit Registry Code. Always validate syntax + Mod-10 checksum locally and verify active registration online via EU VIES / EMTA lookup.
> By contrast, **Registry Code (`Registrikood`)** and **Personal ID Code (`Isikukood`)** both use **two-tier Modulo 11** checksums.

| Identifier | Estonian Name | Format & Validation Regex | Checksum / Derivation & Test Vector |
| --- | --- | --- | --- |
| **VAT Number** | *KMKR-number* (*Käibemaksukohustuslase number*) | `EENNNNNNNNC` <br> `^EE\d{9}$` | **Modulo 10** on all 9 digits with repeating weights **`[3, 7, 1, 3, 7, 1, 3, 7, 1]`**: valid iff `sum(d[i] * w[i]) % 10 == 0` (equivalently `d9 = (10 - (sum8 % 10)) % 10`). **Synthetic valid example:** `EE100258529` (`3+0+0+6+35+8+15+14+9 = 90`, `90 % 10 = 0`). **EU SME VAT exemption suffix:** `EX` (for cross-border SME scheme). |
| **Company Registry Code** | *Registrikood* | `NNNNNNNC` (8 digits) <br> `^[1789]\d{7}$` | First digit: `1` commercial (`OÜ`, `AS`, etc.), `7` state/local, `8` NGO (*MTÜ*), `9` foundation (*SA*). **Two-tier Modulo 11** on digits `d1..d7`: <br>1. Weights **`[1, 2, 3, 4, 5, 6, 7]`** → `r = sum % 11`. If `r < 10`, `C = r`. <br>2. If `r == 10`, secondary weights **`[3, 4, 5, 6, 7, 8, 9]`** → `r2 = sum2 % 11`. If `r2 < 10`, `C = r2`, else `C = 0`. <br>**Test vectors:** `14532901` (1st pass: `100 % 11 = 1`); `10000062` (triggers 2nd pass). |
| **Personal Identity Code** | *Isikukood* | `GYYMMDDSSSC` (11 digits) <br> `^[1-6]\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{4}$` | `G` = century & sex (`1/2` 1800s M/F, `3/4` 1900s M/F, `5/6` 2000s M/F). Strictly validate Gregorian calendar date `YYMMDD` (not in future for natural persons). `SSS` = daily serial (**`000–999`**). **Two-tier Modulo 11** on `d1..d10`: <br>1. Weights **`[1, 2, 3, 4, 5, 6, 7, 8, 9, 1]`** → if `r < 10`, `C = r`. <br>2. If `r == 10`, secondary weights **`[3, 4, 5, 6, 7, 8, 9, 1, 2, 3]`** → if `r2 < 10`, `C = r2`, else `C = 0`. <br>**Classic test vector:** `37605030299` (male born 1976-05-03). |
| **Invoice Reference No.** | *Viitenumber* | 2–20 digits <br> `^\d{2,20}$` | Estonian **7-3-1 Modulo 10** check digit applied right-to-left (weights `7, 3, 1, 7, 3, 1, ...`); check digit completes sum to next multiple of 10. Used for automated domestic bank reconciliation. |
| **E-Invoice / Peppol ID** | *E-arve aadress* | Peppol BIS 3.0 / `0191:<8-digit Registrikood>` | No central clearance portal. Receiver opt-in flag stored publicly in **Äriregister** (`e-arve vastuvõtja`). |

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporate Income Tax (*Ettevõtte tulumaks*) — Distributed-Profit Model

Estonia operates the EU's benchmark **deferred, distribution-based corporate income tax** regime under the Income Tax Act (*Tulumaksuseadus*):

- **Retained & Reinvested Profits:** **0% CIT**. Active profits, capital gains, interest, and royalties retained inside an Estonian company (*OÜ*, *AS*) or reinvested in the business face zero corporate tax until distributed.
- **Distributed Profits (Effective 1 January 2025 & Continuing in 2026):**
  - Standard rate: **22/78 of the net distribution** (= **28.2051%** of net dividend paid = **22.00%** of gross profit allocation).
  - Formula:
    - From net dividend `D_net`: `CIT = D_net × 22 / 78`
    - From gross profit allocation `D_gross`: `CIT = D_gross × 0.22`, `D_net = D_gross × 0.78`
  - Also applies to **deemed profit distributions**: fringe benefits (*erisoodustused* — which also attract **33% social tax** on grossed-up value; **employee health-promotion exemption: €400/yr**), gifts/donations/entertainment above statutory allowances, non-business expenses (*ettevõtlusega mitteseotud kulud*), and hidden profit distributions / transfer-pricing adjustments.
  - **Credit Institutions Advance CIT:** **18%** quarterly advance income tax on profits earned by credit institutions (banks).
- **Abolition of 14/86 Regular-Dividend Rate (1 Jan 2025):**
  - The legacy **14/86** reduced rate for regularly distributed dividends (3-year average) was **abolished effective 1 January 2025**, together with the associated **7% personal withholding tax** on new distributions to individuals.
  - **Transitional rule for legacy reserves:** Profits *already* taxed at 14/86 on or before 31 December 2024 may still be redistributed tax-free to ≥10% corporate shareholders; if redistributed to natural persons from those legacy reserves, the historical **7% WHT** continues to apply under transition provisions.
- **Status of the Proposed 2% Security / Defence Tax (*Julgeolekumaks*) & 24% CIT Hike:**
  - **2% Corporate Profit Security Tax:** **FULLY REPEALED / ABANDONED** in mid-2025 before ever taking effect. There is **NO** 2% annual accounting-profit tax in Estonia in 2026.
  - **Planned 24% CIT/PIT Rate for 2026:** **CANCELLED** by the *Riigikogu* in December 2025. The **22/78** CIT rate and **22%** PIT rate remain in force for 2026.
  - **Permanent Offset:** The **24% standard VAT rate** (effective 1 July 2025) was retained permanently as the core fiscal revenue measure.
- **Monthly Filing & Payment (No Annual CIT Return):**
  - Declared on **TSD Annex 7** (distributions, equity payouts, deemed distributions) and **Form INF 1** (beneficiary/recipient details) via **e-MTA**, due by the **10th day of the month following the payout/taxable event** (moved to next business day if weekend/holiday).
  - Companies pay **0 EUR** CIT in months with no distributions or deemed distributions.
- **Loss Carryforward:** Not applicable in the traditional sense because retained accounting losses naturally reduce distributable equity under the deferred-distribution model.
- **Pillar Two (Council Directive (EU) 2022/2523):**
  - **Deferred under Article 50:** Because Estonia hosts 12 or fewer Ultimate Parent Entities (UPEs) of in-scope MNE groups (≥ €750M consolidated revenue), Estonia officially notified the European Commission to **defer both the IIR and UTPR** for up to **6 consecutive fiscal years** starting 31 December 2023 (i.e., deferred through fiscal years beginning before **31 December 2029**).

### 2.2 Value Added Tax (*Käibemaks* — KMD)

| Category | 2026 Rate | Scope & Statutory Notes |
| --- | --- | --- |
| **Standard Rate** | **24%** | Default for most goods & services. Effective **1 July 2025** (permanent; replaced 22%). |
| **Reduced Rate — Accommodation** | **13%** | Accommodation services, including accommodation with breakfast. |
| **Reduced Rate — Books / Press / Pharma** | **9%** | Books and educational literature (physical & electronic), press publications (physical & digital), listed medicines and medical devices. |
| **Zero-Rated (`0%`)** | **0%** | Extra-EU exports, intra-EU B2B supplies of goods, international passenger/freight transport, qualifying cross-border services. |
| **Exempt (No Input Deduction)** | Exempt | Healthcare, education, financial & insurance services, postal services, residential real estate leasing & non-new real estate sales (subject to optional VAT election rules for commercial property). |

> **Transitional Cash-Basis Rule (Ends 31 December 2026):** Through **31 December 2026**, cash-basis VAT taxpayers may still apply legacy **9%** (accommodation) or **5%** (press publications) **only if both the invoice and the qualifying supply/dispatch predated 1 January 2025**. Preserve original invoice date, delivery date, and payment date on working papers.

- **Registration Thresholds:**
  - **Domestic mandatory threshold:** **€40,000** taxable turnover in a calendar year (measured cumulatively from 1 January).
  - **EU Cross-Border SME Scheme (eff. 1 Jan 2025):** Total EU-wide annual turnover ≤ **€100,000** (current & prior year) and below each target Member State's domestic threshold (`€40,000` in Estonia). Estonian businesses apply via e-MTA for an **`EX`** suffix number to claim VAT exemptions across participating EU states.
  - **Limited VAT liability (*piiratud maksukohustuslane*):** Applies to non-registered entities purchasing reverse-charge cross-border services or exceeding intra-EU goods acquisition threshold (€10,000/yr).
- **Filing Forms, Thresholds & Deadlines:**
  - **KMD** (VAT return) & **KMD INF** (invoice-level annex): **Monthly**, due by the **20th day of the following month** (return & payment).
    - **KMD INF Part A (Sales):** Domestic B2B invoices reported when cumulative net taxable turnover per domestic counterparty ≥ **€1,000** (excl. VAT) in the tax period.
    - **KMD INF Part B (Purchases):** Tested **independently** of Part A — domestic B2B purchases reported when cumulative net amount per domestic supplier ≥ **€1,000** (excl. VAT) in the period. *(Example: €600 sale + €600 purchase with the same partner triggers **neither** Part A nor Part B.)*
  - **Form VD / VDP** (EU Recapitulative Statement / correction): Separate monthly filing for intra-EU supplies of goods, services, triangulation, and call-off stock, due **20th of the following month**. Must reconcile to KMD.
  - **Intrastat (2026):** Reported monthly to **Statistikaamet** by the **14th day of the following month**.
    - **Dispatches threshold (2026):** **€325,000 / year**.
    - **Arrivals reporting:** **Abolished** (compiled via EU mirror/administrative data).
  - **FX Conversion:** Foreign-currency invoices must be converted to EUR using the **European Central Bank (ECB)** reference exchange rate published on the date of supply / tax point (or prior working day). Retain original currency, amount, and dated ECB rate.
  - **Future Transition (1 April 2027):** Data-based VAT reporting goes live for the April 2027 period (first filing due **20 May 2027**). Traditional KMD INF Parts A/B are replaced by four transaction data feeds (sales, reverse-charge acquisitions, calculated items, purchases), **VD is absorbed**, and M2M submissions use **XBRL GL XML**. Invoices < €1,000 and B2C remain excluded from transaction-level reporting.

### 2.3 Withholding Taxes (WHT — Outbound Cross-Border Payments)

| Payment Type | Statutory WHT Rate | Relief / Exemptions & Conditions |
| --- | --- | --- |
| **Dividends** | **0%** | No WHT at shareholder level — profits are taxed via **22/78 CIT** at the distributing company level. *(Legacy transitional exception: **7% WHT** may apply if paid to individuals strictly out of pre-2025 reserves previously taxed at 14/86.)* |
| **Interest (Corporate, arm's-length)** | **0%** | No WHT on outbound arm's-length interest paid to non-resident legal entities. *(Non-market / excessive interest may be recharacterized as deemed profit distribution. Interest paid to resident individuals is generally taxed at 22% PIT unless exempt.)* |
| **Royalties** | **10%** | Domestic statutory rate on IP/copyright/patent/industrial-equipment royalties to non-residents. Reduced to **0%** under the **EU Interest & Royalties Directive** (≥25% qualifying EU/Swiss holding held for **at least 2 years**) or reduced/exempt under applicable **Double Taxation Treaty (DTT)**. |
| **Technical / Mgmt Fees (Estonian source)** | **10% / 22%** | Payments to non-residents for services physically rendered in Estonia (10%) or board/supervisory fees to non-resident members (22% PIT, regardless of where duties performed). |
| **Blacklisted / Low-Tax Jurisdictions** | **22%** | Payments for services to entities in EU non-cooperative jurisdictions trigger heightened WHT. |

### 2.4 Local, Environmental & Transaction Taxes

- **Land Tax (*Maamaks*):**
  - State tax where **100% of revenue goes to local municipalities (*KOV*)**. Calculated on official assessed taxable land value × municipal rate within national statutory bands:
    - Residential & yard land: **0.1% – 1.0%**
    - Agricultural / profit-yielding land: **0.1% – 0.5%**
    - Commercial / industrial / other land: **0.1% – 2.0%**
  - **Annual Increase Cap:** Municipalities set a year-on-year increase cap between **10% and 100%** (minimum €5 bump if percentage yields less, capped at raw assessed tax) to smooth periodic land revaluations.
  - **Payment Deadlines:** Total ≤ **€100** in a municipality → full payment due **31 March**. Total > **€100** → at least half (min €100) due **31 March**, remaining balance due **1 October**.
- **Motor Vehicle Tax (*Automaks*, effective 1 Jan 2025 & active in 2026):**
  - **Annual Motor Vehicle Tax (*Mootorsõidukimaks*):** Applies to registered M1/M1G passenger cars, N1/N1G vans, motorcycles, etc., based on registration status on **1 January**. For passenger cars (M1), calculated from: **€50 flat base part** + **CO₂ emissions component** + **vehicle gross mass component** (age reductions apply for older vehicles; **8–9 seat M1 minibuses use N-category Automaks** rules). Billed by EMTA in two equal installments: **15 June** and **15 December**.
  - **One-Time Registration Fee (*Registreerimistasu*):** Administered by **Transpordiamet** prior to first Estonian registration **or** upon the *first ownership change* after 1 Jan 2025 of a previously registered vehicle where the fee has not yet been paid. Based on base + CO₂ + mass (scaled by age). Subsequent resales after fee payment incur no registration fee.
- **Real Estate Transfer Tax / Stamp Duty:** **None (0%)**. Property closings incur only:
  - **Notary fee (*notaritasu*):** Statutory value-scaled fee + **24% VAT** *(e.g. on €150,000 sale: ~€474.20 + €113.81 VAT = ~€588.01 valid through 31 Dec 2026; **major fee increase enacted from 1 Jan 2027 — bilateral notary fee €564 ex-VAT**)*.
  - **Land Register state fee (*riigilõiv*, State Fees Act Annex 2):** VAT-exempt statutory fee for ownership entry (**€110** up to €102,260; **€295** up to €255,650); **50% reduction** covers **spouse / registered partner / direct ascendant / descendant on transfers** (not only gifts), and **75% reduction** covers **siblings / their children**.
  - Separate mortgage notary + state fees apply if bank-financed (calculated on 2/3 of mortgage amount).

### 2.5 Statutory Accounting, Size Categories, Audit & Retention

- **Accounting Standards:** **Estonian Financial Reporting Standard (*EFS* / Eesti finantsaruandluse standard)** — aligned with SME IFRS — or full **EU-endorsed IFRS** (mandatory for listed/public-interest entities, optional for others).
- **Accounting Act § 3 Size Categories (in force 17 Jan 2025; EU Delegated Directive 2023/2775, retroactive to FYs starting ≥ 1 Jan 2024):**
  A company qualifies if it does **not** exceed at least **2 of 3** limits (category changes after **two consecutive balance-sheet dates**):

| Category | Total Assets | Net Annual Revenue | Avg. Employees | Annual Report Scope |
| --- | --- | --- | --- | --- |
| **Micro (*Mikroettevõtja*)** | ≤ **€450,000** | ≤ **€900,000** | ≤ **10** | Abridged balance sheet, income statement, brief notes; **management report optional** |
| **Small (*Väikeettevõtja*)** | ≤ **€7,500,000** | ≤ **€15,000,000** | ≤ **50** | Abridged accounts + **mandatory management report** |
| **Medium (*Keskmine*)** | ≤ **€25,000,000** | ≤ **€50,000,000** | ≤ **250** | Full annual report (cash flow, equity changes, full notes, management report) |
| **Large (*Suurettevõtja*)** | > **€25,000,000** | > **€50,000,000** | > **250** | Full annual report + statutory full audit |

- **Statutory Review & Audit Thresholds (*Audiitortegevuse seadus*, separate from size classes, EU 2023/2775 adjusted):**

| Assurance Tier | 2-of-3 Criteria (Exceeded) | OR Any Single 3× Indicator (Exceeded) |
| --- | --- | --- |
| **Mandatory Review (*Ülevaatus*, limited assurance)** | Revenue > **€2,000,000** · Assets > **€1,000,000** · Employees > **24** | Revenue > **€6,000,000** · Assets > **€3,000,000** · Employees > **72** |
| **Mandatory Full Audit (reasonable assurance)** | Revenue > **€5,000,000** · Assets > **€2,500,000** · Employees > **50** | Revenue > **€15,000,000** · Assets > **€7,500,000** · Employees > **180** |

  *Mandatory regardless of size:* Public limited companies (*AS*) with >2 shareholders, state/public-law entities, qualifying foundations (*SA*), and parent groups breaching consolidated thresholds.
- **Annual Report Filing (*Majandusaasta aruanne*):**
  - Submitted electronically via **e-Äriregister** in structured **XBRL** taxonomy format.
  - **Deadline:** Within **6 months** after financial year end (**30 June 2027** for FY 2026 calendar-year companies). Applies equally to **dormant / zero-activity** companies.
  - Late-filing penalties: automated warnings, fines on company/board, public registry flags, and eventual **compulsory deletion (*sunniviisiline kustutamine*)**.
- **Document Retention:**
  - **Accounting source documents, journals & ledgers:** **7 years** from the end of the relevant financial year (Accounting Act §§ 6–12); 7 years from expiry for long-term rights/liabilities.
  - **VAT invoices:** **7 years** from issue or receipt with original invoice information intact (VAT Act §§ 27, 36–37); import declarations track separately.
  - **Employment contracts & written terms:** **10 years** post-termination (Employment Contracts Act § 5).

### 2.6 E-Invoicing & Digital Tax Reporting

- **B2G Mandatory:** Structured e-invoices mandatory for all public-sector buyers since 2019.
- **B2B "Buyer's Choice" Mandate (Effective 1 July 2025):**
  - Any accounting entity may opt in by registering as an **e-invoice receiver (*e-arve vastuvõtja*)** in **Äriregister**.
  - Suppliers are legally obliged to send a structured **EN 16931** e-invoice (default; e.g., **Peppol BIS Billing 3.0**, UBL / CII) to any registered receiver unless both parties agree to another format (e.g., legacy Estonian XML **EVS 923 / e-arve**). Buyers may refuse non-compliant PDF/paper invoices.
  - **Decentralized transport:** No central government clearance platform; invoices circulate via **Peppol** or certified local e-invoice operators.
- **EMTA Digital Declaration Formats:**
  - **KMD & KMD INF (2026):** Structured XML matching **`vatdeclaration.xsd`** (and sample templates via EMTA technical portal) or web/CSV upload in e-MTA.
  - **Data-Based TSD (Live 1 October 2026):** Employee payout annexes (**Annexes 1 & 2**) shifted to transaction-level data submission in **XBRL GL XML** (not JSON) from accounting software via EMTA APIs (first due **10 November 2026**). **CSV upload continues through 31 December 2027**; conversion of **Annexes 3–8** (incl. corporate profit-distribution Annex 7) is planned for **2028**.
  - **Data-Based KMD (Planned 1 April 2027):** ERP/accounting M2M direct integration requires **XBRL Global Ledger (XBRL GL) XML**; technical software testing opens **11 January 2027**, portal file-upload testing opens **March 2027**.

---

## 3. Personal Taxes

### 3.1 Tax Residency & Expat / e-Residency Rules

- **Estonian Tax Residency Criteria:** An individual is a tax resident of Estonia (taxed on **worldwide income**) if **either** condition holds:
  1. Permanent place of residence (*elukoht*) is in Estonia (regardless of days spent), **OR**
  2. Physical presence of **≥ 183 days in any 12 consecutive calendar months** (rolling window across calendar years; arrival, departure, and partial days each count as full days).
- **Non-Residents:** Taxed only on Estonian-source income.
- **e-Residency Warning:** **e-Residency does NOT confer Estonian tax residency, physical residency, visa rights, or immunity from home-country taxation.** Foreign founders managing an Estonian *OÜ* from abroad risk creating a **Permanent Establishment (PE)**, triggering **Controlled Foreign Corporation (CFC)** rules, or shifting corporate tax residency via **Place of Effective Management (POEM)** in their home jurisdiction.

### 3.2 Personal Income Tax (*Tulumaks*) — 2026

| Parameter | 2026 Statutory Rule | Notes |
| --- | --- | --- |
| **Flat Tax Rate** | **22%** | Planned 2026 hike to 24% **cancelled** Dec 2025; no 2% security tax. |
| **General Basic Exemption (*Maksuvaba tulu*)** | **€700 / month (€8,400 / year)** | **Uniform regardless of income** eff. **1 Jan 2026** — the old sliding-scale *maksuküür* ("tax hump") is **completely eliminated**. Employee submits written application to **one** payer/employer. |
| **Pensionable-Age Basic Exemption** | **€776 / month (€9,312 / year)** | Applied automatically to state old-age pension; unused remainder can be assigned to an employer if pension < €776. |
| **III Pillar Voluntary Pension Deduction** | Up to **15% of taxable income**, max **€6,000 / yr** | Max annual tax saving at 22% = **€1,320**. |
| **Training, Gifts & Donations** | Combined cap **€1,200 / yr** *(and max **50% of taxable income**)* | Qualifying licensed education institutions & approved non-profits. |
| **Mortgage / Housing Loan Interest** | **€0 (Abolished)** | Eliminated starting tax year 2024; remains unavailable in 2026. |
| **Annual Return Window** | **15 February – 30 April** | Pre-filled return filed via **e-MTA**. Refunds roll out from early March; additional tax balance due **1 October**. |

### 3.3 Self-Employed: Entrepreneur Account (*Ettevõtluskonto*) & Sole Proprietor (*FIE*)

#### A. Entrepreneur Account (*Ettevõtluskonto* — LHV Bank Automated Regime)
- Designed for micro-entrepreneurs/freelancers providing services or selling goods without formal bookkeeping, monthly returns, or VAT registration (up to €40,000).
- **2026 Flat Tax Rates (auto-deducted on incoming receipts up to €40,000/yr; 40% excess rate repealed 1 Jan 2025):**
  - **20%** base (no Pillar II) — covers PIT, social tax & health insurance proportionally (no minimum monthly social tax floor; **health insurance cover requires ≥ €2,436.50/month receipts**).
  - **22%** (20% + **2%** Pillar II) · **24%** (20% + **4%** Pillar II) · **26%** (20% + **6%** Pillar II).
- **Over €40,000 / calendar year:** Crossing **€40,000** **ends the entrepreneur account regime** — continue as **FIE or OÜ** and review standard **VAT registration** requirements.
- **Company-Side CIT on Services:** A resident company paying a **service** fee onto an entrepreneur account owes **22/78 CIT** (declared on **TSD Annex 6 code 6080**; payments for **goods** do not trigger this CIT).
- **Limitation:** No business-expense deductions.

#### B. Sole Proprietor (*Füüsilisest isikust ettevõtja* — FIE)
- Must register in Äriregister; deducts documented business expenses; files annual **Form E** by **30 April**.
- **Personal Income Tax:** **22%** flat on net profit (after social tax adjustment & basic exemption).
- **Social Tax:** **33%** (20% pension + 13% health). Because social tax is self-deductible via the Form E formula, effective social tax on unadjusted net profit is `(Net Profit / 1.33) × 0.33`.
- **Advance Payments:** **Social tax** quarterly advances due **15 Mar, 15 Jun, 15 Sep, 15 Dec** (2026 minimum monthly base **€886** → min **€292.38/mo** = **€877.14/quarter**, €3,508.56/yr, unless exempt via concurrent employment/pension coverage). **PIT** advances due **15 Sep & 15 Dec only**.
- **Additional Agricultural & Forestry Deductions (Income Tax Act § 32):** Up to **€5,000/yr** extra deduction (no receipts needed) for self-produced unprocessed **agricultural products** (Form E line 2.4) and **separately** up to **€5,000/yr** for qualifying **forestry / timber / Natura 2000** income (Form E line 3.4). Cannot create a loss or carry forward.

### 3.4 Employment & Social Security Contributions (2026)

| Item | 2026 Rate / Amount | Payer / Base & Statutory Notes |
| --- | --- | --- |
| **Statutory Minimum Wage** | **€946 / mo** (**€5.67 / hr**) | Effective **1 April 2026** (Gov. Reg. 124032026005; Jan–Mar 2026 was €886). Normal full-time week: **40 hrs**. Annual leave: **28 calendar days**. |
| **Social Tax (*Sotsiaalmaks*)** | **33.0%** | **Employer** (20% state pension + 13% health). Uncapped. **2026 minimum monthly base = €886** → min **€292.38 / mo** even for part-time earners below €886 (unless exempt category). |
| **Employer Unemployment Insurance** | **0.8%** | **Employer** on gross pay (stops after reaching statutory old-age pensionable age). |
| **Employee Unemployment Insurance** | **1.6%** | **Employee** withheld from gross pay; **deductible** before calculating PIT base (stops at pensionable age). |
| **Mandatory Funded Pension (Pillar II)** | **0% / 2% / 4% / 6%** | **Employee** withheld from gross pay (rate selectable by joined individuals: 2% default, or 4%/6% voluntary step-up); **deductible** before calculating PIT base. |
| **Personal Income Tax Withholding** | **22.0%** | Withheld on `(Gross − Emp. Unemp. − Pillar II − Basic Exemption)`. Basic exemption = **€700/mo** (if employee opted in with this employer) or **€776/mo** (pensionable age). |
| **Employment Register (*TÖR*)** | Event-driven | Register **before work commences** (type, workplace, workload, start date); separately record suspensions/terminations. |
| **Sickness Benefit** | Days 1–3 unpaid | Employer pays **70%** for **days 4–8**; Health Insurance Fund (*Tervisekassa*) pays from **day 9+** (**daily cap €126.87/day**). |
| **TSD Reporting & Payment** | Monthly, due **10th** | Next calendar month. **Data-based TSD (Annexes 1 & 2, XBRL GL XML) live 1 Oct 2026** (first due 10 Nov 2026; CSV through 31 Dec 2027). |

### 3.5 Investments, Capital Gains & Crypto-Assets

- **Dividends from Estonian Companies (*OÜ* / *AS*):** Taxed at **22/78** corporate level → **0% additional PIT** for Estonian resident individuals (exempt from personal income tax upon receipt; *legacy exception: 7% WHT on distributions from pre-2025 14/86-taxed reserves*). Foreign dividends carry normal double-tax relief/credit checks.
- **Securities & Capital Gains:** **22% flat** PIT on realized gains (no holding-period exemption). Securities losses **offset gains** within the year and unused losses **carry forward** indefinitely if declared.
- **Investment Account (*Investeerimiskonto*):** Individual tax-deferral account regime — dividends, interest, and trading gains inside qualifying accounts are **not taxed annually**; 22% PIT applies only when **cumulative withdrawals exceed cumulative deposits**.
- **Cryptocurrency / Digital Assets (2026):**
  - Disposals (fiat cash-out, crypto-to-crypto swaps, paying for goods/services) are taxed at **22% flat** PIT.
  - **MiCA Split (2025/2026):**
    - Crypto-assets acquired via **MiCA-authorised** CASPs/issuers qualify for **Investment Account (*investeerimiskonto*)** deferral and **loss offset / carryforward** (reported in **Table 6.1** domestic MiCA / **Table 8.2** foreign MiCA).
    - Crypto on **non-MiCA platforms / self-custody DeFi** is excluded from *investeerimiskonto*, and **losses cannot be deducted or carried forward** (**Tables 6.3 / 8.3** non-MiCA).
  - **DAC8 / CARF:** Mandatory CASP identity & transaction data collection is **active throughout 2026**; first **filing due 30 June 2027** and automatic cross-border **exchange 30 September 2027** (covering FY 2026 transactions).
- **Primary Residence Exemption:** Sale of an individual's actual permanent/primary residence is **0% CGT**, usable **once every 2 years** (Income Tax Act § 15). EMTA checks actual occupancy (utilities, not merely population registry).

### 3.6 Wealth, Inheritance & Gift Taxes

- **Wealth Tax:** **None (0%)**.
- **Inheritance Tax:** **None (0%)** at acquisition (regardless of value or relationship). Subsequent sale of inherited assets may trigger 22% PIT unless exempt.
- **Gift Tax:** **None (0%)** between natural persons. Gifts made by an **Estonian company** are taxed at corporate level as non-business expenses / deemed distributions (22/78).

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 `EeCountryFinanceHandler` Parameter Table (2026)

| Parameter Key | Value / Specification | Notes |
| --- | --- | --- |
| `jurisdiction` | `'EE'` | ISO 3166-1 Alpha-2 |
| `currency` | `'EUR'` | ISO 4217; 2 decimal rounding (`ROUND_HALF_UP`) |
| `taxYear` | `2026` | Calendar year for PIT/VAT/TSD |
| `vatIdRegex` | `/^EE\d{9}$/` | Plus **Mod-10** weights `[3,7,1,3,7,1,3,7,1]`, `sum % 10 === 0` + online VIES/EMTA check |
| `companyRegCodeRegex` | `/^[1789]\d{7}$/` | Two-tier **Mod-11**: `[1..7]`, fallback `[3..9]`, else `0` |
| `personalIdRegex` | `/^[1-6]\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{4}$/` | Plus real calendar date check + two-tier **Mod-11**: `[1..9,1]`, fallback `[3..9,1..3]`, else `0` |
| `invoiceRefAlgo` | `estonian-731-mod10` | Optional *viitenumber* (`^\d{2,20}$`) |
| `vatRates` | `{ standard: 0.24, accommodation: 0.13, booksPressPharma: 0.09, zero: 0.00 }` | Standard 24% permanent since 2025-07-01; flag legacy cash-basis 9%/5% only for invoices & supplies < 2025-01-01 through 2026-12-31 |
| `vatRegistrationThreshold` | `40000` (domestic) / `100000` (EU SME `EX`) | Calendar year cumulative taxable turnover |
| `vatReturnDueDay` | `20` (following month) | `KMD`, `KMD INF` (≥ €1,000 **independent** Part A & Part B per partner excl. VAT), `VD` / `VDP` |
| `intrastatDispatchesThreshold` | `325000` (arrivals: `null` / abolished) | Due **14th** of following month to *Statistikaamet* |
| `citRetainedRate` | `0.00` | Estonian deferred distribution model |
| `citDistributedFactorNet` | `22 / 78` (`0.28205128...`) | Equals `0.22` on gross profit allocation; `14/86` **disabled** post-2024 except legacy reserve tracker flag |
| `securityTax2026` | `0.00` | **Repealed mid-2025** — do NOT add 2% profit or PIT surcharge |
| `whtRates` | `{ dividends: 0.00, interestCorporate: 0.00, royalties: 0.10, legacyDiv14ReserveToIndividual: 0.07 }` | Royalties reducible to 0% via EU IRD / DTT |
| `pitFlatRate` | `0.22` | Annual return `02-15` to `04-30`; balance due `10-01` |
| `pitBasicExemptionMonthly` | `700.00` (standard) / `776.00` (pensionable age) | Uniform (no taper / no *maksuküür*); requires single-employer opt-in flag |
| `pitAnnualDeductions` | `{ pillar3MaxPct: 0.15, pillar3MaxEur: 6000, trainingDonationsMaxEur: 1200, trainingDonationsMaxIncomePct: 0.50, mortgageInterest: 0 }` | Mortgage interest abolished since 2024 |
| `entrepreneurAccount` | `{ baseRate: 0.20, thresholdEur: 40000, addPillar2: true, healthInsMinMonthlyEur: 2436.50, corpServiceCitAnnex6Code: '6080' }` | 40% excess rate repealed 2025-01-01; crossing €40k ends regime; company pays 22/78 CIT on services only |
| `minWage2026` | `{ janToMarMonthly: 886.00, aprToDecMonthly: 946.00, aprToDecHourly: 5.67 }` | Effective 2026-04-01 |
| `socialTax` | `{ rate: 0.33, minMonthlyBase: 886.00, minMonthlyEur: 292.38, fieMinQuarterlyEur: 877.14 }` | Min base unchanged at €886 for all of 2026 |
| `unemploymentInsurance` | `{ employer: 0.008, employee: 0.016 }` | Employee portion deductible before PIT base; stops at pensionable age |
| `fundedPensionPillar2Options` | `[0.00, 0.02, 0.04, 0.06]` | Employee choice; deductible before PIT base |
| `tsdDueDay` | `10` (following month) | Data-based Annexes 1 & 2 (XBRL GL XML) from `2026-10-01`; CSV through `2027-12-31`; Annexes 3–8 planned `2028` |
| `annualReportDeadlineMonths` | `6` | XBRL via *e-Äriregister* (`06-30` for calendar year) |
| `auditThresholds` | `{ review: { rev: 2000000, assets: 1000000, emp: 24 }, audit: { rev: 5000000, assets: 2500000, emp: 50 } }` | 2-of-3 rule; also trigger on any single indicator > 3× threshold |
| `retentionYears` | `{ accountingAndVat: 7, employmentContractsPostExit: 10 }` | Accounting Act §§ 6–12, VAT Act §§ 27/36–37, ECA § 5 |
| `eInvoicing` | `{ standard: 'EN 16931', profile: 'Peppol BIS 3.0', b2bTrigger: 'ariregister_opt_in', effectiveFrom: '2025-07-01' }` | Check buyer opt-in flag in Äriregister before issuing invoices |
| `exportDialects` | `['emta_kmd_xml_vatdeclaration_xsd', 'emta_kmd_inf_xml', 'emta_vd_xml', 'emta_tsd_annex7_xml', 'emta_tsd_databased_xbrl_gl_xml_2026_10', 'emta_kmd_xbrl_gl_2027_04']` | Versioned per period: pre-2026-10 TSD XML vs Oct 2026+ data-based XBRL GL XML Annex 1/2 (CSV through 2027-12-31); prepare XBRL GL for Apr 2027 KMD |

### 4.2 Complete 2026 Worked Demo Scenario (Estonian *OÜ*)

**Entity Setup:**
- **Company:** *DemoTech OÜ* (Estonian tax resident, ordinary VAT payer registered in Äriregister, calendar FY 2026, not in legacy 14/86 reserve status).
- **Employee:** 1 full-time Estonian tax-resident employee, gross salary **€3,500.00 / month** (€42,000.00 / year), opted in to the **€700.00 / month** uniform basic exemption, enrolled in **2% Pillar II** mandatory funded pension.
- **FY 2026 Profit & Distribution:** Pre-CIT profit **€100,000.00**:
  - **€50,000.00** retained/reinvested in the *OÜ*
  - **€50,000.00** gross profit allocated to dividend payout → **€39,000.00 net dividend** paid to Estonian resident individual shareholder.
- **Illustrative Annual Trading (24% VAT, all domestic B2B):** Revenue **€160,000.00** excl. VAT − Payroll ER cost **€56,196.00** − VAT-deductible other OpEx **€3,804.00** excl. VAT = **€100,000.00** pre-CIT profit.

#### A. Monthly & Annual Payroll (TSD Annex 1 — Due 10th of Following Month)

| Line Item | Formula / Rate | Monthly (€) | Annual 12 mo (€) |
| --- | --- | ---: | ---: |
| Gross Salary | Agreed | `3,500.00` | `42,000.00` |
| − Employee Unemployment Insurance | `1.6% × 3,500.00` | `56.00` | `672.00` |
| − Employee Pillar II Funded Pension | `2.0% × 3,500.00` | `70.00` | `840.00` |
| − Uniform Basic Exemption (2026) | Opt-in, no income taper | `700.00` | `8,400.00` |
| **= PIT Taxable Base** | `3,500 − 56 − 70 − 700` | **`2,674.00`** | **`32,088.00`** |
| − Personal Income Tax (PIT) | `22.0% × 2,674.00` | `588.28` | `7,059.36` |
| **= Net Salary Paid to Employee** | `3,500 − 56 − 70 − 588.28` | **`2,785.72`** | **`33,428.64`** |
| + Employer Social Tax (*Sotsiaalmaks*) | `33.0% × 3,500.00` *(> €886 min base)* | `1,155.00` | `13,860.00` |
| + Employer Unemployment Insurance | `0.8% × 3,500.00` | `28.00` | `336.00` |
| **= Total Employer Payroll Cost** | `3,500 + 1,155 + 28` | **`4,683.00`** | **`56,196.00`** |
| **= Total TSD Remittance to EMTA** | `PIT + EmpUnemp + Pillar2 + ER Social + ER Unemp` | **`1,897.28`** | **`22,767.36`** |
| *Check: Net + Total TSD == Total ER Cost* | `2,785.72 + 1,897.28` | **`4,683.00`** ✓ | **`56,196.00`** ✓ |

*Sensitivity — Employee Pillar II Option at €3,500.00 Gross/mo:*

| Pillar II Rate | Pillar II (€) | PIT Base (€) | PIT 22% (€) | Net Pay (€) |
| --- | ---: | ---: | ---: | ---: |
| **0%** | `0.00` | `2,744.00` | `603.68` | `2,840.32` |
| **2%** *(demo base)* | `70.00` | `2,674.00` | `588.28` | `2,785.72` |
| **4%** | `140.00` | `2,604.00` | `572.88` | `2,731.12` |
| **6%** | `210.00` | `2,534.00` | `557.48` | `2,676.52` |

#### B. Corporate Income Tax on €100,000 Profit (TSD Annex 7 + INF 1)

| Allocation | Amount (€) | CIT Rule | CIT Payable (€) | Shareholder Additional PIT |
| --- | ---: | --- | ---: | --- |
| **Retained / Reinvested Profit** | `50,000.00` | Deferred (0%) + *2% security tax repealed* | **`0.00`** | N/A |
| **Distributed Dividend (Gross Allocation)** | `50,000.00` | `22/78 × €39,000.00 net` (`22% × €50,000.00`) | **`11,000.00`** | **`0.00`** *(already taxed at OÜ)* |
| *Net Dividend Cash Paid to Shareholder* | `39,000.00` | `50,000.00 − 11,000.00` | — | **€39,000.00 received net** |

*Filing deadline:* **10th of the month following actual dividend payment** via **TSD Annex 7** + **INF 1** (beneficiary registry).

#### C. Illustrative Annual VAT Summary (24% Standard Rate — KMD Due 20th Monthly)

| Item | Net Amount (€) | VAT 24% (€) | Gross Invoice Total (€) |
| --- | ---: | ---: | ---: |
| Domestic B2B Sales (Output VAT) | `160,000.00` | `38,400.00` | `198,400.00` |
| VAT-Deductible Other OpEx (Input VAT) | `3,804.00` | `912.96` | `4,716.96` |
| **Net VAT Payable to EMTA (FY total)** | — | **`37,487.04`** | — |

*(Note: Payroll of €56,196.00 is outside VAT scope. Domestic counterparty sales/purchases ≥ €1,000 excl. VAT in a given month are listed individually on KMD INF Parts A/B.)*

#### D. Consolidated FY 2026 Cash Remittances to EMTA

| Tax / Contribution Stream | Annual Cash Remitted (€) |
| --- | ---: |
| Monthly Payroll TSD (`12 × €1,897.28`: PIT + SS + Unemp + Pillar II) | `22,767.36` |
| Corporate Income Tax on Dividend (`TSD Annex 7`, 22/78 × €39,000) | `11,000.00` |
| Net VAT Payable (`KMD`, 24% output − 24% input) | `37,487.04` |
| **Total Cash Taxes & Contributions Remitted to EMTA** | **`71,254.40`** |

*(Retained earnings remaining inside DemoTech OÜ cash/equity reserves: **€50,000.00**, taxed at €0.00 until distributed.)*

---

## 5. Official Sources & Verification Date

**Verified:** **2026-12-20**

### Authoritative Government & Statutory Portals
- **Estonian Tax and Customs Board (EMTA) — Tax Rates & Income/Social Taxes:** [emta.ee/en — Tax Rates](https://emta.ee/en/business-client/taxes-and-payment/income-and-social-taxes/tax-rates)
- **EMTA — Basic Exemption (2026 Uniform €700 / €776):** [emta.ee/en — Calculation of Basic Exemption](https://www.emta.ee/en/private-client/taxes-and-payment/tax-incentives/calculation-basic-exemption)
- **EMTA — Corporate Tax & TSD Declarations:** [emta.ee/en — Submission of Declaration Form TSD](https://www.emta.ee/en/business-client/taxes-and-payment/income-and-social-taxes/submission-declaration-form-tsd)
- **EMTA — Social Tax & Minimum Rate (€886 / €292.38):** [emta.ee/en — Social Tax](https://www.emta.ee/en/business-client/taxes-and-payment/income-and-social-taxes/social-tax)
- **EMTA — VAT (24% Standard, 13%, 9%, 0%):** [emta.ee/en — Value Added Tax Rates](https://emta.ee/en/business-client/taxes-and-payment/value-added-tax/vat-rates-and-supply-exempt-tax/value-added-tax-rates)
- **EMTA — Filing KMD, KMD INF & VD/VDP:** [emta.ee/en — Filing VAT Returns and Reports](https://emta.ee/en/business-client/taxes-and-payment/value-added-tax/filing-vat-returns-and-reports) · [KMD INF Guide (ENG PDF)](https://www.emta.ee/sites/default/files/documents/2025-07/vorm_kmd_inf_2025_07_eng.pdf) · [VD & VDP](https://emta.ee/en/business-client/taxes-and-payment/tax-returns-exchange-information/vat-return-forms-vd-and-vdp)
- **EMTA — Data-Based VAT Return (April 2027):** [emta.ee/en — Data-Based VAT Returns 2027](https://www.emta.ee/en/business-client/taxes-and-payment/value-added-tax/filing-vat-returns-and-reports/submission-vat-returns-will-become-data-based-2027)
- **EMTA — Technical XML/XSD Specifications:** [emta.ee/en — Technical Information of Services](https://emta.ee/en/business-client/e-services-training/technical-information-services)
- **EMTA — Entrepreneur Account (*Ettevõtluskonto*):** [emta.ee/en — Entrepreneur Account](https://www.emta.ee/en/business-client/registration-business/entrepreneur-account)
- **EMTA — Employment Register (*TÖR*):** [emta.ee/en — Employment Registration](https://www.emta.ee/en/business-client/registration-business/employment-register/employment-registration)
- **EMTA — Land Tax (*Maamaks*):** [emta.ee/en — Land Tax](https://www.emta.ee/en/private-client/taxes-and-payment/other-taxes/land-tax)
- **EMTA — Motor Vehicle Tax (*Automaks*):** [emta.ee/en — Motor Vehicle Tax](https://www.emta.ee/en/private-client/taxes-and-payment/other-taxes/motor-vehicle-tax)
- **Ministry of Finance — E-Invoicing (EN 16931 / Buyer's Choice):** [fin.ee — E-Invoices](https://www.fin.ee/finantspoliitika-valissuhted/arvestusvaldkond/raamatupidamise-algdokumendid-arved-e-arved)
- **Estonian e-Business Register (Äriregister):** [ariregister.rik.ee/eng](https://ariregister.rik.ee/eng)
- **Statistics Estonia (Intrastat):** [stat.ee/en](https://stat.ee/en)
- **Estonian Health Insurance Fund (*Tervisekassa*):** [tervisekassa.ee/en — Sickness Benefit](https://tervisekassa.ee/en/people/benefits-provided-health-insurance-fund/sickness-benefit)
- **Labour Inspectorate / Tööelu (Holidays):** [tooelu.ee/en — Holiday Schedule](https://www.tooelu.ee/en/27/holiday-schedule)

### Primary Legislation (*Riigi Teataja*)
- **Accounting Act (*Raamatupidamise seadus*, incl. §§ 6–12 & EU 2023/2775 thresholds):** [riigiteataja.ee/en/tolge/pdf/510072025005](https://www.riigiteataja.ee/en/tolge/pdf/510072025005)
- **Value-Added Tax Act (*Käibemaksuseadus*, §§ 27, 36–37):** [riigiteataja.ee/en/akt/530122025010](https://www.riigiteataja.ee/en/akt/530122025010)
- **Taxation Act (*Maksukorralduse seadus*, § 89):** [riigiteataja.ee/en/eli/ee/505012026004/consolide/current](https://www.riigiteataja.ee/en/eli/ee/505012026004/consolide/current)
- **Employment Contracts Act (*Töölepingu seadus*, § 5):** [riigiteataja.ee/en/akt/520032023012?leiaKehtiv=](https://www.riigiteataja.ee/en/akt/520032023012?leiaKehtiv=)
- **2026 Minimum Wage Government Regulation (€946 / €5.67 eff. 1 Apr 2026):** [riigiteataja.ee/akt/124032026005.pdf](https://www.riigiteataja.ee/akt/124032026005.pdf#page=1)

---

### Grok 4.7 Review Verification (`2026-12-20`)

Corrections applied following Grok 4.7 statutory review and Python arithmetic re-check:
- **Accounting Act § 3 (in force 17 Jan 2025):** Updated Medium/Large cutoff from €20M/€40M to **€25,000,000 assets / €50,000,000 revenue / 250 employees**.
- **Entrepreneur Account (*Ettevõtluskonto*):** Removed repealed **40% excess rate** (repealed 1 Jan 2025) and `excessRate: 0.40`; flat **20%** (+ 2/4/6% Pillar II); crossing €40,000 ends regime (FIE/OÜ + VAT review); added company-side **22/78 CIT on services** (TSD Annex 6 code **6080**, not goods) and **≥ €2,436.50/mo** health insurance threshold.
- **Data-Based TSD (1 Oct 2026):** Corrected format to **XBRL GL XML** (renamed dialect to `emta_tsd_databased_xbrl_gl_xml_2026_10`); noted CSV continues through **31 Dec 2027** and Annexes 3–8 conversion is planned for **2028**.
- **Isikukood `SSS` Serial:** Updated range from `001–710` to **`000–999`**.
- **Land-Register & Notary Fees:** Updated State Fees Act Annex 2 (**€110** ≤ €102,260, **€295** ≤ €255,650, VAT-exempt; 50% reduction on transfers to spouse/registered partner/direct ascendant/descendant, 75% siblings/their children) and bilateral notary fee **€564 ex-VAT** from 1 Jan 2027.
- **Additional Statutory Notes:** Added credit institution advance CIT **18%**, employee health-promotion fringe exemption **€400/yr**, training+donations **50% taxable income** cap, Tervisekassa daily sick cap **€126.87/day**, 8–9 seat M1 minibuses under N-category Automaks, FIE PIT advances **15 Sep & 15 Dec only**, EU IRD **2-year** holding rule (≥ 25%), and DAC8 filing **30 Jun 2027** / exchange **30 Sep 2027** with tables **6.1** (domestic MiCA), **8.2** (foreign MiCA), and **6.3/8.3** (non-MiCA).
