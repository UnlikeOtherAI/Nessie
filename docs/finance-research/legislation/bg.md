# Bulgaria (BG) — 2026 Commercial & Personal Financial & Tax Legislation Dossier

**Jurisdiction:** Republic of Bulgaria (`BG`)  
**Verification date:** `2026-12-20`  
**Currency regime:** **Euro (`EUR`)** effective **1 January 2026** (21st Eurozone member state), replacing the Bulgarian Lev (`BGN`) at the irrevocable fixed conversion rate **`1 EUR = 1.95583 BGN`**.  
**Primary existing Nessie references:**
- [`docs/platform-skills/finance-accounting-bg/SKILL.md`](../../platform-skills/finance-accounting-bg/SKILL.md) (reviewed 2026-12-07)
- [`docs/platform-skills/finance-accounting-bg/employment.md`](../../platform-skills/finance-accounting-bg/employment.md) (reviewed 2026-12-07)

> **Key 2026 Highlights:**
> 1. **Euro adoption (1 Jan 2026):** Legal tender, accounting ledgers, tax returns, and statutory thresholds converted from BGN to EUR under the *Law on the Introduction of the Euro in the Republic of Bulgaria* (`ЗВЕРБ`). Mandatory dual pricing ran **8 August 2025 – 8 August 2026**; dual cash circulation ran **1–31 January 2026**. Pre-2026 tax periods remain filed/reconciled in BGN even when submitted in 2026.
> 2. **Mid-year 2026 Social Security Budget Act (`ЗБДОО 2026`, SG No. 68 / 28 Jul 2026):** Because the 2026 budget was adopted mid-year, **monthly insurable income caps/floors split into two periods**: Jan–Jul 2026 (max cap **€2,111.64**, self-insured min **€550.66**) vs Aug–Dec 2026 (max cap **€2,300.00**, self-insured min **€620.20**). National minimum wage was **€620.20** from 1 Jan 2026.
> 3. **Dividend WHT stayed 5%** — an early 2026 budget draft proposing 10% was dropped. Flat CIT (**10%**) and flat PIT (**10%**) remain unchanged.
> 4. **VAT threshold (1 Jan 2026):** Domestic mandatory registration threshold is **€51,130** (replacing BGN 100,000; not BGN 166,000), tracked cumulatively per **calendar year** (not rolling 12 months), alongside the EU cross-border SME scheme cap of **€100,000** (`Directive (EU) 2020/285`).
> 5. **SAF-T Bulgaria launched 1 January 2026** in 5 phased cohorts (2026–2030), with monthly XML files due **by the end of the following month** (amended from 14th by SG No. 65/2025).
> 6. **Accountancy Act EU 2023/2775 thresholds in EUR:** Updated into law in **SG No. 113 / 16 Dec 2026** (effective **19 Dec 2026**, 3 days after promulgation). **SG No. 110 / 8 Dec 2026** separately enacted the 2027+ VAT threshold ramp (€60k/€70k/€75k), mandatory e-invoicing from **1 July 2028**, and the 2027 Art. 216(2) personal-use tax increase (3% → 7%).

---

## 1. Jurisdiction Identity & Statutory Identifiers

| Attribute | Value |
| --- | --- |
| ISO 3166-1 alpha-2 / alpha-3 / numeric | `BG` / `BGR` / `100` |
| Legal currency (from 2026-01-01) | **Euro (`EUR`)** — ISO 4217 `978` |
| Legacy currency (through 2025-12-31) | **Bulgarian Lev (`BGN`)** — ISO 4217 `975` |
| Irrevocable fixed conversion rate | **`1 EUR = 1.95583 BGN`** (never truncated/rounded before division) |
| Conversion rounding rule (`ЗВЕРБ`) | Divide BGN by full `1.95583`, round half-up to 2 decimal places (3rd decimal `< 5` → down, `≥ 5` → up) |
| Dual-pricing mandatory window | **8 August 2025 – 8 August 2026** |
| Dual-cash circulation window | **1 January 2026 – 31 January 2026** |
| Bank account conversion | Automatic overnight on 1 Jan 2026, free of charge; **IBANs unchanged** |
| Fiscal / Tax year | **Calendar year** (`1 January – 31 December`) |
| EU / Eurozone membership | EU member (since 2007); Schengen area; **Eurozone member (since 2026-01-01)** |
| Official languages (filings) | Bulgarian (`bg`, Cyrillic) |
| Time zone | EET (`UTC+2`) / EEST (`UTC+3`) |

### Key Statutory Authorities

| Authority | Bulgarian Name / Acronym | Mandate | Official URL |
| --- | --- | --- | --- |
| National Revenue Agency | Национална агенция за приходите (**НАП / NRA**) | CIT, PIT, VAT, VIES, Intrastat, WHT, SAF-T, SS collection, Declaration 1/6, Employment Register, fiscalization | `https://nra.bg` |
| National Social Security Institute | Национален осигурителен институт (**НОИ / NSSI**) | Pensions, sickness/maternity, unemployment, work accidents, benefit payouts | `https://www.noi.bg` / `https://www.nssi.bg` |
| National Health Insurance Fund | Национална здравноосигурителна каса (**НЗОК / NHIF**) | Mandatory public health insurance (8% rate) | `https://www.nhif.bg` |
| Ministry of Finance | Министерство на финансите (**МФ**) | Tax & accounting legislation, Euro changeover policy, State Budget | `https://www.minfin.bg` |
| Bulgarian National Bank | Българска народна банка (**БНБ / BNB**) | Central bank (Eurosystem member from 2026), ECB FX reference rate publication | `https://www.bnb.bg` |
| Commercial Register & Non-Profit Legal Entities / BULSTAT | Търговски регистър и РЮЛНЦ / БУЛСТАТ (Агенция по вписванията) | Entity registration, annual financial statements (`ГФО`), UBOs, BULSTAT numbers | `https://portal.registryagency.bg` |
| General Labour Inspectorate | Главна инспекция по труда (**ГИТ / GLI**) | Labour Code compliance, working time, termination & register enforcement | `https://gli.government.bg` |
| National Statistical Institute | Национален статистически институт (**НСИ / NSI**) | Annual Activity Reports (`ГОД`), Intrastat threshold setting | `https://www.nsi.bg` |
| Official Euro Portal | Еврото в България | National Euro changeover FAQ & business guidance | `https://www.evroto.bg/en` |

### Statutory Identifier Formats, Regexes & Checksum Algorithms

| Identifier | Scope | Format | Regex | Checksum / Structure Notes |
| --- | --- | --- | --- | --- |
| **VAT Number (`ИН по ЗДДС`)** | VAT-registered entities & individuals | `BG` + 9 digits (legal entities) **or** `BG` + 10 digits (individuals / foreign entities) | `^BG\d{9,10}$` | Prefix `BG` followed by valid 9-digit EIK/BULSTAT or 10-digit EGN/LNCh. EU SME scheme cross-border variant may carry `-EX` suffix in EU registry frameworks. |
| **EIK / BULSTAT (`ЕИК / БУЛСТАТ`)** | Companies, sole traders (`ET`), non-profits, branches | 9 digits (main entity) **or** 13 digits (branch/subdivision) | `^\d{9}(\d{4})?$` | **9-digit check digit ($d_9$):** $S_1 = \sum_{i=1}^{8} i \cdot d_i$, $r_1 = S_1 \bmod 11$. If $r_1 < 10$, $d_9 = r_1$. If $r_1 = 10$, compute $S_2 = \sum_{i=1}^{8} (i+2) \cdot d_i$, $r_2 = S_2 \bmod 11$; $d_9 = r_2$ if $r_2 < 10$ else `0`. **13-digit branch check digit ($d_{13}$):** weights `[2, 7, 3, 5]` on digits $d_9..d_{12}$, mod 11 fallback weights `[4, 9, 5, 7]` if $r_1 = 10$ (`0` if $r_2 = 10$). |
| **EGN (`ЕГН`)** | Bulgarian citizens & permanent residents | 10 digits (`YYMMDDRRRC`) | `^\d{10}$` | Digits 1–6 = DOB (`MM`: +0 for 1900s, +20 for 1800s, +40 for 2000s). Digit 9 parity: even = male, odd = female. **Digit 10 check digit:** weights `[2, 4, 8, 5, 10, 9, 7, 3, 6]` on $d_1..d_9$, $r = S \bmod 11$; `0` if $r = 10$. |
| **LNCh (`ЛНЧ`)** | Foreign nationals with BG residence | 10 digits | `^\d{10}$` | **Digit 10 check digit (mod 10):** weights `[21, 19, 17, 13, 11, 9, 7, 3, 1]` on $d_1..d_9$; $d_{10} = S \bmod 10$. |
| **BG IBAN** | Bank accounts | 22 chars (`BGkk` + 4-letter bank code + 14-char BBAN) | `^BG\d{2}[A-Z]{4}\d{4}[0-9A-Z]{10}$` | ISO/IEC 7064 **MOD 97-10** (remainder must equal `1`). Unchanged by 2026 Euro adoption. |

*(Legacy pre-changeover note: verify strict EGN/LNCh/EIK checksums in addition to regex; `BG\d{9,10}` covers both entity and natural-person registrations.)*

---

## 2. Commercial & Corporate Taxes (2026)

### 2.1 Corporate Income Tax (`ЗКПО / CITA`)

| Parameter | 2026 Statutory Rule |
| --- | --- |
| **Headline CIT rate** | **10% flat** (lowest standard CIT rate in the EU). Unchanged in 2026. |
| **Alternative tax regimes** | Gambling / special activity taxes; tonnage tax (optional maritime); **one-off tax on expenses** (10%, see §2.4). |
| **Pillar Two (Global Minimum Tax, 15%)** | Applies to MNE & large domestic groups with consolidated revenue **`≥ €750M`** in ≥ 2 of the preceding 4 fiscal years: **QDMTT** (since 2024-01-01), **IIR** (since 2024-01-01), **UTPR** (since 2025-01-01). Requires dedicated NRA Pillar Two return and GloBE Information Return (`GIR`) notifications. |
| **Tax loss carryforward (Art. 70 ЗКПО)** | **5 consecutive tax years** following the loss year; **no annual percentage cap** in 2026 (100% of positive tax result can be offset). |
| **Annual CIT return & payment** | Electronic filing (Art. 92 ЗКПО) + payment due **30 June** of the following year (i.e., 2025 return due **30 June 2026**; 2026 return due **30 June 2027**). |
| **Advance CIT installments** | Based on **net sales revenue from 2 years prior** (2024 revenue determines 2026 installments):<br>• **`≤ €153,387.56`** (former BGN 300,000): **Exempt** (optional quarterly).<br>• **`€153,387.57 – €1,533,875.64`** (BGN 300k–3M): **Quarterly** (3 installments: 15 Apr, 15 Jul, 1 Dec).<br>• **`> €1,533,875.64`** (former BGN 3M): **Monthly** (12 installments; 15th of month for Apr–Nov, 1 Dec for Dec, Jan–Mar due 15 Apr).<br>• **Art. 88 correction deadline:** declaration to adjust advance installments due **15 November** (**Mon 16 November 2026** due to Sunday rollover).<br>• Newly incorporated companies are exempt in year of incorporation and the next year. |
| **Interest deductibility (ATAD)** | Exceeding borrowing costs cap: greater of **€3,000,000** or **30% of tax-adjusted EBITDA**. |
| **Transfer pricing** | Mandatory Local File for entities exceeding statutory thresholds (prepared by CIT return deadline, 30 June); arm's-length principle enforced. |

### 2.2 Value Added Tax (`ЗДДС / VAT Act`)

| Parameter | 2026 Statutory Rule |
| --- | --- |
| **Standard rate** | **20%** (including restaurant & catering services — temporary pandemic 9% rate expired end-2024). |
| **Reduced rate** | **9%** — hotel & similar accommodation (incl. holiday/camping); books (print & digital, textbooks, children's/colouring books), newspapers & magazines; **baby food & infant hygiene products (Art. 66a ЗДДС)**. |
| **Zero rate (0%)** | Exports outside EU, intra-EU supplies (`ICS`), international transport & related services, qualifying EU/diplomatic supplies. |
| **Exempt (no credit)** | Financial & insurance services, healthcare, education, residential rent, certain land/old-building supplies (with option to tax). |
| **Domestic mandatory registration threshold (Art. 96 ЗДДС)** | **`€51,130`** in 2026 *(replaced legacy BGN 100,000 = €51,129.19 exact; **BGN 166,000 / ~€84,874 was NOT retained**)*.<br>**Calculation period changed from 1 Jan 2026:** cumulative **calendar year** (1 Jan – 31 Dec), replacing the old rolling 12-month window.<br>**Enacted 2027+ ramp (SG No. 110 / 8 Dec 2026):** **`€60,000`** (2027) → **`€70,000`** (2028) → **`€75,000`** (2029). |
| **Registration filing deadline** | Within **7 days** of exceeding €51,130; effective from the day *following* crossing the threshold. Penalties for late registration: approx. **€255.65 – €2,556.46** (former BGN 500–5,000) + assessed VAT + statutory interest. |
| **EU Cross-Border SME Scheme (`Directive (EU) 2020/285`)** | Effective 1 Jan 2026: EU-wide annual turnover cap **`€100,000`** (plus remaining below each Member State's domestic threshold). |
| **Reverse-charge special registrations** | Mandatory for receiving/supplying cross-border B2B services under Art. 97a ЗДДС (no minimum threshold; 7 days before tax event), intra-EU acquisitions > `€10,225.84` (former BGN 20,000), distance sales/OSS `€10,000` EU-wide. |
| **Monthly VAT return & ledgers** | **Calendar-month** reporting period. Return (`DEKLAR.TXT`) + Sales Ledger (`PRODAGBI.TXT`) + Purchase Ledger (`POKUPKI.TXT`) due **by the 14th of the following month** (including nil returns), signed with QES. |
| **VAT corrections (Art. 126 ЗДДС)** | *Before 14th deadline:* submit replacement return & ledgers. *After deadline:* omitted document booked in **discovery period**; incorrectly reflected document requires **written notification to NRA** + adjustment authorization. |
| **VIES declaration** | Submitted electronically with monthly VAT return by the **14th of the following month** for qualifying intra-EU goods/services supplies & triangular transactions. |
| **Intrastat thresholds (EUR)** | **2026:** Arrivals **`€899,874`** (former BGN 1,760,000); Dispatches **`€1,150,407`** (former BGN 2,250,000).<br>**2027:** Arrivals **`€900,000`**; Dispatches **`€1,100,000`**.<br>Monthly filing due **14th of the following month**; thresholds tracked independently. |
| **FX conversion rates (from 2026)** | **ECB euro reference exchange rates** (published via BNB) replace the pre-2026 BNB BGN fixing rates for foreign-currency VAT invoices & accounting entries. |

### 2.3 Withholding Taxes (`ЗКПО / ЗДДФЛ`)

| Income Type | Domestic WHT Rate (2026) | EU Directive / Treaty Relief |
| --- | --- | --- |
| **Dividends & liquidation quotas** (to resident/non-resident individuals & non-EU entities) | **5% final WHT** *(early 2026 draft proposal to double to 10% was **dropped**)* | **0%** for **Bulgarian-to-Bulgarian corporate dividends** and corporate parent entities resident in the **EU/EEA** under Art. 194(3) ЗКПО / EU Parent-Subsidiary Directive (generally no minimum holding threshold/period for BG-source EU/EEA dividends except anti-abuse / transparent entities; check beneficial ownership & substance). Combined CIT + dividend effective burden for individuals = **14.50%** (`10% + 5% × 90%`). |
| **Interest** (outbound to non-resident entities) | **10%** | **0%** under EU Interest & Royalties Directive (`≥ 25%` shareholding held continuously for `≥ 2 years`, or qualifying collateralized debt/bonds) or reduced via **DTT** (~70 treaties). |
| **Royalties** (outbound to non-resident entities) | **10%** | **0%** under EU Interest & Royalties Directive (`≥ 25%` for `≥ 2 years`) or reduced via **DTT**. |
| **Technical, management & consulting services** (outbound to non-resident entities) | **10%** | Often **0%** under Business Profits article of an applicable **DTT** (requires tax residency certificate, beneficial ownership & substance; if > threshold/year, NRA advance clearance procedure applies under ДОПК Art. 135–142). |
| **Rental income, capital gains on BG real estate/shares, penalties/damages to blacklisted jurisdictions** | **10%** | DTT override where applicable (except low-tax/blacklisted jurisdiction rules). |
| **Filing & payment** | Quarterly WHT declaration (Art. 201 ЗКПО / Art. 55 ЗДДФЛ) due by the **end of the month following the quarter** of accrual/distribution. |

### 2.4 Local & Transaction Taxes (incl. One-Off Expenses Tax)

| Tax | Statutory Rate / Range (2026) | Notes / Sofia Rate |
| --- | --- | --- |
| **Annual Real Estate Tax (`Данък върху недвижимите имоти`)** | **0.01% – 0.45%** of municipal tax valuation (*danachna otsenka*) or book value (for enterprises: higher of gross book value & tax valuation for non-residential). | **Sofia Municipality: `0.1875%`** (1.875‰). Primary residence gets a **50% discount** for individuals (75% for disabled persons). Separate municipal waste fee (`ТБО`) applies. |
| **Property Transfer / Acquisition Tax (`Данък при възмездно придобиване`)** | **0.1% – 3.0%** of higher of purchase price or tax valuation. | **Sofia Municipality: `3.0%`**. Paid by the buyer at notarial transfer; no separate stamp duty on share transfers. |
| **Motor Vehicle Tax** | Municipal formula (engine power kW × age coefficient × Euro emission class). | Payable annually. |
| **One-Off Corporate Tax on Expenses (Art. 204 ЗКПО)** | **10% final tax** (deductible for CIT) paid annually with CIT return (30 June) | Applies regardless of profit/loss to:<br>• **Representative (entertainment) expenses** (business hosting, gifts, events).<br>• **Social expenses in kind** provided universally to staff (e.g., voluntary health/life insurance, food vouchers).<br>• **Management-vehicle expenses** (maintenance, operation, fuel). |
| **Personal Use of Company Assets Tax (Art. 216(2) ЗКПО)** | **3% in 2026** → **7% from 1 Jan 2027** *(SG No. 110 / 8 Dec 2026)* | **Separate tax** from Art. 204 (not an alternative to the 10% tax). Applies to expenses related to company assets used for both business and personal purposes (taxable base per Art. 204(1)(4) / Art. 215a). |
| **Electronic Food Vouchers Exemption** | **Exempt** from 10% expense tax, PIT & SS up to **`€102.26` / employee / month** (former BGN 200) | Fully electronic since mid-2024; must be granted to all employees equally and company must have no enforceable public debts. |

### 2.5 Statutory Accounting, Entity Categories & Audit (`Закон за счетоводството`)

Bulgaria transposed **Commission Delegated Directive (EU) 2023/2775** and expressed all category thresholds directly in **EUR** via **State Gazette No. 113 / 16 December 2026** (effective **19 December 2026**, 3 days after promulgation). An entity qualifies for a category if on 31 December it does **not exceed at least 2 of 3 criteria**; a category **changes only after two consecutive reporting periods** (Art. 20):

| Category (Art. 19) | Balance Sheet Total Assets | Net Sales Revenue | Avg. Employees |
| --- | --- | --- | --- |
| **Micro (`Микропредприятие`)** | `≤ €450,000` | `≤ €900,000` | `≤ 10` |
| **Small (`Малко предприятие`)** | `≤ €5,000,000` | `≤ €10,000,000` | `≤ 50` |
| **Medium (`Средно предприятие`)** | `≤ €25,000,000` | `≤ €50,000,000` | `≤ 250` |
| **Large (`Голямо предприятие`)** | Exceeds **at least two** of the three medium ceilings (`> €25,000,000` assets, `> €50,000,000` net sales, `> 250` avg. employees) | *(≥ 2 of 3)* | *(≥ 2 of 3)* |

| Compliance Area | 2026 Rule |
| --- | --- |
| **Mandatory Statutory Audit (Art. 37, SG 113 §7)** | • **Small enterprises** exceeding **≥ 2 of 3 statutory thresholds**: Assets **`€2,050,000`**, Net Sales Revenue **`€4,100,000`**, Avg. Employees **`50`** *(these round EUR amounts are the enacted statutory figures in Art. 37(1)(1), not informal rounding of €2,045,167.52 / €4,090,335.05)*.<br>• **All Medium, Large, and Public-Interest Entities (PIEs)** require mandatory audit.<br>• **Non-profit legal entities (`ЮЛНЦ`):** mandatory audit if exceeding **≥ 1 of**: Assets **`€510,000`**, total income **`€1,020,000`**, or economic-activity income **`€510,000`** (SG 113).<br>• Blanket audit requirement solely for being a joint-stock company (`AD`) was **abolished** — size criteria govern. |
| **Other SG 113 Thresholds** | • **Inventory / ET income-statement-only threshold:** **`€130,000`** (simplified annual reporting where applicable).<br>• **Sustainability reporting (CSRD):** net sales **`> €450,000,000`** and **`> 1,000`** avg. employees (SG 113 alignment). |
| **Accounting Standards** | National Accounting Standards (**NСC / NAS**) for SMEs; **IFRS** mandatory for PIEs and certain groups (optional for others). |
| **Commercial Register filing (`ГФО`)** | Annual financial statements must be published in the **Commercial Register** (`portal.registryagency.bg`) by **30 September** of the following year (no state fee for electronic publication). *Note:* **30 June** is the deadline for the **CIT return**, **NSI annual activity report (`ГОД`)**, and **one-off dormant / no-activity declaration** (Art. 38(9)). *(Many accountants batch preparation to 30 June — verify whether entity has activity vs dormant.)* |
| **Retention Periods (Art. 12 Accountancy Act; Art. 38 ДОПК)** | • **Payroll sheets & employment/insurance records:** **50 years** (from 1 Jan of following year).<br>• **Accounting registers, financial statements, audit & tax-control docs:** **10 years**.<br>• **Other accounting documents:** **3 years**.<br>*(Check tax limitation periods & open proceedings before disposal.)* |

### 2.6 E-Invoicing, SAF-T Bulgaria & Fiscalization

#### SAF-T Bulgaria Phased Rollout (2026–2030)

Legally enacted under **ДОПК Art. 71k** (amended by SG No. 65/2025):

| Phase / Cohort | Start Date | Scope & Art. 19 Enterprise Criteria (2-year lookback) |
| --- | --- | --- |
| **Phase 1** | **1 January 2026** | **Large enterprises** (Art. 19 Accountancy Act) with net sales revenue **`> BGN 300M` (`~€153.4M`)** **or** net NRA tax & SS receipts **`> BGN 3.5M` (`~€1.79M`)** on **2023 data** |
| **Phase 2** | **1 January 2027** | **Large, medium & small enterprises** meeting the same thresholds (**`> BGN 300M`** net sales or **`> BGN 3.5M`** NRA receipts) on **2024 data** |
| **Phase 3** | **1 January 2028** | **Large, medium & small enterprises** meeting **`> BGN 15M` (`~€7.67M`)** net sales or **`> BGN 1.5M` (`~€767k`)** NRA receipts |
| **Phase 4** | **1 January 2029** | **All remaining large, medium & small enterprises** |
| **Phase 5** | **1 January 2030** | **All remaining obliged enterprises, incl. VAT-registered micro-enterprises** *(non-VAT-registered micro-enterprises are exempt)* |

- **Monthly SAF-T XML** (GL entries, AR/AP, sales/purchase invoices, payments, master data/tax codes): due **by the end of the following month** (amended from the 14th by SG No. 65/2025).
- **Annual SAF-T XML** (fixed assets acquisitions, disposals, depreciation, balances): due **30 June** of the following year.
- **On-Demand SAF-T XML** (inventory): produced upon formal NRA notice.
- **Grace period & error handling:** First **6 monthly reports** for each newly onboarded wave can be corrected without penalties until the 7th filing deadline. Rejected files must be corrected and resubmitted within **7 days**. Persistent non-compliance fines reach up to former **BGN 15,000 (~€7,669)** per file.
- **Submission channel:** Electronic XML signed with QES via the NRA Electronic Services Portal (`https://nra.bg/wps/portal/nra/proekti/sistema-za-schetovodno-otchitane/sistema-za-schetovodno-otchitane`).

#### E-Invoicing, Fiscal Cash Registers & Monthly NRA Ledger Files

- **Current B2G:** Public authorities must accept structured **EN 16931** XML e-invoices via **CAIS EPP** / Peppol.
- **Current B2B/B2C:** PDF/email e-invoices valid with recipient consent; **no real-time clearance mandate in 2026**.
- **Enacted B2B/B2G Real-Time Clearance (1 July 2028, SG No. 110 / 8 Dec 2026, ViDA-aligned):** Mandatory structured **EN 16931 XML** B2B e-invoicing enacted effective **1 July 2028** via NRA's central platform (`NISSEF`) for unique compliance codes and pre-filled VAT returns (replacing `POKUPKI.TXT`/`PRODAGBI.TXT` once live).
- **Ordinance N-18 (`Наредба Н-18`) Fiscalization & SUPTO:** Retail/cash/card POS sales require NRA-linked fiscal devices transmitting continuous remote daily reports (Z-reports) in **EUR** from 1 Jan 2026. E-shops using alternative non-cash payment receipts must comply with Ordinance N-18 audit trail rules. Integrated sales management software (**SUPTO / СУПТО**) must be declared to NRA where covered by ordinance criteria.
- **Monthly VAT Ledger Format (`VatDek`):** Accompanying every monthly VAT return by the 14th:
  - `DEKLAR.TXT` — summary VAT return
  - `PRODAGBI.TXT` — sales ledger (document type, number, issue/tax-event dates, counterparty VAT ID, taxable base, VAT rate/amount)
  - `POKUPKI.TXT` — purchase ledger (input VAT invoices, reverse-charge protocols, import declarations)

---

## 3. Personal Taxes (2026)

### 3.1 Tax Residency (`Art. 4 ЗДДФЛ`)

An individual is a **Bulgarian tax resident** (taxed on **worldwide income**) if they meet **any** of the following:
1. **Permanent address** (`постоянен адрес`) registered in Bulgaria — **subject to Art. 4(5) carve-out:** if permanent address is in BG *but* **centre of vital interests is outside BG**, the person is **not** a BG tax resident.
2. **Physical presence > 183 days** in **any rolling 12-month period** (arrival & departure count as full days; days solely for education/medical treatment excluded). Residency applies to the **entire calendar year** in which day 183 is crossed.
3. **Assigned abroad** by the Bulgarian state or a Bulgarian enterprise (incl. family).
4. **Centre of vital interests** in Bulgaria (family ties, home ownership/lease, primary employment/business, asset management).

Non-residents are taxed only on **Bulgarian-source income**. Dual-residency conflicts resolved by Double Tax Treaty tie-breaker rules (NRA Certificate of Tax Residency: Form `OKd-273`).

### 3.2 Personal Income Tax (`ЗДДФЛ`)

| Parameter | 2026 Statutory Rule |
| --- | --- |
| **General flat PIT rate** | **10% flat** (employment, freelancers, rentals, capital gains, interest, misc. income). **No tax-free personal allowance.** |
| **Sole Trader (`ЕТ / ET`)** | **15% flat** on accounting profit (Commercial Register registration). **Single-entry bookkeeping** permitted up to **`€50,000`** prior-year net sales revenue (Accountancy Act Art. 3(4), SG No. 113); double-entry above. |
| **Dividend / liquidation quota tax** | **5% final WHT** (withheld at source for BG entities; self-declared for foreign dividends). |
| **Annual PIT Return** | Due **30 April** of the following year (2025 return due 30 Apr 2026; 2026 return due 30 Apr 2027). |
| **Early-filing discount** | **5% discount** on tax due if filed electronically and paid in full by **31 March** with no public debts (capped at **`€255.65`**, former BGN 500). |
| **Key personal tax reliefs** | Child relief (`€306.78` / 1 child, etc. subject to annual budget confirmation), young-family mortgage interest relief, voluntary pension/life/health insurance (up to 10% of taxable base each), charitable donations (5%–50%), disability allowance. |

### 3.3 Self-Employed & Freelancers (`СОЛ / Свободна професия`)

- **Statutory (normative) expense deductions** (no receipts required; PIT 10% applies to remainder after deduction **and** mandatory SS contributions):
  - **25% deduction** — consultants, IT contractors, engineers, designers, accountants, general liberal professions (**effective PIT = 7.5%** before SS deduction).
  - **40% deduction** — authors, artists, journalists, lawyers, notaries, registered craftspeople, inventors (**effective PIT = 6.0%** before SS deduction).
  - **60% deduction** — registered agricultural producers (unprocessed products).
  - *(Note: **10% deduction** on rental income — effective PIT 9.0%.)*
- **Mandatory self-insured (`СОЛ`) social & health insurance rates (2026, unchanged throughout year):**
  - **Standard (excl. General Sickness & Maternity / ОЗМ):** **`27.8%`** (State Pension + DZPO 5% + Health 8%; if born before 1960, no DZPO — total Pension 19.8% + Health 8% = 27.8%).
  - **With General Sickness & Maternity (`ОЗМ`, optional +3.5%):** **`31.3%`**.
- **2026 Self-Insured Monthly Insurable Income Bounds (`ЗБДОО 2026`, SG No. 68/2026):**

| Period | Minimum Monthly Base | Min Contribution (27.8%) | Min Contribution (31.3%) | Maximum Monthly Cap |
| --- | --- | --- | --- | --- |
| **1 Jan – 31 Jul 2026** | **`€550.66`** *(1,077 BGN)* | `€153.08` | `€172.35`–`€172.36`* | **`€2,111.64`** *(4,130 BGN)* |
| **1 Aug – 31 Dec 2026** | **`€620.20`** *(min wage)* | `€172.42` | `€194.12`–`€194.13`* | **`€2,300.00`** |

*\*Per-fund rounding vs aggregate rounding differs by €0.01.*  
- **Health-only minimum floor (unemployed / non-insured persons paying NHIF 8%):** **`€275.33`** / mo (Jan–Jul 2026) and **`€310.10`** / mo (Aug–Dec 2026) — 50% of the self-insured minimum monthly base (`8%` health rate applies to this floor).
- **Annual equalization (`Таблица 1 & 2`):** Self-insured persons true-up actual annual taxable income (capped at annual sum of monthly maximums = `7 × €2,111.64 + 5 × €2,300.00 = €26,281.48` for 2026) with their annual PIT return by **30 April**.
- **Note on VAT:** Freelancers / sole traders must still monitor the **`€51,130`** calendar-year VAT threshold (and Art. 97a reverse-charge registration for cross-border B2B services from day 1!).

### 3.4 Employment, Minimum Wage & Social Security (2026)

| Parameter | 2026 Statutory Value |
| --- | --- |
| **National Minimum Wage** (from 1 Jan 2026) | **`€620.20` / month** *(former BGN 1,213)* |
| **Maximum Monthly Insurable Income Cap** | **Jan–Jul 2026:** **`€2,111.64`** *(BGN 4,130)*<br>**Aug–Dec 2026:** **`€2,300.00`** *(SG No. 68 / 28 Jul 2026)* |
| **Working time & leave** | 8 h/day, 5-day week (40 h); minimum **20 working days** paid annual leave. |
| **Employer sick pay** | First **2 working days** of an ordinary insured sickness spell paid by employer at **70%** of prescribed daily average (NSSI pays from day 3). |
| **Electronic Employment Register** | Replaced paper labour books (labour-code employees from 1 Jun 2025; **civil-service e-records start 1 June 2026**): conclusion/amendment **within 3 days**; **start-of-work notice before first working day**; termination **within 7 days**. |
| **Declaration 1 & Declaration 6** | **Declaration 1** (individual insurance data) & **Declaration 6** (aggregate liabilities) submitted electronically under Ordinance N-13, generally **by the 25th of the following month** (Form 6 timing tied to liability/payment event). |

#### Standard 3rd-Category Labour Social & Health Contribution Rates (2026)

**Born after 31 December 1959** (2nd-pillar DZPO applies):

| Fund | Employee | Employer | Combined |
| --- | :---: | :---: | :---: |
| State Pension Fund (`Фонд Пенсии`) | `6.58%` | `8.22%` | `14.80%` |
| Supplementary Universal Pension (`ДЗПО / УПФ`, 2nd Pillar) | `2.20%` | `2.80%` | `5.00%` |
| General Sickness & Maternity (`ОЗМ`) | `1.40%` | `2.10%` | `3.50%` |
| Unemployment (`Безработица`) | `0.40%` | `0.60%` | `1.00%` |
| Health Insurance (`НЗОК / NHIF`) | `3.20%` | `4.80%` | `8.00%` |
| Work Accident & Occupational Illness (`ТЗПБ`) | `0.00%` | **`0.40% – 1.10%`** *(by sector risk)* | `0.40% – 1.10%` |
| **TOTAL** | **`13.78%`** | **`18.92% – 19.62%`** | **`32.70% – 33.40%`** |

- **Born before 1 January 1960** (no DZPO): State Pension becomes **`19.80%`** (**`8.78%`** employee / **`11.02%`** employer); **total rates stay identical (`13.78%` EE / `18.92%–19.62%` ER)**.
- **PIT withholding base:** `(Gross Salary − Employee SS) × 10%`. Amounts above the monthly insurable income cap are **exempt from SS/health** but **remain subject to 10% PIT**.
- **Cross-border rounding rule:** Separate historical December 2025 (BGN) payroll runs from January 2026+ (EUR) runs; reconcile Form 1 individual lines against Form 6 per-fund aggregate totals.

### 3.5 Investments, Capital Gains Tax (CGT) & Crypto (2026)

| Asset Class | 2026 Tax Treatment |
| --- | --- |
| **Dividends (BG & foreign)** | **5% final tax** (WHT for BG-source; declared on annual PIT return for foreign-source with DTT credit). |
| **Shares/bonds on regulated EU/EEA stock exchanges** | **0% CGT (exempt)** (Art. 13(1)(3) ЗДДФЛ — includes Bulgarian Stock Exchange & EU/EEA regulated markets, incl. eligible UCITS ETFs traded there). |
| **Non-EU/EEA shares & unlisted equity** | **10% flat** on net annual gain (`gains − losses`), **with 10% statutory cost deduction** under Art. 33(3) ЗДДФЛ (**effective rate = 9.0%**). Same-year loss offset only; **no loss carryforward**. |
| **Crypto-assets (`криптоактиви`)** | Explicitly grouped with financial assets under **Art. 33(3) ЗДДФЛ**: fiat sales and crypto-to-crypto swaps are taxable events; holding (`HODL`) is non-taxable. **10% flat PIT on 90% of net annual gain** (automatic **10% statutory cost deduction**, **effective rate = 9.0%**). Systematic/commercial trading or mining reclassified as business income (**15% ET + SS**). |
| **DAC8 (2026 reporting)** | Enacted via **SG No. 85 / 15 Sep 2026**: Crypto-Asset Service Providers (CASPs) must collect transaction & holding data from 1 Jan 2026; **first filing due 30 June 2027**. |
| **Real estate disposals (Art. 13 ЗДДФЛ)** | **0% exempt** for:<br>• **1 residential property** owned **`> 3 years`**, OR<br>• **Up to 2 real estate properties** (any type) owned **`> 5 years`** (plus agricultural/forest land regardless of count if `> 5 years`).<br>Non-exempt sales taxed at **10%** on `(sale price − acquisition price)` after **10% statutory cost deduction** (effective **9.0%**). |
| **Interest income** | **EU/EEA bank deposits:** **0% exempt** (Art. 13(1)(8) ЗДДФЛ). **Non-EU/EEA bank deposits:** **10%** on annual tax base (Art. 35(3) ЗДДФЛ). **Cooperative member interest:** **10%** final WHT (Art. 38(11) ЗДДФЛ). *(Legacy 8% bank deposit interest tax was repealed on **1 April 2022**.)* |

### 3.6 Wealth, Inheritance & Gift Taxes

| Tax | 2026 Statutory Rule |
| --- | --- |
| **Net Wealth Tax** | **None (0%)**. |
| **Inheritance Tax (`Данък върху наследствата`)** | Municipal tax levied on each heir's share **exceeding `€127,822.97`** (former BGN 250,000):<br>• **Surviving spouse & direct lineal heirs** (children, grandchildren, parents): **0% (exempt)**.<br>• **Siblings & nieces/nephews (collateral):** **0.4% – 0.8%**.<br>• **All other heirs (unrelated):** **3.3% – 6.6%**. |
| **Gift / Donation Tax** | Exempt between spouse & direct lineal relatives; siblings/collateral **0.4%–0.8%**; unrelated **3.3%–6.6%** (municipal rate). |

### 3.7 Expatriate & Mobility Rules

- **No special expat tax regime** (no Beckham/IFRIC/NHR regime) — Bulgaria relies on its flat **10% PIT**, **5% dividend tax**, and **€2,300/mo SS cap** as its baseline competitiveness framework.
- **EU/EEA/Swiss citizens:** Free movement & right to work; register long-term residence if staying > 90 days; EU Regulation 883/2004 **A1 certificates** exempt seconded workers from BG SS.
- **Non-EU citizens:** Work/residence permits (`EU Blue Card`, Single Permit, Digital Nomad / Freelance pathways subject to statutory requirements). Bilateral social security agreements override domestic SS where applicable.
- **FX / Remittance:** No currency exchange controls for EUR/FX capital flows within EU; large cross-border payments subject to standard AML/BNB statistical reporting thresholds.

---

## 4. Actionable Nessie Finance Implementation Spec

### 4.1 `BgCountryFinanceHandler` Parameter Table

```ts
export const BG_FINANCE_2026_CONFIG = {
  countryCode: 'BG',
  currency: 'EUR', // Effective 2026-01-01 (replaces BGN)
  legacyCurrency: 'BGN',
  euroAdoptionDate: '2026-01-01',
  fixedBgnToEurRate: 1.95583, // Divide BGN by 1.95583, round half-up to 2 decimals
  dualPricingWindow: { start: '2025-08-08', end: '2026-08-08' },
  dualCashCirculationWindow: { start: '2026-01-01', end: '2026-01-31' },
  fiscalYearStart: '01-01',
  fiscalYearEnd: '12-31',
  fxRateSource: 'ECB', // Replaces BNB BGN fixing from 2026-01-01

  identifiers: {
    vatRegex: /^BG\d{9,10}$/,
    eikBulstatRegex: /^\d{9}(\d{4})?$/, // Mod-11 dual-pass 9-digit + branch 4-digit check
    egnRegex: /^\d{10}$/,               // Weights [2,4,8,5,10,9,7,3,6] mod 11
    lnchRegex: /^\d{10}$/,              // Weights [21,19,17,13,11,9,7,3,1] mod 10
    ibanRegex: /^BG\d{2}[A-Z]{4}\d{4}[0-9A-Z]{10}$/, // ISO 7064 mod 97-10
  },

  vat: {
    standardRate: 0.20,
    reducedRates: {
      accommodation: 0.09,
      booksAndPress: 0.09,
      babyFoodAndHygiene: 0.09, // Art. 66a
      restaurants: 0.20, // Temporary 9% expired end-2024
    },
    registrationThresholdEur: 51130,     // 2026 calendar-year cumulative
    registrationThresholdRampEur: { 2027: 60000, 2028: 70000, 2029: 75000 }, // SG 110 / 8 Dec 2026
    registrationDeadlineDays: 7,
    euSmeCrossBorderCapEur: 100000,      // Directive (EU) 2020/285
    filingPeriod: 'MONTHLY',
    returnDueDay: 14,                    // Next month (incl. nil returns)
    viesDueDay: 14,
    intrastatThresholds2026Eur: { arrivals: 899874, dispatches: 1150407, dueDay: 14 },
    intrastatThresholds2027Eur: { arrivals: 900000, dispatches: 1100000, dueDay: 14 },
    exportFiles: ['DEKLAR.TXT', 'PRODAGBI.TXT', 'POKUPKI.TXT'],
    electronicClearanceMandate: false,   // B2G EN 16931 live; B2B enacted 2028-07-01 (SG 110)
  },

  cit: {
    headlineRate: 0.10,
    pillarTwoRate: 0.15,
    pillarTwoRevenueThresholdEur: 750_000_000,
    oneOffExpensesTaxRate: 0.10,         // ZKPO Art. 204 (representation, universal social, mgmt vehicles)
    personalAssetUseTaxRate: { 2026: 0.03, from2027: 0.07 }, // ZKPO Art. 216(2), separate tax (SG 110)
    foodVoucherExemptMonthlyEur: 102.26, // Former 200 BGN
    lossCarryforwardYears: 5,
    annualReturnDue: '06-30',
    advanceCorrectionDue: '11-15',       // Art. 88 (2026-11-16 due to Sunday)
    commercialRegisterFilingDue: '09-30', // Dormant decl / NSI / CIT due 06-30
    advanceInstallmentThresholdsEur: {
      exemptUpTo: 153387.56,             // 300k BGN (2 yrs prior revenue)
      quarterlyUpTo: 1533875.64,         // 3M BGN
    },
  },

  wht: {
    dividendsIndividualAndNonEu: 0.05,   // Stayed 5% in 2026 (10% draft dropped)
    dividendsBgAndEuEeaCorporate: 0.00,  // Art. 194(3) ZKPO (anti-abuse / substance check)
    interest: 0.10,
    royalties: 0.10,
    technicalServices: 0.10,
    quarterlyReturnDue: 'END_OF_MONTH_AFTER_QUARTER',
  },

  pit: {
    flatRate: 0.10,
    soleTraderEtRate: 0.15,
    etSingleEntryThresholdEur: 50000,    // Accountancy Act Art. 3(4), SG 113
    freelancerExpenseDeduction: { standard: 0.25, creativeLegal: 0.40, agricultural: 0.60 },
    cryptoAndNonEuCgtDeduction: 0.10,    // Effective CGT = 9.0%
    euRegulatedMarketCgtRate: 0.00,
    euDepositInterestRate: 0.00,         // Non-EU 10% (Art. 35(3)); co-op 10% final (Art. 38(11))
    earlyFilingDiscount: { rate: 0.05, deadline: '03-31', capEur: 255.65 },
    annualReturnDue: '04-30',
    realEstateExemptions: { oneResidentialYears: 3, upToTwoAnyYears: 5 },
    dac8Active: true,                    // SG 85 / 15 Sep 2026; first filing 2027-06-30
  },

  payroll: {
    minimumWageMonthlyEur: 620.20,
    maxInsurableIncomePeriods2026: [
      { from: '2026-01-01', to: '2026-07-31', minSelfInsuredEur: 550.66, healthOnlyFloorEur: 275.33, maxCapEur: 2111.64 },
      { from: '2026-08-01', to: '2026-12-31', minSelfInsuredEur: 620.20, healthOnlyFloorEur: 310.10, maxCapEur: 2300.00 },
    ],
    employeeSsTotalRate: 0.1378,         // Post-1959: 6.58+2.20+1.40+0.40+3.20
    employerSsMinRate: 0.1892,           // Post-1959: 8.22+2.80+2.10+0.60+4.80+0.40 (TZPB min)
    employerSsMaxRate: 0.1962,           // TZPB max 1.10%
    selfInsuredRateStandard: 0.278,      // Excl. OZM
    selfInsuredRateWithOzm: 0.313,       // Incl. OZM (+3.5%)
    employerSickDays: 2,
    employerSickPayRate: 0.70,
    minAnnualLeaveDays: 20,
    employmentRegisterDeadlinesDays: { conclusionOrAmend: 3, startNotice: 'BEFORE_FIRST_WORKING_DAY', terminate: 7 },
    civilServiceErecordsStart: '2026-06-01',
    declaration1And6DueDay: 25,
    retentionYears: { payroll: 50, accounting: 10, other: 3 },
  },

  saft: {
    effectiveFrom: '2026-01-01',
    phases: [
      { phase: 1, start: '2026-01-01', label: 'Large (Art. 19): >300M BGN sales or >3.5M BGN NRA receipts (2023 data)' },
      { phase: 2, start: '2027-01-01', label: 'Large/medium/small: >300M BGN sales or >3.5M BGN NRA receipts (2024 data)' },
      { phase: 3, start: '2028-01-01', label: 'Large/medium/small: >15M BGN sales or >1.5M BGN NRA receipts' },
      { phase: 4, start: '2029-01-01', label: 'All remaining large, medium & small enterprises' },
      { phase: 5, start: '2030-01-01', label: 'All remaining obliged incl. VAT-registered micro (non-VAT micro exempt)' },
    ],
    monthlyDue: 'END_OF_FOLLOWING_MONTH',
    annualFixedAssetsDue: '06-30',
    inventoryDue: 'ON_DEMAND',
    gracePeriodMonths: 6,
    rejectionResubmitDays: 7,
    dialect: 'BG_NRA_SAFT_XML',
  },

  localTaxes: {
    realEstateTaxRange: [0.0001, 0.0045],
    sofiaRealEstateTax: 0.001875,
    propertyTransferTaxRange: [0.001, 0.03],
    sofiaPropertyTransferTax: 0.03,
    inheritanceExemptThresholdEur: 127822.97, // 250k BGN (spouse & direct heirs 0% always)
    netWealthTax: 0.00,
  },
} as const;
```

**Export / validation rules to enforce in `BgCountryFinanceHandler`:**
1. **Period-aware currency & SS cap selection:** Route pre-2026 periods to `BGN` (with optional conversion bridge at `1.95583`); for 2026 payroll, apply `€2,111.64` cap for Jan–Jul and `€2,300.00` cap for Aug–Dec.
2. **Rounding discipline:** Store per-fund lines in Declaration 1/6 separately so €0.01 per-fund vs aggregate differences are reconciled visibly before QES submission.
3. **Dual export dialects:**
   - **Monthly NRA VAT Ledger (`VatDek`):** `DEKLAR.TXT`, `PRODAGBI.TXT`, `POKUPKI.TXT` (legacy fixed-width/delimiter specs in EUR from 2026-01-01).
   - **SAF-T BG XML (`BG_NRA_SAFT_XML`):** Cohort-gated; monthly due end of next month, annual fixed assets due 30 June, inventory on demand. Never mark a draft spreadsheet as accepted without an NRA validation receipt.
4. **Calendar-year VAT tracker:** Reset cumulative VAT threshold (`€51,130`) on **1 January** (not rolling 12 months), and flag cross-border B2B services for Art. 97a reverse-charge registration immediately.

---

### 4.2 Complete 2026 Worked Demo Scenario

**Entity:** Sofia software/consulting **`EOOD`** (VAT-registered, 3rd-category labour, office/IT `TZPB = 0.40%` → employer SS = **`18.92%`**).  
**Owner:** Bulgarian tax-resident individual (sole shareholder).  
**Employee:** 1 full-time employee, born after 31 Dec 1959, **gross salary `€2,500.00/month`** (`€30,000.00/year`), no food vouchers or reliefs.  
**Target Pre-Tax Corporate Profit:** **`€100,000.00`** for FY 2026.

#### A. Employee Payroll Breakdown (2026 Mid-Year Cap Split)

*(Per-fund stotinka rounding matching NRA Declaration 1 & Declaration 6 so every column and row foots exactly; direct total-rate figures shown in footnotes.)*

| Line Item | Jan–Jul 2026 (7 mo, cap `€2,111.64`) | Aug–Dec 2026 (5 mo, cap `€2,300.00`) | FY 2026 Total (12 mo) |
| --- | ---: | ---: | ---: |
| **Gross Monthly Salary** | `€2,500.00` | `€2,500.00` | **`€30,000.00`** |
| **Insurable Income Base** (capped) | `€2,111.64` | `€2,300.00` | `€26,281.48` |
| Employee State Pension (`6.58%`) | `€138.95` | `€151.34` | `€1,729.35` |
| Employee DZPO (`2.20%`) | `€46.46` | `€50.60` | `€578.22` |
| Employee OZM (`1.40%`) | `€29.56` | `€32.20` | `€367.92` |
| Employee Unemployment (`0.40%`) | `€8.45` | `€9.20` | `€105.15` |
| Employee Health (`3.20%`) | `€67.57` | `€73.60` | `€840.99` |
| **Employee Total SS (per-fund D1/D6)** | **`€290.99`** | **`€316.94`** | **`€3,621.63`** |
| **PIT Taxable Base** (`Gross − EE SS`) | `€2,209.01` | `€2,183.06` | `€26,378.37` |
| **Employee PIT (`10%`)** | **`€220.90`** | **`€218.31`** | **`€2,637.85`** |
| **Employee Net Take-Home** | **`€1,988.11`** | **`€1,964.75`** | **`€23,740.52`** |
| Employer State Pension (`8.22%`) | `€173.58` | `€189.06` | `€2,160.36` |
| Employer DZPO (`2.80%`) | `€59.13` | `€64.40` | `€735.91` |
| Employer OZM (`2.10%`) | `€44.34` | `€48.30` | `€551.88` |
| Employer Unemployment (`0.60%`) | `€12.67` | `€13.80` | `€157.69` |
| Employer Health (`4.80%`) | `€101.36` | `€110.40` | `€1,261.52` |
| Employer TZPB (`0.40%`) | `€8.45` | `€9.20` | `€105.15` |
| **Employer Total SS (per-fund D1/D6)** | **`€399.53`** | **`€435.16`** | **`€4,972.51`** |
| **Total Employer Cost-to-Company** (`Gross + ER SS`) | **`€2,899.53`** | **`€2,935.16`** | **`€34,972.51`** |

- **Total payroll tax + SS wedge:** `€3,621.63 (EE SS) + €2,637.85 (PIT) + €4,972.51 (ER SS) = €11,231.99` (**32.12%** of total employer CTC `€34,972.51`).
- *(Direct total-rate comparison for Jan–Jul 2026: applying `13.78%` / `18.92%` directly to `€2,111.64` gives `€290.98` EE / `€399.52` ER per month — `€3,621.56` EE / `€4,972.44` ER annual, `€0.01/mo` below the NRA D1/D6 per-fund stotinka totals above. Always submit Declaration 1 & 6 on per-fund rounding.)*

#### B. EOOD P&L, VAT, CIT & Dividend Distribution (FY 2026)

Assume domestic B2B taxable sales of **`€150,000.00` net** (+ 20% VAT) and other VATable deductible operating expenses of **`€15,027.49` net** (+ 20% VAT), calibrated so pre-tax profit equals exactly **`€100,000.00`**:

| Item | Net Amount | VAT (`20%`) | Notes |
| --- | ---: | ---: | --- |
| Domestic B2B Revenue | `€150,000.00` | `+€30,000.00` (output) | Gross invoiced: `€180,000.00` |
| Less: Employee Total CTC (Gross + ER SS) | `(€34,972.51)` | `€0.00` (exempt) | Deductible for CIT |
| Less: Other VATable Operating Expenses | `(€15,027.49)` | `(€3,005.50)` (input) | Gross paid: `€18,032.99` |
| **Net VAT Payable to NRA (annual sum)** | — | **`€26,994.50`** | Filed monthly via `DEKLAR`/`PRODAGBI`/`POKUPKI` by 14th |
| **Profit Before Tax (PBT)** | **`€100,000.00`** | — | `150,000.00 − 34,972.51 − 15,027.49` |
| Less: **Corporate Income Tax (`10%`)** | **`(€10,000.00)`** | — | Due **30 June 2027** (assuming no advance installments required) |
| **Profit After Tax (Distributable)** | **`€90,000.00`** | — | |
| Less: **Dividend WHT (`5%`)** | **`(€4,500.00)`** | — | Quarterly WHT return due end of month following quarter |
| **Net Dividend Received by Owner** | **`€85,500.00`** | — | **Combined effective CIT + Dividend rate: `14.50%`** |

*Summary of total taxes/contributions remitted to NRA/NSSI/NHIF in scenario:*
- Payroll (EE SS + ER SS + PIT): **`€11,231.99`**
- Corporate Income Tax (`10%`): **`€10,000.00`**
- Dividend Withholding Tax (`5%`): **`€4,500.00`**
- Net VAT collected & remitted (`20%`): **`€26,994.50`**
- **Total cash remittances:** **`€52,726.49`** (of which `€25,731.99` direct taxes/SS and `€26,994.50` VAT).

---

## 5. Official Sources & Verification Date

**Verified:** `2026-12-20`

| Authority / Source | Topic | URL |
| --- | --- | --- |
| **National Euro Portal (`evroto.bg`)** | 1 Jan 2026 Euro changeover, fixed rate `1.95583`, rounding & business FAQ | https://www.evroto.bg/en/euro/business/faq |
| **European Commission** | Bulgaria and the euro (21st Eurozone member) | https://economy-finance.ec.europa.eu/euro/eu-countries-and-euro/bulgaria-and-euro_en |
| **NRA — VAT Return & Ledgers** | Monthly VAT declaration, `DEKLAR.TXT` / `PRODAGBI.TXT` / `POKUPKI.TXT` | https://nra.bg/wps/wcm/connect/agency/site/uslugi/spravka.deklaraciq |
| **NRA — VAT Guidance & Corrections** | Art. 126 ЗДДС corrections, domestic rules | https://nra.bg/wps/portal/nra/taxes/dds-v-balgariya/dds-bulgaria |
| **NRA — VIES** | Intra-EU supplies & triangular transaction declarations | https://nra.bg/wps/portal/nra-en/taxes.en/vat.transactions.eu.en/vies.en |
| **NRA — SAF-T Bulgaria** | Phased rollout (2026–2030), XML specs, orders, validation portal | https://nra.bg/wps/portal/nra/proekti/sistema-za-schetovodno-otchitane/sistema-za-schetovodno-otchitane |
| **NRA — Employment Register** | Electronic register (labour-code employees since 1 Jun 2025; civil-service e-records from 1 Jun 2026), 3-day/start-before/7-day deadlines | https://nra.bg/wps/portal/nra/osiguryavane/Registur_na_zaetostta/vuprosi-i-otgovori-za-registura-na-zaetostta |
| **NRA — Forms 1 & 6 (`обр. 1 / обр. 6`)** | Monthly payroll & social insurance reporting (25th deadline) | https://nra.bg/wps/portal/nra/uslugi/deklarirane-na-osiguritelni-vnoski-ob1-ob6 |
| **NRA — SS Contribution Rates** | Fund-by-fund contribution rates & insurable income caps | https://nra.bg/wps/wcm/connect/agency/site/osiguryavane/darzhavno-obshtestveno-osiguryavane-doo/razmer-osiguritelni-vnoski-doo |
| **NRA — Ordinance N-13** | Insurance data corrections & deletions | https://nra.bg/wps/wcm/connect/nra.bg25863/6011f79d-e75a-4765-ae5c-e20f949ebb20/%D0%9D%D0%A0_%D0%9D13_2024.pdf |
| **NSSI (`noi.bg` / `nssi.bg`)** | State Social Security Budget Act 2026 (`ЗБДОО 2026`, SG No. 68/2026), sick pay | https://www.noi.bg / https://www.nssi.bg |
| **Council of Ministers (`gov.bg`)** | 2026 minimum wage decision (`€620.20/month`) | https://www.gov.bg/special/bg/prestsentar/zasedaniya-na-ms/dneven-red-na-zasedanie-na-ministerskiya-savet-na-13-11-2025-g |
| **Ministry of Finance (`minfin.bg`)** | Accountancy Act (`Закон за счетоводството`), Tax & Social Insurance Procedure Code (`ДОПК`), CIT/PIT acts | https://www.minfin.bg/upload/45220/ZAKON_za_scetovodstvoto.pdf · https://www.minfin.bg/upload/49018/Tax_and_Social_Insurance_Procedure_Code.pdf |
| **Commercial Register (`registryagency.bg`)** | Annual financial statements publication (`ГФО`), EIK/BULSTAT | https://portal.registryagency.bg |
| **General Labour Inspectorate (`gli.government.bg`)** | Labour Code enforcement & register deadlines | https://gli.government.bg/sites/default/files/upload/documents/2026-06/Norms_1594373121_132.pdf |
| **Existing Nessie BG Skills** | Monthly handoff & employment packs (reviewed 2026-12-07) | [`docs/platform-skills/finance-accounting-bg/SKILL.md`](../../platform-skills/finance-accounting-bg/SKILL.md) · [`employment.md`](../../platform-skills/finance-accounting-bg/employment.md) |

---

## Independent Grok 4.7 Review Verification (2026-12-20)

Applied independent Grok 4.7 review corrections and additions (all changed arithmetic verified in Python):
- **SG 113 / 16 Dec 2026:** Entry into force corrected to **19 Dec 2026** (3 days post-promulgation). Statutory audit thresholds in Art. 37(1)(1) (§7) confirmed as exact **€2,050,000 / €4,100,000 / 50**. Large row updated to **≥2 of 3 medium ceilings**; category changes after **2 consecutive** periods (Art. 20). Added **€50,000** ET single-entry threshold (Art. 3(4)), **€130,000** inventory/ET income-statement-only threshold, non-profit audit (**€510k / €1.02M / €510k**), and sustainability (**>€450M / >1,000 staff**).
- **Taxes & SG 110 / 8 Dec 2026:** Removed repealed **8%** deposit interest rate (repealed 1 Apr 2022) and clarified EU/EEA **0%**, non-EU **10%** (Art. 35(3)), cooperative **10%** final (Art. 38(11)). Separated Art. 204 (**10%**) from Art. 216(2) personal use (**3%** in 2026 → **7%** from 1 Jan 2027). Added **9%** VAT baby food/hygiene (Art. 66a), **2027+ VAT ramp (€60k / €70k / €75k)**, mandatory B2B e-invoicing **1 Jul 2028**, BG-to-BG corporate dividends **0%**, CIT Art. 88 correction **15 Nov (16 Nov 2026)**, 2027 Intrastat (**€900k / €1.1M**), and removed uncorroborated 10-yr/70% loss carryforward note.
- **Employment, DAC8 & SAF-T:** Updated Employment Register (conclusion/amend 3 days, start notice before first working day, termination 7 days; civil-service e-records **1 Jun 2026**), health-only floors (**€275.33 / €310.10**), DAC8 (**SG 85 / 15 Sep 2026**, first filing **30 Jun 2027**), and exact Art. 19 SAF-T wave criteria (Phases 1–5).
- **Demo payroll footing:** Switched §4.2 primary table to NRA D1/D6 per-fund stotinka totals (EE SS **€3,621.63**, ER SS **€4,972.51**, Jan–Jul net **€1,988.11**, CTC **€34,972.51**, opex **€15,027.49**, net VAT **€26,994.50**, total cash **€52,726.49**) so every row and column foots cleanly.
