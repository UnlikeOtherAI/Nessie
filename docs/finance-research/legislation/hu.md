# Hungary (HU) — 2026 Commercial & Personal Financial and Tax Legislation Dossier

> **Research & Verification Date:** 2026-12-20  
> **Scope:** Current 2026 statutory law (plus enacted 2027 reforms adopted in late 2026, including Acts LXXV, LXXVI, LXXVII, LXXIX, and LXXX of 2026)  
> **Primary Authorities:** National Tax and Customs Administration (**NAV**, `nav.gov.hu`), Magyar Közlöny (`magyarkozlony.hu`), Central Bank of Hungary (**MNB**, `mnb.hu`), Hungarian Central Statistical Office (**KSH**, `ksh.hu`), Court of Registration / Ministry of Justice (`e-cegjegyzek.hu`, `e-beszamolo.im.gov.hu`)  
> **Existing Repo Skills Referenced:** [finance-accounting-hu/SKILL.md](../../platform-skills/finance-accounting-hu/SKILL.md) · [finance-accounting-hu/employment.md](../../platform-skills/finance-accounting-hu/employment.md)

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Attribute | Value / Statutory Rule |
| --- | --- |
| **ISO 3166-1 Codes** | Alpha-2: `HU` · Alpha-3: `HUN` · Numeric: `348` · EU Member State (EEA/Schengen; **non-Eurozone**) |
| **Currency** | **HUF** (`Ft`, Hungarian Forint; ISO 4217 numeric `348`). Under Act C of 2000 (Hungarian Accounting Act), entities may elect a **functional bookkeeping & reporting currency** other than HUF (commonly **EUR** or **USD**) if aligned with their primary economic environment and articles of association / accounting policy. |
| **Tax & Customs Authority** | **NAV** — *Nemzeti Adó- és Vámhivatal* (`https://nav.gov.hu`) |
| **Company Registry** | **Cégbíróság** (Court of Registration, Ministry of Justice) — *E-Cégjegyzék* (`https://www.e-cegjegyzek.hu`) |
| **Annual Accounts Portal** | **e-Beszámoló** (`https://e-beszamolo.im.gov.hu`) |
| **Central Bank / FX Authority** | **MNB** — *Magyar Nemzeti Bank* (`https://www.mnb.hu`) |
| **Statistical Office** | **KSH** — *Központi Statisztikai Hivatal* (`https://www.ksh.hu`) — administers Intrastat & average wage baseline |
| **Fiscal Year** | Default calendar year (**1 Jan – 31 Dec**). Non-calendar business years permitted under Act C of 2000. |
| **Digital Government Auth** | *Ügyfélkapu+* / *DÁP* (*Digitális Állampolgárság Program*) — required for eSZJA, eÁFA, and corporate portals (*Cégkapu*) |

### Statutory Identifier Regexes & Check-Digit Algorithms

| Identifier | Usage | Exact Regex | Structure & Check-Digit Algorithm |
| --- | --- | --- | --- |
| **EU VAT ID** (*Közösségi adószám*) | Intra-EU B2B trade, `26A60`, VIES | `^HU\d{8}$` | `HU` prefix + 8-digit core number (`törzsszám`). 8th digit must pass the Adószám Mod-10 check. |
| **Adószám** (Corporate / Sole Trader Tax Number) | Domestic invoicing, NAV Online Számla, all corporate filings | `^\d{8}-[1-5]-\d{2}$` (normalized compact: `^\d{8}[1-5]\d{2}$`) | **`XXXXXXXX-Y-ZZ`**: Digits 1–7 = sequence; Digit 8 = weighted Mod-10 check digit with weights `[9, 7, 3, 1, 9, 7, 3]`: `(10 - (sum % 10)) % 10`. Digit 9 (`Y`) = VAT status: `1` = exempt (*alanyi adómentes* / activity-exempt), `2` = standard VAT-liable, `3` = simplified/EVA legacy (rarely used), `4` = VAT group member, `5` = VAT group common ID. Digits 10–11 (`ZZ`) = territorial tax office code (`01`–`20`, or `41`–`44` / `51` for special directorates). |
| **Adóazonosító jel** (Personal Tax ID) | Natural persons, payroll (`2608`), `eSZJA`, `08E` | `^8\d{9}$` | 10 digits: Digit 1 = always `8`. Digits 2–6 = days elapsed since **1 Jan 1867** (Austro-Hungarian Compromise). Digits 7–9 = tie-breaker sequence. Digit 10 = weighted Mod-11 check digit: `sum(d[i] * (i + 1) for i in 0..8) % 11` (remainder `10` is invalid / never issued). |
| **TAJ szám** (Social Security Number) | Healthcare (NEAK), pension, `08E` / `2608` | `^\d{9}$` (display: `^\d{3} \d{3} \d{3}$`) | 9 digits: Digits 1–8 multiplied by alternating weights `[3, 7, 3, 7, 3, 7, 3, 7]`; Digit 9 = `sum % 10`. |
| **Cégjegyzékszám** (Company Reg. No.) | Kft., Zrt., Nyrt., Bt., Kkt., branch offices | `^\d{2}-\d{2}-\d{6}$` | **`XX-YY-NNNNNN`**: `XX` = regional court code (`01` Budapest, `02`–`20` county tribunals); `YY` = legal form code (e.g., `09` = Kft., `10` = Zrt./Nyrt., `06` = Bt., `17` = foreign branch); `NNNNNN` = 6-digit serial. No mathematical check digit; validated via E-Cégjegyzék lookup. |

---

## 2. Commercial & Corporate Taxes

### 2.1 Corporate Income Tax (TAO) & Small Business Tax (KIVA)

| Feature | 2026 Rule | Enacted 2027 Change / Notes |
| --- | --- | --- |
| **TAO Headline Rate** | **9% flat** — lowest statutory headline CIT rate in the EU (Act LXXXI of 1996 on Corporate Tax and Dividend Tax) | **Two-tier TAO from 1 Jan 2027** (**Act LXXIX of 2026**, adopted Nov 2026): **9%** remains default for SMEs/most companies; **15%** ordinary CIT applies to qualifying **large companies** (*nagyvállalat*) with annual total revenue **≥ EUR 500M** (~**HUF 192.7B** @ 385.40 EUR/HUF) in the 2nd preceding tax year (e.g., 2025 for TY 2027), tested on highest-level consolidated accounts (or standalone if unconsolidated). **2027 large-company HIPA credit:** **85% of HIPA** creditable up to **25% of TAO**. Initial notification deadline: **20 Feb 2027** (thereafter 20 Nov of preceding year). |
| **Minimum Tax Base (*Elvárt adóalap*)** | 2% of total adjusted revenue (income minimum rule) if profit is lower; taxpayer may elect out via declaration | Separate from Pillar Two |
| **KIVA (Small Business Tax)** | **10% flat** alternative replacing both TAO (9%) and employer SZOCHO (13%). Base = approved net dividends + capital changes − adjustments, floored at personnel costs (gross wages). **Entry thresholds expanded (effective 1 Dec 2025 / 1 Jan 2026):** **≤ 100 employees** (up from 50) AND **≤ HUF 6B** revenue **or** **standalone HUF 6B balance-sheet total** (up from HUF 3B). **Exit thresholds:** **solely > 200 employees** (up from 100) **OR > HUF 12B revenue** (balance-sheet total does *not* trigger exit). Group-aggregated. | Continues at 10% under doubled thresholds |
| **OECD Pillar Two (GloBE / QDMTT)** | Active since **1 Jan 2024** (**Act LXXXIV of 2023**) for MNEs & large domestic groups with consolidated revenue **≥ EUR 750M** in ≥ 2 of preceding 4 years. Includes **Qualified Domestic Minimum Top-up Tax (QDMTT)** + **IIR** (and UTPR). **HIPA** and **Innovation Contribution** count as **covered taxes** in Hungary's GloBE ETR calculation. | Act LXXIX/LXXX of 2026 align QDMTT accounting, currency, and transitional rules. Note: new 2027 domestic 15% TAO (EUR 500M) is distinct from Pillar Two (EUR 750M). |
| **Loss Carryforward** | Up to **5 consecutive tax years**; utilization capped at **50%** of current-year pre-loss positive tax base. FIFO order required. Pre-2015 legacy losses follow transitional caps. | Unchanged |
| **R&D Tax Incentives** | **100% super-deduction** from TAO base for direct in-house R&D costs (i.e., expense deducted once in P&L + 100% again from tax base = 200% total deduction). Enhanced deduction (**up to 3× / 300%–400%**, subject to statutory cap raised from legacy HUF 50M to **HUF 150M**+) for joint R&D with accredited universities, Hungarian Academy of Sciences, or public research institutes. **Alternative R&D Tax Credit (*K+F adókedvezmény*):** **10%** of eligible direct R&D costs against TAO liability (3-year carryforward; potentially refundable under qualifying rules). Also deductible from **HIPA** base. | **Enacted 2027:** R&D tax credit doubled to **20%** and **triple (3×) researcher wage deduction** introduced. Careful Pillar Two interaction: domestic credits can lower GloBE ETR. |
| **Participation Exemption (*Bejelentett részesedés* & 2027 *kiemelt részesedés*)** | **0% TAO on capital gains** from qualifying shareholdings (minimum threshold removed for newly notified stakes since 2018; **Act LXXIX of 2026** tightens rules for large companies ≥ EUR 500M from 2027). **Conditions:** (1) report acquisition to NAV within **75 days**; (2) continuous holding period **≥ 1 year**. Incoming dividends are generally exempt (except CFC / anti-abuse / hybrid rules). | **Enacted 2027 *kiemelt részesedés*:** qualifying **≥ 10%** holdings qualify **without the 75-day notification** requirement (subject to holding-period & statutory conditions). |
| **TAO Annual Return & Payment** | **Form `2529`** (for FY 2025, filed by **31 May 2026**); **Form `2629`** (for FY 2026, filed by **31 May 2027**). Non-calendar FY: last day of the **5th month** after balance sheet date. Advances paid **monthly** (if prior-year TAO > HUF 5M) or **quarterly** (≤ HUF 5M) by the 20th. | Top-up (*adóelőleg-kiegészítés*) abolished for general TAO taxpayers since 2020 (retained for certain energy/special sectors) |

### 2.2 Value Added Tax (ÁFA — Act CXXVII of 2007)

Hungary levies the **highest standard VAT rate in the European Union (27%)**.

| Rate | Key Goods & Services (2026) |
| --- | --- |
| **27% (Standard)** | Default for most goods and services: electronics, software/SaaS, consulting, general retail, clothing, alcohol, standard commercial rent (if taxed). |
| **18% (Reduced)** | Specific dairy products, bakery/cereal products (certain breads/pastries), admission to occasional open-air cultural/entertainment events. |
| **5% (Super-Reduced)** | Books, newspapers, **OTC** pharmaceuticals/medicines, fresh pork, poultry, **beef & beef offal (added 1 Jan 2026)**, fish, milk, eggs, district heating, internet access services, restaurant/catering services (dine-in/non-alcoholic), commercial accommodation, new residential properties (up to statutory floor-area caps — check sunset/extension). |
| **0% / Exempt with Credit** | Intra-EU supplies of goods, exports outside EU, qualifying international transport, and **prescription-only medicines** (**0% zero-rated**, Annex 3/B, **Act XL of 2026**; OTC medicines remain 5%). |
| **Exempt without Credit** | Financial/insurance services, healthcare, education, residential property leasing, postage, *alanyi adómentesség* (AAM). |

#### Small-Business VAT Exemption (*Alanyi adómentesség* — AAM) & EU SME Scheme
Under Act CXXVII of 2007 § 188(2), Hungary enacted a multi-year staged increase:

| Tax Year | Domestic AAM Turnover Cap | Cross-Border EU SME Scheme (HU turnover / EU-wide cap) |
| --- | --- | --- |
| **2025** | HUF 18,000,000 | HUF 18M in HU **and** ≤ **EUR 100,000** EU-wide |
| **2026** | **HUF 20,000,000** | **HUF 20M** in HU **and** ≤ **EUR 100,000** EU-wide |
| **2027 (enacted)** | **HUF 22,000,000** | **HUF 22M** in HU **and** ≤ **EUR 100,000** EU-wide |
| **2028 (enacted)** | **HUF 24,000,000** | **HUF 24M** in HU **and** ≤ **EUR 100,000** EU-wide |

- Mid-year starters apply the threshold *pro-rata temporis*.
- Crossing the limit revokes AAM immediately on the breaching invoice; notify NAV within **15 days**.
- AAM invoices carry `"alanyi adómentesség"` / `"AAM"` without VAT and carry **no input VAT deduction right**. Online Számla real-time reporting **still applies**!

#### VAT Returns, eÁFA, EU Recapitulative Statements & Intrastat
- **Form `2665` (2026 ÁFA Return) vs. `eÁFA`:**
  - **Form route (`2665`)**: filed via ÁNYK/ONYA; requires **domestic purchase `M` sheets** (*belföldi összesítő jelentés*) for input VAT claims.
  - **`eÁFA` route** (Web UI or M2M XML API): reviewed, supplemented transaction-level drafts approved electronically; **exempt from separate `M` sheets**. A pre-populated draft is *not* filed until explicitly submitted/approved. **Mandatory `eÁFA` for large filers from 1 July 2027.**
  - **Filing deadlines:**
    - **Monthly** filers: **20th** of the following month (new entities start monthly in years 1–2; also if prior-year VAT > HUF 1M).
    - **Quarterly** filers: **20th** of the month following the quarter (net VAT between −HUF 250k and +HUF 1M in second preceding year, or default below monthly threshold).
    - **Annual** filers: **25 February** of the following year (only if net VAT ≤ ±HUF 250k and no EU VAT number).
- **EU Recapitulative Statement (`26A60`):** Mandatory for intra-EU B2B goods/services, triangulation, and call-off stock (even for `eÁFA` filers!). Due **20th** of the following month (or quarter if quarterly).
- **Intrastat (KSH, 2026 mandatory reporting thresholds):**
  - **Arrivals (imports from EU):** **HUF 500,000,000** (statistical value threshold: **HUF 9 billion**)
  - **Dispatches (exports to EU):** **HUF 200,000,000** (statistical value threshold: **HUF 15 billion**)
  - Processing transactions (Nature of Transaction codes `41, 42, 51, 52`) must be reported regardless of threshold.
- **FX Conversion for VAT:** Taxpayer may elect **MNB** official middle rate (*árfolyam*) or **ECB** rate (notified in advance to NAV) or a domestic commercial bank's FX sell rate. Rate date = tax point (*teljesítés időpontja*) or invoice date for certain intra-EU/continuous supplies. Domestic VAT must always be displayed in **HUF** on Hungarian-VAT invoices.

### 2.3 Withholding Tax (WHT)

| Payment Type | To Foreign Legal Entity (Non-Resident Company) | To Resident / Non-Resident Individual |
| --- | --- | --- |
| **Dividends** | **0% WHT** (domestic statutory exemption regardless of treaty!) | **15% SZJA** (+ **13% SZOCHO** for residents up to 24× min wage cap, i.e., **HUF 7,747,200** in 2026; treaty relief may lower WHT for non-residents) |
| **Interest** | **0% WHT** | **15% SZJA** + **13% SZOCHO** (on most bank interest / savings, unless TBSZ or Hungarian retail govt bonds!) |
| **Royalties** | **0% WHT** | **15% SZJA** (taxed as independent income / subject to treaty) |
| **Service / Management Fees** | **0% WHT** (no general domestic WHT on outbound corporate payments) | Depends on employment / independent activity status |

### 2.4 Local, Transaction, Windfall & Property Taxes

| Tax | 2026 Rate & Base | Notes / 2027 Enacted Changes |
| --- | --- | --- |
| **HIPA** (*Helyi iparűzési adó*, Municipal Local Business Tax) | Up to **2.0%** (Budapest = **2.0%**). **Base:** Net sales revenue **minus** COGS, materials, mediated/subcontractor services, and direct R&D costs. *(Payroll, interest, and general overhead are NOT deductible!)* | Booked as *other expense* (`egyéb ráfordítás`); deductible from TAO base. Due **31 May**; advances due **15 Mar & 15 Sep**. |
| **HIPA Simplified Base** (*Egyszerűsített sávos adóalap*) | For entities with annual net revenue **≤ HUF 25M** (or **≤ HUF 120M** for retail *átalányadózó* sole traders): **0–12M** → base **HUF 2.5M** (max **HUF 50k**); **12–18M** → base **HUF 6.0M** (max **HUF 120k**); **18–25M** (or 18–120M retail flat-rate) → base **HUF 8.5M** (max **HUF 170k**). | No further deductions/exemptions permitted under simplified tier. |
| **Innovation Contribution** (*Innovációs járulék*) | **0.3%** (2026) → **0.5%** (2027, **Act LXXIX of 2026**) on the same adjusted base as HIPA. | **Micro and small enterprises (SME definition) are exempt**; applies only to **medium & large** enterprises. |
| **Financial Transaction Duty (FTT)** (*Pénzügyi tranzakciós illeték*) | Standard transfers & securities purchases: **0.45%**, capped at **HUF 20,000 / tx** (2026). Cash withdrawals: **0.9%**. **FX conversion supplementary levy:** **+0.45%** (cumulative **0.9%** for cross-currency transfers/internal conversions). Personal transfer exemption: HUF 50,000/tx (2026). | **Enacted 2027:** General & FX caps raised from HUF 20,000 → **HUF 30,000** (up to HUF 60,000 combined for cross-currency); personal retail exemption raised HUF 50,000 → **HUF 150,000**. |
| **Real Estate Transfer Duty** (*Visszterhes vagyonátruházási illeték*) | **4%** up to **HUF 1 billion** market value per property, **2%** on excess above HUF 1 billion; **capped at HUF 200 million per property**. Also applies to ≥ 75% acquisitions of real-estate-holding company shares (*ingatlannal rendelkező társaság*). | Specific exemptions/reliefs apply for first-time young buyers, exchanges within 3 years, and intra-group transfers. |
| **Sector Windfall / Extra-Profit Taxes** | **Banking (2026, extended to 2027):** **10%** up to HUF 20B base / **30%** above HUF 20B (government bond increase offset capped at 10% of increase, max 30% of tax). **Retail (progressive):** **0%** ≤ **HUF 1B**; **0.15%** (**HUF 1B–50B**; rising to **0.45%** in 2027); **1.0%** (**HUF 50B–150B**); **4.5%** (**> HUF 150B**). **Insurance surtax:** Non-life **3%** / **14%** (above HUF 48B); Life **2%** / **6%** (above HUF 48B). **Energy:** legacy producer extra-profit phased down; targeted **0.5%** one-off utility surtax on Robin Hood tax payers. **Telecom & Pharma:** legacy extra-profit taxes largely phased out. | Monitor annual *Magyar Közlöny* decrees for dynamic sector rates. |

### 2.5 Statutory Accounting & Audit (Act C of 2000 & EU 2023/2775)

Hungary transposed **Commission Delegated Directive (EU) 2023/2775** inflation-adjusted thresholds and doubled its mandatory statutory audit revenue ceiling (effective for FYs starting **on or after 1 January 2025**, fully in force for 2026):

| Category / Threshold | Balance Sheet Total | Annual Net Sales Revenue | Avg. Headcount | Rule |
| --- | --- | --- | --- | --- |
| **Micro-Entity Report** (§ 9(6)) | **HUF 180M** | **HUF 360M** | **10** | Not exceeding ≥ 2 of 3 for 2 consecutive FYs; no audit required |
| **Simplified Annual Report** (SME) | **HUF 2,000M** *(was 1,200M)* | **HUF 4,000M** *(was 2,400M)* | **50** | Not exceeding ≥ 2 of 3 for 2 consecutive FYs |
| **Consolidated Accounts** | **HUF 10,000M** *(was 6,000M)* | **HUF 20,000M** *(was 12,000M)* | **250** | Group threshold (2 of 3) |
| **Statutory Audit Exemption** (§ 155) | N/A | **≤ HUF 600M** *(doubled from HUF 300M!)* | **≤ 50** | **BOTH** conditions must be met (2-year preceding average). Never exempt: PIEs, listed entities, banks/insurers, consolidation-bound entities, foreign branches (with limited exceptions). |

- **Electronic Filing (`e-Beszámoló`):** Mandatory submission within **5 months** of balance sheet date (**31 May** for calendar-year entities), accompanied by audit report if applicable. Late/missing filing triggers NAV fines and possible tax-number cancellation.
- **Record Retention (Act C of 2000 § 169):** Minimum **8 years** in readable, posting-reference-retrievable form (original electronic invoices must be preserved alongside hash/metadata — a NAV Online Számla transmission receipt alone does *not* satisfy archival duty!).

### 2.6 E-Invoicing, CTC & Fiscalization

| System | Mandate & Legal Basis | Technical Spec / Deadlines |
| --- | --- | --- |
| **Online Számla 3.0** (Real-Time Invoice Reporting / CTC) | Mandatory real-time reporting of **ALL invoices** (B2B, B2C, intra-EU, exports, exempt/AAM) issued under Hungarian invoicing rules (Act CXXVII of 2007). | REST/XML API **v3.0** (`https://api.onlineszamla.nav.gov.hu/invoiceService/v3/` · Test: `https://api-test.onlineszamla.nav.gov.hu/invoiceService/v3/`). **Software-issued invoices:** immediate real-time machine transmission. **Manual paper invoices:** **4 calendar days** (reduced to **1 calendar day** when VAT ≥ **HUF 500,000**). |
| **Receipt Data Reporting (`e-Nyugta` / `nyugtaadat-szolgáltatás`)** | **Mandatory from 1 September 2026** for businesses issuing **manual paper receipts** or **computer-generated receipts** (outside traditional online cash registers). | Daily aggregated totals broken down by VAT rate, receipt block, and currency reported within **3 calendar days** (2026) → **7 calendar days (from 1 Jan 2027)** of issue via KOBAK / Pénztárgép Portál or M2M XML. **Grace period:** 1 Sep – 31 Dec 2026 (no default fines); **full enforcement & audits begin 1 Jan 2027**. Alternative: issue a full invoice (reported via Online Számla) for every sale. |
| **Online Cash Registers & `e-Pénztárgép`** | Retail cash-register sales stream continuously to NAV; **e-Pénztárgép** software/hardware registers connect directly to NAV's central ***Nyugtatár*** (Receipt Depository). | Hardware *e-pénztárgép* transition deadline for legacy cash registers: **1 July 2028**. Reconcile separately from manual receipts to prevent double-counting. |
| **NAV Audit XML** (*Adóhatósági ellenőrzési adatszolgáltatás*) | Mandatory built-in export under **23/2014. (VI. 30.) NGM rendelet § 11/A** for all invoicing software operating in Hungary. | On-demand standalone XML export (`szamlak` schema) filterable by **issue date range** or **invoice serial number range** for NAV desk/on-site tax audits. Distinct from real-time Online Számla push! |

---

## 3. Personal Taxes

### 3.1 Tax Residency & Exit Tax
- **Tax Residency (Act CXVII of 1995 — SZJA Act):** An individual is a Hungarian tax resident if any of the following applies:
  1. Hungarian citizen (unless dual citizen with no permanent registered address/home in Hungary);
  2. EEA citizen physically present **≥ 183 days** in the calendar year;
  3. Non-EEA citizen with permanent residence permit / long-term resident status;
  4. **Permanent home** solely in Hungary (or **centre of vital interests** in Hungary if permanent homes in multiple countries);
  5. Otherwise, habitual abode in Hungary (**≥ 183 days**).
- **Worldwide income** taxed for residents (subject to double-tax treaties — note Hungary–US treaty terminated effective 2024!).
- **NEW — Exit Tax for Private Individuals (Act LXXX of 2026, SZJA Act §§ 65/D–65/F, effective 1 Jan 2027):**
  - Triggers when a person who was Hungarian tax resident in **≥ 5 of the preceding 10 tax years** ends Hungarian residency **such that Hungary loses its taxing right**, and holds targeted unrealized-gain assets (shares, securities, crypto, **unpaid approved dividends**, certain trusts/foundations; **TBSZ, NYESZ, and cash excluded**) with FMV **> HUF 500M** **OR** a **≥ 20% equity stake valued ≥ HUF 250M**.
  - Rate: **15% SZJA** on deemed disposal gain on day before departure.
  - **EU/EEA relocation:** Optional **interest-free deferral in 7 equal annual instalments** (extinguished if returning within 7 years). Non-EU relocation: payable with annual return.

### 3.2 Personal Income Tax (SZJA — 15% Flat Rate) & 2025/2026 Family Exemptions

| Component | 2026 Rule | Notes / 2027 Enacted Changes (**Act LXXVII of 2026**) |
| --- | --- | --- |
| **Headline Rate** | **15% flat** (*egykulcsos*) | Applies to consolidated tax base (wages, freelance) and most separately taxed income |
| **Mothers of 4+ Children** (*NÉTAK*) | **100% lifetime SZJA exemption** on consolidated earned income (uncapped in 2026) | **From 2027 (Act LXXVII/2026):** capped at **HUF 1,000,000 gross/mo** (**max HUF 150k/mo = HUF 1.8M/yr SZJA**) |
| **Mothers of 3 Children** | **100% lifetime SZJA exemption** on consolidated earned income (uncapped in 2026; effective 1 Oct 2025) | **From 2027 (Act LXXVII/2026):** capped at **HUF 1,000,000 gross/mo** (**max HUF 150k/mo = HUF 1.8M/yr SZJA**) |
| **Mothers of 2 Children** | **100% SZJA exemption** on consolidated earned income for mothers **under 40** (uncapped in 2026; effective 1 Jan 2026) | **From 2027 (Act LXXVII/2026):** planned age widening **repealed** (stays **< 40 yrs**), and capped at **HUF 1,000,000 gross/mo** (**max HUF 150k/mo = HUF 1.8M/yr SZJA**) |
| **Mothers Under 30** | **100% SZJA exemption** on **entire salary** (expanded from average-wage cap) | Applies until end of calendar year turning 30 |
| **Under-25 Youth Exemption** (*25 év alattiak kedvezménye*) | **100% SZJA exemption** up to **HUF 715,765 / month** (based on July 2025 KSH gross average wage; **max saving HUF 107,365 / mo**) | Prior year (2025) was HUF 656,785/mo |
| **Family Tax Base Allowance** (*Családi adókedvezmény*, doubled!) | **1 child:** HUF **133,340**/mo base (**HUF 20,000** net tax saved) · **2 children:** HUF **266,660**/child/mo (**HUF 80,000** total net) · **3+ children:** HUF **440,000**/child/mo (**HUF 198,000** total net for 3). Unused allowance converts to **TBJ contribution credit** (18.5%). | Full doubled stage active throughout **2026** (up from 2024 baseline of 10k/40k/99k net) |
| **First-Marriage Allowance** | HUF 33,335/mo base (**HUF 5,000**/mo net) for 24 months | Shareable between spouses |
| **Annual Return (`eSZJA`)** | Draft published by NAV on **15 March**; **filing & payment deadline: 20 May** of following year (`25SZJA` filed by 20 May 2026; `26SZJA` due 20 May 2027) | Accessible via Ügyfélkapu+ / DÁP or ÁNYK |

### 3.3 Self-Employed (*Egyéni vállalkozó*) — 2026 Regimes

| Regime | Eligibility & Caps (2026) | Tax & Contributions |
| --- | --- | --- |
| **Átalányadózás** (Flat-Rate Taxation) | **2026 caps:** **HUF 38,736,000** general (10× annual min wage) · **HUF 193,680,000** retail (50× annual min wage). **2027 caps:** **HUF 41.64M** general · **HUF 208.20M** retail. **Expense ratios (*költséghányad*):** **45% general** *(hiked from 40% on 1 Jan 2026; **stays 45% in 2027** — Act LXXX/2026 s. 126 repealed the 50% rise!)* · **80%** listed trades · **90%** retail. | **Tax-free income floor:** half annual min wage = **HUF 1,936,800** in 2026 (`HUF 3,521,455` gross at 45%) → **HUF 2,082,000** in 2027 (`HUF 3,785,455` gross at 45%). Above floor: **15% SZJA** + **18.5% TBJ** + **13% SZOCHO** on calculated income. **2026 reform:** Minimum SZOCHO base lowered from **112.5% → 100%** of minimálbér / garantált bérminimum (matching TBJ 100% floor)! Full-time monthly floor pays TBJ+SZOCHO on HUF 322,800 (or HUF 373,200 skilled). |
| **KATA** (Legacy + **NEW 2027 KATA, Act LXXVI of 2026**) | **2026 / Legacy KATA (runs parallel through 2028):** Full-time sole traders ONLY, **B2C ONLY** (invoicing ANY corporate entity terminates legacy KATA; taxis exempt). Annual cap: **HUF 18,000,000** *(separate from AAM HUF 20M)*.<br>**NEW 2027 KATA (Act LXXVI/2026):** Annual cap **HUF 22,000,000**; **B2B permitted**. | **Legacy KATA:** **HUF 50,000/mo** (2026) → **HUF 75,000/mo** (2027) → **HUF 100,000/mo** (2028); 40% special tax above HUF 18M.<br>**NEW 2027 KATA:** **HUF 100,000/mo** full-time (**HUF 50,000/mo** part-time); **15% supplementary tax on B2B** revenue credited against flat tax. |
| **VSZJA** (Itemized Entrepreneurial PIT) | Any sole trader (often high actual expenses). No revenue cap. | Actual documented costs deducted. Entrepreneurial withdrawal (*kivét*) taxed at **15% SZJA + 18.5% TBJ + 13% SZOCHO** (100% floor). Remaining profit: **9% entrepreneurial PIT** + dividend base taxed at **15% SZJA + 13% SZOCHO** (24× cap). |

### 3.4 Employment, Minimum Wages & Social Security

| Item | 2026 Value (Gov. Decree 426/2025) | Enacted 2027 Value (VKF Nov 2026) |
| --- | --- | --- |
| **Minimálbér** (General monthly minimum wage) | **HUF 322,800** gross | **HUF 347,000** gross (+7.5%; net rises to HUF 251,575 with new Act LXXVII/2026 tax credit) |
| **Garantált bérminimum** (Skilled / secondary-ed. minimum) | **HUF 373,200** gross | **HUF 396,000** gross (+6.1%; net rises to **HUF 281,220**) |
| **Employee SZJA** | **15.0%** | **15.0%** (minus new targeted credit for low wages) |
| **Employee TBJ** (*Társadalombiztosítási járulék*) | **18.5%** (no upper salary cap!) | **18.5%** |
| **Total Employee Deduction** | **33.5%** (net = **66.5%** of gross, before reliefs) | ~33.5% standard |
| **Employer SZOCHO** (*Szociális hozzájárulási adó*) | **13.0%** (no upper salary cap on employment wages!) | **13.0%** |
| **Employer Payroll Multiplier** | **1.13×** gross wage | **1.13×** gross wage |
| **Employer Registration (`08E`)** | Due **before** employee starts work (and on changes/termination) | Same |
| **Monthly Payroll Return (`2608`)** | Due **12th** of following month (itemized person-level SZJA, TBJ, SZOCHO) | `2708` for 2027 |
| **Annual Leave & Sick Leave** | **20 working days** basic (+ age/children supplements); **15 working days** employer-funded sick leave at **70%** absence pay | Same |

### 3.5 Investments, Capital Gains, Crypto, Dividends & Real Estate

| Asset / Income | 2026 Tax Treatment | Special Rules / Caps |
| --- | --- | --- |
| **Bank Interest & Certain Bonds** | **15% SZJA + 13% SZOCHO = 28%** (no cap on SZOCHO for bank interest!) | Hungarian retail government securities (*Állampapír*, e.g., PMÁP/MÁP+/DKJ) issued after June 2019 are **0% SZJA & 0% SZOCHO**. |
| **Listed Equities / ETFs / Capital Gains** | **15% SZJA** (0% SZOCHO for regulated exchange-traded securities, *ellenőrzött tőkepiaci ügylet*; 2-year loss carryforward/pooling) | Non-ETÜ gains may trigger 13% SZOCHO up to annual cap. |
| **TBSZ** (*Tartós Befektetési Számla*, Long-Term Investment Account) | **≥ 5 full calendar yrs:** **0% SZJA & 0% SZOCHO**. **Contracts opened/renewed from 1 Jan 2025:** broken **< 3 yrs** = **15% SZJA + 13% SZOCHO (28%)**; broken **3–5 yrs** = **10% SZJA + 8% SZOCHO (18%)**. | Pre-2025 contracts exempt from SZOCHO on early break. **Crypto is NOT eligible for TBSZ.** |
| **Dividends (Individual)** | **15% SZJA + 13% SZOCHO** | **SZOCHO annual cap = 24 × monthly minimálbér** → 2026 cap = `24 × 322,800` = **HUF 7,747,200** (max SZOCHO = **HUF 1,007,136**). Counts cumulative wages + prior dividends + other SZOCHO-capped income! (2027 cap: `24 × 347,000` = **HUF 8,328,000**). |
| **Cryptocurrency** | **15% flat SZJA**, **0% SZOCHO!** | **"Black box" rule:** crypto-to-crypto swaps & stablecoins are tax-neutral; taxable only on fiat off-ramp or spending for goods/services. Annual net calculation (with verified acquisition costs/fees); **indefinite loss carryforward** (**Act LXXXIII of 2025**, replacing legacy 2-year limit). **DAC8 live from 1 Jan 2026** — CASPs automatically report transactions & tax residency to NAV (first filing **~31 March 2027**). |
| **Real Estate CGT (Individuals)** | **15% SZJA**, **0% SZOCHO** | **5-year sliding taper:** Year 0–1 = **100%** taxable (**15%** eff.) · Year 2 = **90%** (**13.5%**) · Year 3 = **60%** (**9.0%**) · Year 4 = **30%** (**4.5%**) · **Year 5+ = 0% (exempt!)**. |

### 3.6 Wealth, Inheritance & Gift Taxes
- **Net Wealth Tax — NEW (Act LXXV of 2026, in force 31 December 2026):**
  - Applies to **worldwide net wealth > HUF 1 billion** of qualifying resident individuals.
  - **Progressive rates:** **1.0%** on net wealth **HUF 1B – HUF 100B** · **1.5%** on net wealth **> HUF 100B**.
  - **First return & payment deadline:** **31 August 2027** (based on 31 December 2026 snapshot). *(No annual net wealth tax applied prior to 31 Dec 2026).*
- **Inheritance & Gift Duty (*Öröklési és ajándékozási illeték*):**
  - **Spouse, lineal relatives (parents, children, grandparents, grandchildren) & siblings (certain cases):** **0% (100% exempt)**, unlimited value.
  - **All other beneficiaries:** **18% general rate** · **9% preferential rate** for **residential real estate**.

### 3.7 Expat Rules
- **No special non-dom or expat flat tax regime** (tax reliefs target age/family status — under-25, mothers, families — rather than foreign nationality).
- Foreigners staying ≥ 183 days or shifting centre of vital interests become residents taxed on worldwide income (check DTAs and Social Security A1/totalization certificates).
- **EU/EEA & third-country remote founders** note the new **1 Jan 2027 Individual Exit Tax** if staying ≥ 5 of 10 years and holding significant equity/crypto.

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 Parameter Table for `HuCountryFinanceHandler`

```ts
export const HU_FINANCE_SPEC_2026 = {
  countryCode: 'HU',
  currency: 'HUF',
  allowedBookCurrencies: ['HUF', 'EUR', 'USD'], // Act C of 2000 functional currency election
  taxAuthority: 'NAV',
  fxProvider: {
    primary: 'MNB', // SOAP/WSDL: http://www.mnb.hu/arfolyamok.asmx?wsdl (GetExchangeRates)
    alternative: 'ECB', // Permitted by advance election on VAT registration
  },
  identifiers: {
    euVat: /^HU\d{8}$/,
    adoszam: /^\d{8}-[1-5]-\d{2}$/, // Mod-10 weights [9,7,3,1,9,7,3] on digits 1..7 -> digit 8
    adoazonositoJel: /^8\d{9}$/, // Days since 1867-01-01 + Mod-11 pos weights 1..9 -> digit 10
    taj: /^\d{9}$/, // Mod-10 alternating weights [3,7,3,7,3,7,3,7] -> digit 9
    cegjegyzekszam: /^\d{2}-\d{2}-\d{6}$/, // XX court, YY legal form, NNNNNN serial
  },
  vat: {
    standard: 0.27, // Highest in EU
    reduced: 0.18,
    superReduced: 0.05, // Includes beef/offal from 2026-01-01; OTC medicines remain 5%
    zero: 0.0, // Includes prescription-only medicines (Annex 3/B, Act XL of 2026)
    aamThresholdHuf: { 2025: 18_000_000, 2026: 20_000_000, 2027: 22_000_000, 2028: 24_000_000 },
    euSmeGlobalCapEur: 100_000,
    intrastatArrivalsHuf: 500_000_000,
    intrastatDispatchesHuf: 200_000_000,
    returnForm: '2665', // Or eÁFA web/M2M (mandatory for large filers from 2027-07-01)
    euRecapForm: '26A60', // Required even for eÁFA filers
    dueDayMonthlyQuarterly: 20,
    dueDateAnnual: '02-25',
  },
  cit: {
    taoRate: 0.09, // 2027+: 0.15 if large company >= EUR 500M (~HUF 192.7B @ 385.40, Act LXXIX of 2026)
    taoLargeThreshold2027Eur: 500_000_000,
    taoLargeHipaCredit2027: { hipaCreditShare: 0.85, maxTaoShare: 0.25 },
    kivaRate: 0.10,
    kivaEntryEmployees: 100,
    kivaEntryRevenueHuf: 6_000_000_000,
    kivaEntryBalanceSheetHuf: 6_000_000_000, // Standalone balance-sheet entry test
    kivaExitEmployees: 200,
    kivaExitRevenueHuf: 12_000_000_000, // Exit solely >200 staff or >HUF 12B revenue
    pillarTwoQdmttRate: 0.15,
    pillarTwoThresholdEur: 750_000_000,
    lossCarryforwardYears: 5,
    lossUtilizationCap: 0.50,
    rdSuperDeduction: 1.0, // +100% additional deduction (200% total); 2027: 3x researcher wage deduction
    rdTaxCreditAlt: { 2026: 0.10, 2027: 0.20 },
    participationExemptionNoticeDays: 75, // 2027 kiemelt részesedés: >=10% without 75-day notice
    participationExemptionMinHoldDays: 365,
    returnForm: '2629', // FY 2026 (2529 for FY 2025)
    returnDueDate: '05-31',
  },
  localAndTx: {
    hipaMaxRate: 0.02, // Budapest = 0.02
    hipaSimplifiedBrackets: [
      { maxRevenueHuf: 12_000_000, fixedBaseHuf: 2_500_000 },
      { maxRevenueHuf: 18_000_000, fixedBaseHuf: 6_000_000 },
      { maxRevenueHuf: 25_000_000, fixedBaseHuf: 8_500_000 },
    ],
    innovationContributionRate: { 2026: 0.003, 2027: 0.005 }, // Medium & large entities only (Act LXXIX/2026)
    fttTransferRate: 0.0045,
    fttTransferCapHuf: { 2026: 20_000, 2027: 30_000 },
    fttCashWithdrawalRate: 0.009,
    fttFxConversionAddonRate: 0.0045,
    realEstateTransferDutyRateLow: 0.04, // <= HUF 1B
    realEstateTransferDutyRateHigh: 0.02, // > HUF 1B
    realEstateTransferDutyCapHuf: 200_000_000,
    retailSurtax2026: [
      { maxHuf: 1_000_000_000, rate: 0.0 },
      { maxHuf: 50_000_000_000, rate: 0.0015 }, // 2027: 0.0045
      { maxHuf: 150_000_000_000, rate: 0.01 },
      { maxHuf: null, rate: 0.045 },
    ],
  },
  accounting: {
    auditExemptionTurnoverHuf: 600_000_000, // Act C/2000 § 155 (doubled from 300M)
    auditExemptionEmployees: 50,
    eBeszamoloDueMonths: 5, // 31 May for calendar FY
    retentionYears: 8,
  },
  eInvoicing: {
    ctcProtocol: 'ONLINE_SZAMLA_V3_XML',
    ctcProdEndpoint: 'https://api.onlineszamla.nav.gov.hu/invoiceService/v3/',
    ctcTestEndpoint: 'https://api-test.onlineszamla.nav.gov.hu/invoiceService/v3/',
    paperInvoiceReportDays: 4,
    paperInvoiceHighVatThresholdHuf: 500_000, // 1 day if VAT >= 500k
    receiptReportingEffective: '2026-09-01',
    receiptReportingDays: { 2026: 3, 2027: 7 },
    receiptReportingGraceEnd: '2026-12-31',
    hardwareEPenztargepDeadline: '2028-07-01',
    auditExportDialect: 'NAV_AUDIT_XML_23_2014_NGM', // szamlak XML on-demand export
  },
  personalAndPayroll: {
    szjaRate: 0.15,
    tbjEmployeeRate: 0.185,
    szochoEmployerRate: 0.13,
    minimalberMonthlyHuf: { 2026: 322_800, 2027: 347_000 },
    garantaltBerminimumMonthlyHuf: { 2026: 373_200, 2027: 396_000 }, // 2027 net: HUF 281,220
    szochoAnnualCapMultiplier: 24, // 2026 = HUF 7,747,200; 2027 = HUF 8,328,000
    under25MonthlyExemptionCapHuf: { 2026: 715_765, 2025: 656_785 },
    mothersExemption2027CapGrossMonthlyHuf: 1_000_000, // Act LXXVII/2026; 2-child stays <40; 2026 uncapped
    familyAllowanceMonthlyNetHuf: { one: 20_000, two: 80_000, threePlusPerChild: 66_000 },
    atalanyadoGeneralExpenseRatio: { 2025: 0.40, 2026: 0.45, 2027: 0.45 }, // Act LXXX/2026 s. 126 repealed 50% rise
    atalanyadoCaps2027Huf: { general: 41_640_000, retail: 208_200_000, taxFreeIncome: 2_082_000 },
    atalanyadoMinSzochoMultiplier: { 2025: 1.125, 2026: 1.0 },
    kataLegacy: { monthlyHuf: { 2026: 50_000, 2027: 75_000, 2028: 100_000 }, annualCapHuf: 18_000_000, b2cOnly: true },
    kataNew2027: { fullTimeMonthlyHuf: 100_000, partTimeMonthlyHuf: 50_000, annualCapHuf: 22_000_000, b2bPermitted: true, b2bSuppTaxRate: 0.15 }, // Act LXXVI/2026
    netWealthTax2026: { effective: '2026-12-31', thresholdHuf: 1_000_000_000, band1Rate: 0.01, band2ThresholdHuf: 100_000_000_000, band2Rate: 0.015, firstDue: '2027-08-31' }, // Act LXXV/2026
    cryptoTaxRate: 0.15, // No SZOCHO, indefinite loss carryforward (Act LXXXIII/2025), DAC8 filing ~2027-03-31
    tbszEarlyBreak2025Plus: { under3Yrs: { szja: 0.15, szocho: 0.13 }, y3to5: { szja: 0.10, szocho: 0.08 }, y5Plus: { szja: 0, szocho: 0 } },
    exitTax2027: { effective: '2027-01-01', excluded: ['TBSZ', 'NYESZ', 'CASH'], includesUnpaidApprovedDividends: true, requiresLossOfTaxingRight: true },
    payrollRegForm: '08E',
    payrollMonthlyForm: '2608',
    payrollMonthlyDueDay: 12,
    personalReturnForm: '26SZJA',
    personalReturnDueDate: '05-20',
  },
} as const;
```

### 4.2 Complete 2026 Worked Demo Scenario — Budapest Kft.

**Entity profile:**
- Hungarian **Kft.** registered in **Budapest** (HIPA rate = **2.0%**), calendar year **2026**, standard **TAO** regime, VAT-registered (**27% ÁFA**).
- **1 full-time adult employee** (≥ 25 yrs, no family/mother reliefs): gross monthly salary **HUF 900,000** (`HUF 10,800,000 / year`), exceeding both 2026 `minimálbér` (HUF 322,800) and `garantált bérminimum` (HUF 373,200).
- **Audit & Innovation Contribution:** Exempt from statutory audit (HUF 55M << HUF 600M; 1 << 50) and exempt from 0.3% Innovation Contribution (micro/small entity).

#### Step A — Annual Payroll (`08E` + monthly `2608` due 12th)
| Line Item | Monthly (HUF) | Annual (HUF) | Rate / Formula |
| --- | ---: | ---: | --- |
| Gross salary (*bruttó bér*) | 900,000 | 10,800,000 | Agreed contract |
| Less: Employee **SZJA** | −135,000 | −1,620,000 | `15.0%` |
| Less: Employee **TBJ** | −166,500 | −1,998,000 | `18.5%` |
| **Net salary paid (*nettó bér*)** | **598,500** | **7,182,000** | `66.5%` of gross |
| Plus: Employer **SZOCHO** | +117,000 | +1,404,000 | `13.0%` |
| **Total employer payroll cost** | **1,017,000** | **12,204,000** | `113.0%` of gross |

#### Step B — Revenue, ÁFA (27%), HIPA (2%) & Pre-Tax Profit
| Line Item | Net (HUF) | ÁFA 27% (HUF) | Notes |
| --- | ---: | ---: | --- |
| Domestic B2B consulting revenue | 55,000,000 | +14,850,000 | Output ÁFA (reported live via Online Számla 3.0) |
| Less: HIPA-deductible subcontractors/materials | −1,500,000 | −405,000 | Input ÁFA (`2665` M-sheet / `eÁFA`) |
| Less: Non-HIPA-deductible overhead/services | −226,000 | −61,020 | Input ÁFA |
| **Net ÁFA payable to NAV (`2665` / `eÁFA`)** | — | **14,383,980** | Rounded to HUF 14,384 thousand on `2665` |
| Less: Employer payroll cost (`bruttó + SZOCHO`) | −12,204,000 | — | Not deductible for HIPA |
| Less: **HIPA** (Budapest **2%**) | −1,070,000 | — | `2% × (55,000,000 − 1,500,000) = 2% × 53,500,000` (booked as *other expense*, deductible for TAO!) |
| **Profit before TAO (*Adózás előtti eredmény*)** | **40,000,000** | — | `55,000,000 − 15,000,000` exact |

#### Step C — Corporate Income Tax (TAO — Form `2629`, due 31 May 2027)
| Line Item | Amount (HUF) | Rate / Formula |
| --- | ---: | --- |
| Adjusted TAO tax base | 40,000,000 | Assuming zero book-tax adjustments |
| **TAO payable** | **3,600,000** | `9.0%` flat |
| **Profit after tax (*Adózott eredmény*)** | **36,400,000** | Available for dividend distribution |

*(Bank Financial Transaction Duty note: outbound transfers trigger **0.45%**, capped at **HUF 20,000/tx** in 2026 — e.g., a single HUF 36.4M dividend wire triggers the **HUF 20,000** cap rather than HUF 163,800.)*

#### Step D — Full Dividend Payout (HUF 36,400,000) to Resident Individual Shareholder
2026 annual SZOCHO cap = `24 × HUF 322,800` = **HUF 7,747,200** (max SZOCHO = **HUF 1,007,136**).

| Case | Scenario | SZJA (15%) | SZOCHO (13% capped) | Total Dividend Tax | Net Dividend Paid |
| --- | --- | ---: | ---: | ---: | ---: |
| **Case A** | Shareholder **IS** the employee (gross wages **HUF 10.8M** already exceed HUF 7,747,200 cap) | 5,460,000 | **0** *(cap exhausted!)* | **5,460,000** (`15.00%`) | **30,940,000** |
| **Case B** | Shareholder is **NOT** the employee (HUF 0 prior SZOCHO-capped income in 2026) | 5,460,000 | **1,007,136** (`13% × 7,747,200`) | **6,467,136** (`17.77%`) | **29,932,864** |

**Exact End-to-End Reconciliation (Case A — Founder = Sole Employee):**
- Total economic value generated (`55,000,000 − 1,726,000 external costs`) = **HUF 53,274,000**
- Cash to founder: Net salary `7,182,000` + Net dividend `30,940,000` = **HUF 38,122,000** (`71.56%` retained)
- Total state/municipal take: SZJA wage `1,620,000` + TBJ `1,998,000` + SZOCHO wage `1,404,000` + HIPA `1,070,000` + TAO `3,600,000` + SZJA dividend `5,460,000` + SZOCHO dividend `0` = **HUF 15,152,000** (`28.44%` effective total wedge)
- Check: `38,122,000 + 15,152,000` = **HUF 53,274,000** (difference: **0 HUF**).

---

## 5. Official Sources & Verification Date

**Verified:** **2026-12-20**

- **NAV — National Tax and Customs Administration (Main Portal):** https://nav.gov.hu
- **NAV 2026 Information Booklets (incl. #4 payroll, #14 VAT, #18 invoicing, #73 PIT allowances):** https://nav.gov.hu/ugyfeliranytu/nezzen-utana/inf_fuz/2026 · English: https://nav.gov.hu/en/taxation/Booklets
- **NAV 2026 Forms (`2665` ÁFA, `26A60` EU Recap, `2608` Payroll, `08E` Registration, `2629` TAO):**
  - `2665`: https://nav.gov.hu/nyomtatvanyok/letoltesek/nyomtatvanykitolto_programok/nyomtatvanykitolto_programok_nav/2665
  - `2608`: https://nav.gov.hu/nyomtatvanyok/letoltesek/nyomtatvanykitolto_programok/nyomtatvanykitolto_programok_nav/2608
  - `08E`: https://nav.gov.hu/nyomtatvanyok/letoltesek/nyomtatvanykitolto_programok/nyomtatvanykitolto_programok_nav/08E
- **NAV e-Nyugta / Receipt Data Reporting (from 1 Sep 2026):** https://nav.gov.hu/ado/enyugta/nyugtaadat-szolgaltatas
- **NAV Employer Social Contribution Tax (13%):** https://nav.gov.hu/ugyfeliranytu/adokulcsok_jarulekmertekek/szocialis_hozzajarulasi_ado/a-szocialis-hozzajarulasi-ado-merteke
- **NAV Online Számla v3.0 API Endpoints:**
  - Production: `https://api.onlineszamla.nav.gov.hu/invoiceService/v3/`
  - Sandbox: `https://api-test.onlineszamla.nav.gov.hu/invoiceService/v3/`
- **Magyar Közlöny — 2026 Minimum Wage (Government Decree 426/2025):** https://magyarkozlony.hu/dokumentumok/07b1e2fdffc8e80dff43e39b1b01b4a955ad4441/letoltes#page=60
- **Magyar Nemzeti Bank (MNB) Exchange Rate Service:** https://www.mnb.hu/en/arfolyamok (SOAP/WSDL: `http://www.mnb.hu/arfolyamok.asmx?wsdl`)
- **Hungarian Central Statistical Office (KSH) — Intrastat 2026 Thresholds:** https://www.ksh.hu
- **Act C of 2000 on Accounting (§ 169 Retention, § 155 Audit Threshold, EU 2023/2775 Transposition):** https://allamhaztartas.kormany.hu/download/3/9e/63000/ahsz_kapcsolodo_egyseges_%2020250701.pdf#page=75
- **23/2014. (VI. 30.) NGM rendelet (§ 11/A NAV Audit XML Export):** https://jogkodex.hu
- **Enacted Late-2026 Tax Packages (effective 31 Dec 2026 / 1 Jan 2027):** **Act LXXV of 2026** (Net Wealth Tax, 1%/1.5% above HUF 1B, in force 31 Dec 2026), **Act LXXVI of 2026** (new 2027 KATA regime, B2B permitted with 15% supplementary tax), **Act LXXVII of 2026** (minimum wage tax credit, mother-exemption HUF 1M/mo cap & 2-child <40 freeze), **Act LXXIX of 2026** (two-tier TAO 9%/15% at EUR 500M, HIPA credit, 0.5% Innovation Contribution, R&D 20% credit), **Act LXXX of 2026** (Individual Exit Tax, QDMTT alignment, s. 126 repeal of 50% *Átalány* cost ratio) — published in *Magyar Közlöny*.
- **Related Prior Enactments:** **Act XL of 2026** (Annex 3/B 0% zero-rated prescription-only medicines) · **Act LXXXIII of 2025** (indefinite crypto loss carryforward).
- **2027 VKF Minimum Wage Agreement (signed 26 Nov 2026):** General HUF 347,000 / Guaranteed HUF 396,000 (net **HUF 281,220**).
- **Hungarian State Treasury (Sick Leave Rules):** https://www.allamkincstar.gov.hu/egeszsegbiztositas/Betegseg/tappenz-betegszabadsag

---

## Independent Grok 4.7 Review Verification (2026-12-20)

All findings from the independent Grok 4.7 adversarial review have been incorporated and reconciled in this dossier:
- **Personal & wealth reforms:** Added **Net Wealth Tax (Act LXXV/2026)** (>HUF 1B at 1% / >100B at 1.5%, in force 31 Dec 2026, first return 31 Aug 2027), **2027 Mother exemption caps** (**Act LXXVII/2026**: 2-child stays <40; all 3 capped at HUF 1M gross/mo = max HUF 150k/mo / 1.8M/yr SZJA; 2026 uncapped), **2027 *Átalány* 45%** (**Act LXXX/2026 s. 126**; caps HUF 41.64M / 208.20M, tax-free HUF 2.082M), **new 2027 KATA (Act LXXVI/2026)** alongside parallel legacy KATA through 2028, and **2027 guaranteed-minimum net HUF 281,220**.
- **Corporate & sector rules:** Updated **Innovation Contribution** (0.3% → **0.5%** in 2027, medium/large only), **retail surtax** bands (0% ≤1B, 0.15% [0.45% 2027] 1B–50B, 1% 50B–150B, 4.5% >150B), **2027 R&D 20% credit & 3× researcher wage deduction**, **2027 *kiemelt részesedés*** (≥10% without 75-day notice), **2027 large-company HIPA credit** (85% HIPA up to 25% TAO; EUR 500M ≈ HUF 192.7B @ 385.40), and **KIVA** standalone HUF 6B balance-sheet entry test + exit solely >200 staff / >HUF 12B revenue.
- **VAT, CTC, crypto & exit tax:** Fixed **prescription-only medicines 0%** (**Act XL/2026**, OTC stays 5%), receipt reporting **3 days → 7 days (1 Jan 2027)**, hardware *e-pénztárgép* **1 Jul 2028**, mandatory large-filer `eÁFA` **1 Jul 2027**, **indefinite crypto loss carryforward** (**Act LXXXIII/2025**) + DAC8 filing **~31 Mar 2027**, and **Exit Tax** conditions (NYESZ/cash excluded, unpaid approved dividends included, Hungary loses taxing right).
- **Source list:** Added **Acts LXXV, LXXVI, XL/2026**, and **LXXXIII/2025**.
